/**
 * Turns a decoded log into a Flight: physical units, synchronised GPS track,
 * attitude, events and summary. Everything is plain data + typed arrays so it can
 * be transferred from the parser worker.
 */
import type { ParsedLog, LogIndexEntry } from '../parser/parser';
import { EVENT, versionAtLeast } from '../parser/parser';
import { column, type FramesData } from '../parser/frames';
import { estimateAttitude } from './imu';
import { BF_DISARM_REASONS, BF_FAILSAFE_PHASES, INAV_DISARM_REASONS, INAV_FAILSAFE_PHASES } from './names';
import { bfBoxes, inavCraftKind, inavModeField, modeEvents, modeTrack, withoutLateLaunch, type FlagSample, type ModeChange } from './modes';
import { interpAt, haversine } from './math';

export type SeriesGroup =
  | 'altitude'
  | 'speed'
  | 'throttle'
  | 'battery'
  | 'link'
  | 'gps'
  | 'gyro'
  | 'gyroUnfilt'
  | 'setpoint'
  | 'pid'
  | 'motors'
  | 'rpm'
  | 'rc'
  | 'attitude'
  | 'other';

export interface Series {
  key: string;
  label: string;
  unit: string;
  group: SeriesGroup;
  /** 'main' = main frame time base, 'gps' = GPS time base */
  base: 'main' | 'gps';
  values: Float32Array;
}

export interface GpsTrack {
  count: number;
  t: Float64Array; // s since flight start
  lat: Float64Array; // deg
  lon: Float64Array; // deg
  altMsl: Float32Array; // m, as reported by the GPS (MSL)
  altRel: Float32Array; // m above home (GPS based)
  speed: Float32Array; // m/s
  course: Float32Array; // deg
  numSat: Float32Array;
  distHome: Float32Array; // m
}

export type FlightEventKind = 'arm' | 'disarm' | 'failsafe' | 'failsafe-end' | 'mode' | 'rescue' | 'resume' | 'imu' | 'end';

export interface FlightEvent {
  t: number;
  kind: FlightEventKind;
  label: string;
}

export interface Summary {
  duration: number;
  distance: number | null;
  maxSpeed: number | null;
  avgSpeed: number | null;
  maxAltRel: number | null;
  maxAltMsl: number | null;
  maxDistHome: number | null;
  mAhUsed: number | null;
  minVoltage: number | null;
  maxVoltage: number | null;
  maxCurrent: number | null;
  minSats: number | null;
  maxSats: number | null;
  cells: number | null;
  /** mAh per km flown (needs GPS and a current sensor) */
  mAhPerKm: number | null;
  /** Wh taken from the battery */
  energyWh: number | null;
  avgCurrent: number | null;
}

export interface Flight {
  id: string;
  fileName: string;
  logIndex: number;
  firmwareType: ParsedLog['firmwareType'];
  firmwareVersion: string;
  firmwareRevision: string;
  craftName: string;
  craftKind: 'quad' | 'plane';
  startDatetime: string | null;
  headers: Record<string, string>;
  /** First main frame time in µs (log clock) */
  t0: number;
  duration: number;
  time: Float64Array; // main time base, s
  series: Series[];
  gps: GpsTrack | null;
  /** Why there is no usable GPS track (shown to the user) */
  gpsMessage: string | null;
  home: { lat: number; lon: number; altMsl: number } | null;
  attitude: { roll: Float32Array; pitch: Float32Array; yaw: Float32Array; source: 'logged' | 'estimated' | 'gps' };
  events: FlightEvent[];
  /** Flight mode over time; empty when the log doesn't say */
  modes: ModeChange[];
  summary: Summary;
  warnings: string[];
  stats: ParsedLog['stats'];
  raw: { main: FramesData; gps: FramesData | null };
}

/**
 * When a log ends in a dense run of corrupt frames (typical when flash filled up or the
 * file was cut), returns the main-clock time (µs) where that run starts.
 */
function corruptTailStart(parsed: ParsedLog): number | null {
  const c = parsed.stats.corruptAt;
  if (c.length < 50) return null;
  const last = parsed.main.count > 0 ? parsed.main.time[parsed.main.count - 1] : 0;
  let i = c.length - 1;
  if (last - c[i] > 2e6) return null; // corruption doesn't reach the end
  let n = 1;
  while (i > 0 && c[i] - c[i - 1] < 2e6) {
    i--;
    n++;
  }
  return n >= 50 ? c[i] - 50_000 : null;
}

/** How many of the ascending values are below x */
function lowerCount(a: number[], x: number) {
  let n = a.length;
  while (n > 0 && a[n - 1] >= x) n--;
  return n;
}

export function buildFlight(parsed: ParsedLog, entry: LogIndexEntry, fileName: string): Flight {
  const warnings: string[] = [];
  let main = parsed.main.compact();
  const cut = corruptTailStart(parsed);
  let corrupt = parsed.stats.corruptFrames;
  if (cut != null) {
    let n = main.count;
    while (n > 0 && main.time[n - 1] >= cut) n--;
    if (n >= 2 && n < main.count) {
      const dropped = (main.time[main.count - 1] - main.time[n - 1]) / 1e6;
      // Frames in the tail that was cut away say nothing about the part that is shown
      const { corruptAt } = parsed.stats;
      corrupt -= corruptAt.length - lowerCount(corruptAt, cut);
      main = { ...main, count: n, values: main.values.slice(0, n * main.stride), time: main.time.slice(0, n) };
      warnings.push(`Slutten av loggen (${dropped.toFixed(1)} s) var ødelagt og er kuttet bort.`);
    }
  }
  if (main.count < 2) {
    throw new Error('Loggen inneholder ingen gyldige data-frames (for kort eller ødelagt).');
  }
  const fw = parsed.firmwareType;
  const isInav = fw === 'inav';
  const modernUnits = isInav || versionAtLeast(parsed.firmwareVersion, '4.0.0');
  if (!modernUnits) {
    warnings.push(
      `Firmware ${parsed.firmwareRevision || 'ukjent'} er eldre enn Betaflight 4.0. Spenning/strøm kan ha andre enheter enn antatt.`,
    );
  }
  if (corrupt > 0) {
    warnings.push(corrupt === 1 ? 'Én ødelagt frame ble hoppet over.' : `${corrupt} ødelagte frames ble hoppet over.`);
  }
  if (parsed.stats.truncated) {
    warnings.push('Loggen mangler "End of log"-markør (avkuttet, eller flashminnet ble fullt).');
  }

  const t0 = main.time[0];
  const tEndUs = main.time[main.count - 1];
  const time = new Float64Array(main.count);
  for (let i = 0; i < main.count; i++) time[i] = (main.time[i] - t0) / 1e6;
  const duration = time[main.count - 1];

  const series: Series[] = [];
  const col = (name: string) => column(main, name);
  const add = (key: string, label: string, unit: string, group: SeriesGroup, values: Float64Array | null, scale = 1, offset = 0) => {
    if (!values) return null;
    const out = new Float32Array(values.length);
    for (let i = 0; i < values.length; i++) out[i] = values[i] * scale + offset;
    const s: Series = { key, label, unit, group, base: 'main', values: out };
    series.push(s);
    return s;
  };

  // blackbox_high_resolution (Betaflight 4.4+) logs gyro, setpoint and rcCommand in tenths
  const hr = parsed.headers['blackbox_high_resolution'] === '1' ? 0.1 : 1;

  // Throttle
  const rcThr = col('rcCommand[3]');
  add('throttle', 'Gass', '%', 'throttle', rcThr, 0.1 * hr, -100);

  // Battery
  const vbatRaw = col('vbatLatest') ?? col('vbat');
  const vbat = add('vbat', 'Batterispenning', 'V', 'battery', vbatRaw, 0.01);
  const ampRaw = col('amperageLatest') ?? col('amperage');
  // The field is logged as 0 on boards without a current sensor
  const current = add('current', 'Strøm', 'A', 'battery', ampRaw?.some((v) => v !== 0) ? ampRaw : null, 0.01);
  let mAh: Float32Array | null = null;
  if (current) {
    mAh = new Float32Array(main.count);
    let acc = 0;
    for (let i = 1; i < main.count; i++) {
      const dt = time[i] - time[i - 1];
      if (dt > 0 && dt < 1) acc += ((current.values[i] + current.values[i - 1]) / 2) * dt / 3.6;
      mAh[i] = acc;
    }
    series.push({ key: 'mah', label: 'Forbruk', unit: 'mAh', group: 'battery', base: 'main', values: mAh });
  }

  // Link
  add('rssi', 'RSSI', '%', 'link', col('rssi'), 100 / 1023);

  // Altitude (baro)
  const baro = col('baroAlt') ?? col('BaroAlt');
  if (baro) {
    const b0 = baro[0];
    add('baroAlt', 'Høyde (baro)', 'm', 'altitude', baro, 0.01, -b0 * 0.01);
  }
  const navZ = isInav ? col('navPos[2]') : null;
  if (navZ) add('navAlt', 'Høyde (INAV estimat)', 'm', 'altitude', navZ, 0.01);

  // Gyro / setpoint / PID / motors / RC
  const axes = ['roll', 'pitch', 'yaw'];
  for (let a = 0; a < 3; a++) {
    add(`gyro${a}`, `Gyro ${axes[a]}`, '°/s', 'gyro', col(`gyroADC[${a}]`), hr);
  }
  // Before the filters: Betaflight 4.5+, or INAV with GYRO_RAW in the blackbox fields
  for (let a = 0; a < 3; a++) {
    add(`gyroUnfilt${a}`, `Ufiltrert ${axes[a]}`, '°/s', 'gyroUnfilt', col(`gyroUnfilt[${a}]`) ?? col(`gyroRaw[${a}]`), hr);
  }
  for (let a = 0; a < 3; a++) {
    add(`setpoint${a}`, `Setpoint ${axes[a]}`, '°/s', 'setpoint', col(`setpoint[${a}]`) ?? col(`axisRate[${a}]`), hr);
  }
  for (let a = 0; a < 3; a++) {
    add(`pidP${a}`, `P ${axes[a]}`, '', 'pid', col(`axisP[${a}]`));
    add(`pidI${a}`, `I ${axes[a]}`, '', 'pid', col(`axisI[${a}]`));
    add(`pidD${a}`, `D ${axes[a]}`, '', 'pid', col(`axisD[${a}]`));
    add(`pidF${a}`, `F ${axes[a]}`, '', 'pid', col(`axisF[${a}]`));
  }
  const motorOutput = (parsed.headers['motorOutput'] ?? '').split(',').map(Number);
  const mMin = Number.isFinite(motorOutput[0]) ? motorOutput[0] : 1000;
  const mMax = Number.isFinite(motorOutput[1]) && motorOutput[1] > mMin ? motorOutput[1] : 2000;
  for (let m = 0; m < 8; m++) {
    const c = col(`motor[${m}]`);
    if (!c) break;
    add(`motor${m}`, `Motor ${m + 1}`, '%', 'motors', c, 100 / (mMax - mMin), (-100 * mMin) / (mMax - mMin));
  }
  // eRPM is logged as electrical RPM / 100 (bidirectional DShot, Betaflight 4.5+)
  const poles = Number(parsed.headers['motor_poles']) || 14;
  for (let m = 0; m < 8; m++) {
    if (!add(`rpm${m}`, `RPM ${m + 1}`, 'o/min', 'rpm', col(`eRPM[${m}]`), 200 / poles)) break;
  }
  for (let r = 0; r < 4; r++) {
    add(`rc${r}`, `RC ${['roll', 'pitch', 'yaw', 'gass'][r]}`, '', 'rc', col(`rcCommand[${r}]`), hr);
  }

  // Attitude
  let attitude: Flight['attitude'];
  const attLogged = isInav ? [col('attitude[0]'), col('attitude[1]'), col('attitude[2]')] : null;
  const quat = [col('imuQuaternion[0]'), col('imuQuaternion[1]'), col('imuQuaternion[2]')];
  if (attLogged && attLogged.every(Boolean)) {
    const roll = new Float32Array(main.count);
    const pitch = new Float32Array(main.count);
    const yaw = new Float32Array(main.count);
    for (let i = 0; i < main.count; i++) {
      roll[i] = attLogged[0]![i] / 10;
      pitch[i] = -attLogged[1]![i] / 10; // INAV logs nose down as positive
      yaw[i] = attLogged[2]![i] / 10;
    }
    attitude = { roll, pitch, yaw, source: 'logged' };
  } else if (quat.every(Boolean)) {
    attitude = { ...quaternionAttitude(quat as Float64Array[], main.count), source: 'logged' };
  } else {
    const gyro = [0, 1, 2].map((a) => col(`gyroADC[${a}]`)?.map((v) => v * hr) ?? null);
    const acc = [col('accSmooth[0]'), col('accSmooth[1]'), col('accSmooth[2]')];
    if (gyro.every(Boolean) && acc.every(Boolean)) {
      const acc1G = parseInt(parsed.headers['acc_1G'] ?? '2048', 10) || 2048;
      const est = estimateAttitude(
        main.time.slice(0, main.count),
        gyro as [Float64Array, Float64Array, Float64Array],
        acc as [Float64Array, Float64Array, Float64Array],
        acc1G,
      );
      attitude = { roll: est.roll, pitch: est.pitch, yaw: est.yawRel, source: 'estimated' };
    } else {
      attitude = {
        roll: new Float32Array(main.count),
        pitch: new Float32Array(main.count),
        yaw: new Float32Array(main.count),
        source: 'gps',
      };
    }
  }

  // GPS
  let gps: GpsTrack | null = null;
  let gpsMessage: string | null = null;
  let home: Flight['home'] = null;
  const gpsRaw = parsed.gps ? parsed.gps.compact() : null;
  if (!parsed.frameDefs.G) {
    gpsMessage = 'Loggen inneholder ingen GPS-felt. Aktiver GPS og sørg for at GPS logges i blackbox (Betaflight: blackbox_disable_gps = OFF).';
  } else if (!gpsRaw || gpsRaw.count === 0) {
    gpsMessage = 'Loggen har GPS-felt, men ingen GPS-posisjoner ble logget. Mest sannsynlig hadde ikke GPS-en fix (eller hjemposisjon) før arming.';
  } else {
    const built = buildGpsTrack(gpsRaw, parsed, t0, tEndUs);
    if (built.track.count < 2) {
      gpsMessage = 'GPS-dataene i loggen var ugyldige eller for få til å vise en flyrute.';
    } else {
      gps = built.track;
      home = built.home;
      if (built.dropped > 0) warnings.push(`${built.dropped} ugyldige GPS-punkter ble filtrert bort.`);
      series.push(...gpsSeries(gps));
    }
  }

  // Align estimated yaw to north using GPS course, or use GPS course when nothing else exists
  if (gps && attitude.source !== 'logged') {
    attitude.yaw = alignYawToGps(time, attitude.yaw, attitude.source === 'gps', gps);
  }
  series.push(
    { key: 'roll', label: 'Roll', unit: '°', group: 'attitude', base: 'main', values: attitude.roll },
    { key: 'pitch', label: 'Pitch', unit: '°', group: 'attitude', base: 'main', values: attitude.pitch },
  );

  const slow = parsed.slow?.compact() ?? null;
  const { events, modes } = buildEvents(parsed, slow, t0, duration);
  const summary = buildSummary({ time, duration, gps, vbat: vbat?.values ?? null, current: current?.values ?? null, mAh, headers: parsed.headers });

  return {
    id: `${fileName}#${entry.index}`,
    fileName,
    logIndex: entry.index,
    firmwareType: fw,
    firmwareVersion: parsed.firmwareVersion,
    firmwareRevision: parsed.firmwareRevision,
    craftName: parsed.craftName,
    craftKind: detectCraftKind(isInav, main.names, slow),
    startDatetime: parsed.logStartDatetime,
    headers: parsed.headers,
    t0,
    duration,
    time,
    series,
    gps,
    gpsMessage,
    home,
    attitude,
    events,
    modes,
    summary,
    warnings,
    stats: parsed.stats,
    raw: { main, gps: gpsRaw },
  };
}

/** The standard GPS-based series (same keys for every firmware) */
export function gpsSeries(gps: GpsTrack): Series[] {
  return [
    { key: 'gpsSpeed', label: 'Fart (GPS)', unit: 'km/t', group: 'speed', base: 'gps', values: scaleF32(gps.speed, 3.6) },
    { key: 'gpsAltRel', label: 'Høyde over hjem (GPS)', unit: 'm', group: 'altitude', base: 'gps', values: gps.altRel },
    { key: 'gpsAltMsl', label: 'Høyde GPS (moh.)', unit: 'm', group: 'altitude', base: 'gps', values: gps.altMsl },
    { key: 'gpsSats', label: 'Satellitter', unit: '', group: 'gps', base: 'gps', values: gps.numSat },
    { key: 'gpsDist', label: 'Avstand fra hjem', unit: 'm', group: 'gps', base: 'gps', values: gps.distHome },
  ];
}

function scaleF32(a: Float32Array, k: number) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] * k;
  return out;
}

function quaternionAttitude(q: Float64Array[], n: number) {
  const roll = new Float32Array(n);
  const pitch = new Float32Array(n);
  const yaw = new Float32Array(n);
  const k = 0x7fff;
  for (let i = 0; i < n; i++) {
    let x = q[0][i] / k;
    let y = q[1][i] / k;
    let z = q[2][i] / k;
    let w = 1;
    const m = x * x + y * y + z * z;
    if (m < 1) w = Math.sqrt(1 - m);
    else {
      const s = Math.sqrt(m);
      x /= s;
      y /= s;
      z /= s;
      w = 0;
    }
    roll[i] = (Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * 180) / Math.PI;
    // Same convention as the gyro/acc estimate in Blackbox Explorer, flipped to nose up = +
    pitch[i] = (-(0.5 * Math.PI - Math.acos(Math.max(-1, Math.min(1, 2 * (w * y - x * z))))) * 180) / Math.PI;
    let h = -Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
    if (h < 0) h += 2 * Math.PI;
    yaw[i] = (h * 180) / Math.PI;
  }
  return { roll, pitch, yaw };
}

function buildGpsTrack(raw: FramesData, parsed: ParsedLog, t0: number, tEndUs: number) {
  const lat = column(raw, 'GPS_coord[0]')!;
  const lon = column(raw, 'GPS_coord[1]')!;
  const alt = column(raw, 'GPS_altitude');
  const speed = column(raw, 'GPS_speed');
  const course = column(raw, 'GPS_ground_course');
  const sats = column(raw, 'GPS_numSat');
  const fix = column(raw, 'GPS_fixType');
  const isInav = parsed.firmwareType === 'inav';
  // Betaflight logs GPS altitude in decimetres (since 4.0, altCm/10); INAV in metres
  const altScale = isInav ? 1 : versionAtLeast(parsed.firmwareVersion, '4.0.0') ? 0.1 : 1;

  const keep: number[] = [];
  let dropped = 0;
  let lastT = -Infinity;
  let lastLat = NaN;
  let lastLon = NaN;
  for (let i = 0; i < raw.count; i++) {
    const la = lat[i] / 1e7;
    const lo = lon[i] / 1e7;
    const t = raw.time[i];
    const valid =
      Math.abs(la) <= 90 &&
      Math.abs(lo) <= 180 &&
      !(la === 0 && lo === 0) &&
      t >= t0 - 1e6 &&
      t <= tEndUs + 2e5 &&
      t >= lastT &&
      (!fix || fix[i] >= 2) &&
      (!sats || (sats[i] >= 4 && sats[i] <= 99));
    let jumpOk = true;
    if (valid && Number.isFinite(lastLat)) {
      const d = haversine(lastLat, lastLon, la, lo);
      const dt = Math.max((t - lastT) / 1e6, 0.05);
      jumpOk = d / dt < 150;
    }
    if (valid && jumpOk) {
      keep.push(i);
      lastT = t;
      lastLat = la;
      lastLon = lo;
    } else dropped++;
  }

  const n = keep.length;
  const track: GpsTrack = {
    count: n,
    t: new Float64Array(n),
    lat: new Float64Array(n),
    lon: new Float64Array(n),
    altMsl: new Float32Array(n),
    altRel: new Float32Array(n),
    speed: new Float32Array(n),
    course: new Float32Array(n),
    numSat: new Float32Array(n),
    distHome: new Float32Array(n),
  };
  keep.forEach((i, k) => {
    track.t[k] = Math.max(0, (raw.time[i] - t0) / 1e6);
    track.lat[k] = lat[i] / 1e7;
    track.lon[k] = lon[i] / 1e7;
    track.altMsl[k] = alt ? alt[i] * altScale : 0;
    track.speed[k] = speed ? speed[i] / 100 : 0;
    track.course[k] = course ? course[i] / 10 : 0;
    track.numSat[k] = sats ? sats[i] : 0;
  });
  // Home: logged GPS home (valid), else first fix
  let home: Flight['home'] = null;
  if (n > 0) {
    const logged = parsed.homes.find((h) => h.lat !== 0 || h.lon !== 0);
    const homeLat = logged ? logged.lat / 1e7 : track.lat[0];
    const homeLon = logged ? logged.lon / 1e7 : track.lon[0];
    // Betaflight 2025.12+ also logs the home altitude; other firmwares only the position
    const altMsl = logged?.alt != null ? logged.alt * altScale : track.altMsl[0];
    home = { lat: homeLat, lon: homeLon, altMsl };
    for (let k = 0; k < n; k++) {
      track.altRel[k] = track.altMsl[k] - home.altMsl;
      track.distHome[k] = haversine(homeLat, homeLon, track.lat[k], track.lon[k]);
    }
  }
  return { track, home, dropped };
}

/**
 * Align a relative yaw (from gyro integration) to true north using the GPS ground course
 * when the craft is moving fast enough. If useGpsOnly, yaw is simply the GPS course.
 */
function alignYawToGps(time: Float64Array, yawRel: Float32Array, useGpsOnly: boolean, gps: GpsTrack): Float32Array {
  const n = time.length;
  const out = new Float32Array(n);
  if (useGpsOnly) {
    for (let i = 0; i < n; i++) out[i] = interpAngleAt(gps.t, gps.course, time[i]);
    return out;
  }
  // Collect offset samples: course - yawRel at GPS times where speed > 5 m/s
  const offsets: { t: number; off: number }[] = [];
  for (let k = 0; k < gps.count; k++) {
    if (gps.speed[k] < 5) continue;
    const yr = interpAt(time, yawRel, gps.t[k]);
    offsets.push({ t: gps.t[k], off: wrap180(gps.course[k] - yr) });
  }
  if (offsets.length === 0) {
    for (let i = 0; i < n; i++) out[i] = wrap360(yawRel[i]);
    return out;
  }
  // Smooth offset over time (circular mean in a ±10 s window), then apply with interpolation
  const smoothT: number[] = [];
  const smoothO: number[] = [];
  let lo = 0;
  let hi = 0;
  let sx = 0;
  let sy = 0;
  const rad = Math.PI / 180;
  for (const o of offsets) {
    for (; hi < offsets.length && offsets[hi].t <= o.t + 10; hi++) {
      sx += Math.cos(offsets[hi].off * rad);
      sy += Math.sin(offsets[hi].off * rad);
    }
    for (; offsets[lo].t < o.t - 10; lo++) {
      sx -= Math.cos(offsets[lo].off * rad);
      sy -= Math.sin(offsets[lo].off * rad);
    }
    smoothT.push(o.t);
    smoothO.push((Math.atan2(sy, sx) * 180) / Math.PI);
  }
  // unwrap offsets for interpolation
  for (let k = 1; k < smoothO.length; k++) {
    while (smoothO[k] - smoothO[k - 1] > 180) smoothO[k] -= 360;
    while (smoothO[k] - smoothO[k - 1] < -180) smoothO[k] += 360;
  }
  const tArr = Float64Array.from(smoothT);
  const oArr = Float32Array.from(smoothO);
  for (let i = 0; i < n; i++) out[i] = wrap360(yawRel[i] + interpAt(tArr, oArr, time[i]));
  return out;
}

export function wrap180(a: number) {
  a = ((a + 180) % 360 + 360) % 360 - 180;
  return a;
}
export function wrap360(a: number) {
  return ((a % 360) + 360) % 360;
}

function interpAngleAt(t: Float64Array, a: Float32Array, x: number) {
  if (t.length === 0) return 0;
  let lo = 0;
  let hi = t.length - 1;
  if (x <= t[0]) return a[0];
  if (x >= t[hi]) return a[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid;
    else hi = mid;
  }
  const f = (x - t[lo]) / (t[hi] - t[lo] || 1);
  return wrap360(a[lo] + wrap180(a[hi] - a[lo]) * f);
}

/** INAV logs the aircraft type; otherwise a craft with servos and at most one motor is taken for a plane */
function detectCraftKind(isInav: boolean, names: string[], slow: FramesData | null): 'quad' | 'plane' {
  const state = isInav && slow ? column(slow, 'stateFlags') : null;
  const logged = state?.length ? inavCraftKind(state[Math.floor(state.length / 2)]) : null;
  if (logged) return logged;
  return !names.includes('motor[1]') && names.some((n) => n.startsWith('servo[')) ? 'plane' : 'quad';
}

function buildEvents(parsed: ParsedLog, slow: FramesData | null, t0: number, duration: number): { events: FlightEvent[]; modes: ModeChange[] } {
  const events: FlightEvent[] = [];
  const isInav = parsed.firmwareType === 'inav';
  const tEnd = t0 + duration * 1e6;
  const rel = (us: number) => Math.min(duration, Math.max(0, (us - t0) / 1e6));
  events.push({ t: 0, kind: 'arm', label: 'Arm (loggstart)' });
  const boxes = bfBoxes(parsed.firmwareVersion);
  const bfFlags: FlagSample[] = [];
  let disarmed = false;
  for (const e of parsed.events) {
    if (e.time < t0 - 1e6 && e.type !== EVENT.LOG_END) continue;
    if (e.time > tEnd + 1e6) continue;
    switch (e.type) {
      case EVENT.DISARM: {
        const r = e.data.reason as number;
        const names = isInav ? INAV_DISARM_REASONS : BF_DISARM_REASONS;
        events.push({ t: rel(e.time), kind: 'disarm', label: `Disarm (${names[r] ?? 'årsak ' + r})` });
        disarmed = true;
        break;
      }
      case EVENT.FLIGHT_MODE: {
        if (isInav) break; // INAV modes come from slow frames below
        const next = e.data.newFlags as number;
        const prev = e.data.lastFlags as number;
        const t = rel(e.time);
        if (!bfFlags.length) bfFlags.push({ t: 0, flags: prev });
        bfFlags.push({ t, flags: next });
        events.push(...modeEvents(prev, next, t, boxes));
        break;
      }
      case EVENT.LOGGING_RESUME:
        events.push({ t: rel(e.time), kind: 'resume', label: 'Logging gjenopptatt' });
        break;
      case EVENT.TWITCH_TEST:
        if (isInav) events.push({ t: rel(e.time), kind: 'imu', label: 'IMU-feil' });
        break;
    }
  }
  let modes: ModeChange[] = [];
  // Slow frames: failsafe phase and mode flags
  if (slow && slow.count > 0) {
    const fsCol = column(slow, 'failsafePhase');
    const phases = isInav ? INAV_FAILSAFE_PHASES : BF_FAILSAFE_PHASES;
    let lastFs = 0;
    for (let i = 0; fsCol && i < slow.count && slow.time[i] <= tEnd; i++) {
      const fs = fsCol[i];
      if (fs < 0 || fs >= 16 || fs === lastFs) continue;
      const t = rel(slow.time[i]);
      if (fs === 0) events.push({ t, kind: 'failsafe-end', label: 'Failsafe over' });
      else events.push({ t, kind: 'failsafe', label: `Failsafe: ${phases[fs] ?? fs}` });
      lastFs = fs;
    }
    const { field, names } = isInav ? inavModeField(slow.names) : { field: 'flightModeFlags', names: boxes };
    const flags = column(slow, field);
    if (flags) {
      const samples: FlagSample[] = [];
      for (let i = 0; i < slow.count && slow.time[i] <= tEnd; i++) samples.push({ t: rel(slow.time[i]), flags: flags[i] >>> 0 });
      // Betaflight logs switch changes as events too, with better timing
      if (isInav) for (let i = 1; i < samples.length; i++) events.push(...modeEvents(samples[i - 1].flags, samples[i].flags, samples[i].t, names));
      modes = modeTrack(isInav && field === 'flightModeFlags' ? withoutLateLaunch(samples) : samples, names);
    }
  }
  if (bfFlags.length) modes = modeTrack(bfFlags, boxes);
  if (!disarmed) events.push({ t: duration, kind: 'end', label: 'Loggslutt' });
  events.sort((a, b) => a.t - b.t);
  return { events, modes };
}

export function buildSummary(p: {
  time: Float64Array;
  duration: number;
  gps: GpsTrack | null;
  vbat: Float32Array | null;
  current: Float32Array | null;
  mAh: Float32Array | null;
  headers: Record<string, string>;
}): Summary {
  const s: Summary = {
    duration: p.duration,
    distance: null,
    maxSpeed: null,
    avgSpeed: null,
    maxAltRel: null,
    maxAltMsl: null,
    maxDistHome: null,
    mAhUsed: null,
    minVoltage: null,
    maxVoltage: null,
    maxCurrent: null,
    minSats: null,
    maxSats: null,
    cells: null,
    mAhPerKm: null,
    energyWh: null,
    avgCurrent: null,
  };
  const g = p.gps;
  if (g && g.count > 1) {
    let dist = 0;
    let maxSp = 0;
    let movingTime = 0;
    let movingDist = 0;
    for (let k = 1; k < g.count; k++) {
      const d = haversine(g.lat[k - 1], g.lon[k - 1], g.lat[k], g.lon[k]);
      const dt = g.t[k] - g.t[k - 1];
      dist += d;
      if (g.speed[k] > 1 && dt > 0 && dt < 5) {
        movingTime += dt;
        movingDist += d;
      }
      maxSp = Math.max(maxSp, g.speed[k]);
    }
    s.distance = dist;
    s.maxSpeed = maxSp;
    s.avgSpeed = movingTime > 0 ? movingDist / movingTime : 0;
    s.maxAltRel = maxOf(g.altRel);
    s.maxAltMsl = maxOf(g.altMsl);
    s.maxDistHome = maxOf(g.distHome);
    s.minSats = minOf(g.numSat);
    s.maxSats = maxOf(g.numSat);
  }
  if (p.vbat) {
    // Use a 1 s moving median-ish (percentile) to avoid single-sample spikes
    const v = p.vbat.filter((x) => x > 1);
    if (v.length) {
      v.sort();
      s.minVoltage = v[Math.floor(v.length * 0.002)];
      s.maxVoltage = v[Math.floor(v.length * 0.998)];
      const cellsHeader = p.headers['vbatcellvoltage'];
      const maxCell = cellsHeader ? Number(cellsHeader.split(',')[2]) : 0;
      // vbatcellvoltage max: BF 4.x in 0.01 V (430), INAV in 0.1 V (42)
      const maxCellV = maxCell > 100 ? maxCell / 100 : maxCell > 0 ? maxCell / 10 : 4.35;
      s.cells = Math.max(1, Math.ceil(s.maxVoltage / (maxCellV + 0.05)));
    }
  }
  if (p.current) s.maxCurrent = maxOf(p.current);
  if (p.mAh) s.mAhUsed = p.mAh[p.mAh.length - 1];
  if (p.mAh && s.mAhUsed && s.mAhUsed > 0) {
    if (s.distance != null && s.distance >= 200) s.mAhPerKm = s.mAhUsed / (s.distance / 1000);
    if (p.duration > 0) s.avgCurrent = (s.mAhUsed * 3.6) / p.duration;
    if (p.vbat) {
      let wh = 0;
      for (let i = 1; i < p.mAh.length; i++) wh += ((p.mAh[i] - p.mAh[i - 1]) / 1000) * p.vbat[i];
      s.energyWh = wh;
    }
  }
  return s;
}

function maxOf(a: ArrayLike<number>) {
  let m = -Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}
function minOf(a: ArrayLike<number>) {
  let m = Infinity;
  for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i];
  return m;
}
