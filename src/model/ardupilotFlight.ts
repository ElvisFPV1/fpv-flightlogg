/**
 * Builds a Flight from a decoded ArduPilot DataFlash log, so map, charts, timeline and
 * export work exactly as for Betaflight/INAV. Main time base = ATT messages.
 */
import type { DfLog, DfMessages } from '../parser/ardupilot/dataflash';
import type { LogIndexEntry } from '../parser/parser';
import { apFirmware, EV, FAILSAFE_SUBSYS, modeName } from '../parser/ardupilot/meta';
import { buildSummary, gpsSeries, type Flight, type FlightEvent, type GpsTrack, type Series, type SeriesGroup } from './flight';
import { haversine, resample } from './math';
import type { ModeChange } from './modes';

const RESCUE_MODES = new Set(['RTL', 'SMART_RTL', 'QRTL']);

/** Message types the builder reads; the decoder can skip everything else */
export const AP_MESSAGES: ReadonlySet<string> = new Set([
  'MSG', 'PARM', 'ATT', 'GPS', 'ORGN', 'BAT', 'CURR', 'CTUN', 'BARO', 'RCOU', 'RCIN', 'RSSI', 'EV', 'MODE', 'ERR', 'FMTU',
]);

/** Rows of a message inside [lo, hi], optionally only instance 0 */
function rows(m: DfMessages | undefined, lo: number, hi: number, instanceZero = true): number[] {
  if (!m) return [];
  const out: number[] = [];
  for (let i = 0; i < m.count; i++) {
    const t = m.timeUs[i];
    if (t < lo || t > hi) continue;
    if (instanceZero && m.instance && m.instance[i] !== 0) continue;
    out.push(i);
  }
  return out;
}

function field(m: DfMessages | undefined, ...names: string[]): Float64Array | null {
  if (!m) return null;
  for (const n of names) if (m.num[n]) return m.num[n];
  return null;
}

/** Plane control surfaces: series key, chart label and ArduPilot SERVOn_FUNCTION number */
export const PLANE_CONTROLS = [
  { key: 'ctrlAileron', label: 'Krengeror', fn: 4 },
  { key: 'ctrlElevator', label: 'Høyderor', fn: 19 },
  { key: 'ctrlRudder', label: 'Sideror', fn: 21 },
] as const;

/** ArduPlane's default output functions when the log has no SERVOn_FUNCTION parameters */
const DEFAULT_SERVO_FUNCTION: Record<number, number> = { 1: 4, 2: 19, 3: 70, 4: 21 };

interface ServoChannel {
  n: number;
  min: number;
  max: number;
  trim: number;
  reversed: boolean;
}

/** First output channel (1..16) with the given SERVOn_FUNCTION, with its range from the parameters */
export function servoChannel(headers: Record<string, string>, fn: number): ServoChannel | null {
  const hasParams = Object.keys(headers).some((k) => /^SERVO\d+_FUNCTION$/.test(k));
  const num = (k: string, def: number) => {
    const v = Number(headers[k]);
    return headers[k] != null && Number.isFinite(v) ? v : def;
  };
  for (let n = 1; n <= 16; n++) {
    const f = hasParams ? num(`SERVO${n}_FUNCTION`, 0) : (DEFAULT_SERVO_FUNCTION[n] ?? 0);
    if (f !== fn) continue;
    const min = num(`SERVO${n}_MIN`, 1100);
    const max = num(`SERVO${n}_MAX`, 1900);
    const trim = num(`SERVO${n}_TRIM`, 1500);
    if (!(max > min)) return null;
    return { n, min, max, trim: Math.min(Math.max(trim, min), max), reversed: num(`SERVO${n}_REVERSED`, 0) !== 0 };
  }
  return null;
}

/**
 * Servo PWM back to ArduPilot's logical command (-1..1): positive = roll right, pitch up, yaw right.
 * Undoes SERVOn_REVERSED, so the sign follows the command, not how the servo is installed.
 */
export function servoCommand(pwm: number, ch: ServoChannel): number {
  if (!(pwm > 0)) return 0;
  const span = pwm >= ch.trim ? ch.max - ch.trim : ch.trim - ch.min;
  const v = span > 0 ? (pwm - ch.trim) / span : 0;
  return v === 0 ? 0 : Math.min(Math.max(ch.reversed ? -v : v, -1), 1);
}

export function buildArdupilotFlight(log: DfLog, entry: LogIndexEntry, fileName: string): Flight {
  const M = log.messages;
  const fw = apFirmware(log);
  const lo = entry.tStartUs ?? 0;
  const hi = entry.tEndUs ?? Infinity;
  const warnings: string[] = [];
  if (log.stats.corruptBytes > 0) warnings.push(`${log.stats.corruptBytes} ødelagte bytes ble hoppet over.`);
  if (log.stats.truncated) warnings.push('Loggen slutter midt i en melding (avkuttet fil).');

  // Main time base: ATT
  const att = M.ATT;
  const attRows = rows(att, lo, hi, false);
  if (!att || attRows.length < 2) throw new Error('Loggen inneholder ingen attitude-data (ATT) i denne flyturen.');
  const n = attRows.length;
  const t0 = att.timeUs[attRows[0]];
  const time = new Float64Array(n);
  const roll = new Float32Array(n);
  const pitch = new Float32Array(n);
  const yaw = new Float32Array(n);
  attRows.forEach((r, k) => {
    time[k] = (att.timeUs[r] - t0) / 1e6;
    roll[k] = att.num.Roll[r];
    pitch[k] = att.num.Pitch[r];
    yaw[k] = att.num.Yaw[r];
  });
  const duration = time[n - 1];
  const rel = (us: number) => (us - t0) / 1e6;

  const series: Series[] = [];
  /** Add a series from message m resampled onto the main base */
  const add = (key: string, label: string, unit: string, group: SeriesGroup, m: DfMessages | undefined, values: Float64Array | null, scale = 1, offset = 0, instanceZero = true) => {
    if (!m || !values) return null;
    const rs = rows(m, lo, hi, instanceZero);
    if (rs.length === 0) return null;
    const ts = rs.map((r) => rel(m.timeUs[r]));
    const vs = rs.map((r) => values[r] * scale + offset);
    const s: Series = { key, label, unit, group, base: 'main', values: resample(ts, vs, time) };
    series.push(s);
    return s;
  };

  // Throttle (%): 4.x CTUN.ThO 0..1, old CTUN.ThrOut 0..1000, else RCOU ch3 PWM
  const ctun = M.CTUN;
  const rcou = M.RCOU;
  // Copter logs ThO as 0..1; Plane logs the scaled servo output, already in percent
  if (ctun?.num.ThO) add('throttle', 'Gass', '%', 'throttle', ctun, ctun.num.ThO, fw.vehicle === 'plane' ? 1 : 100);
  else if (ctun?.num.ThrOut) add('throttle', 'Gass', '%', 'throttle', ctun, ctun.num.ThrOut, 0.1);
  else if (rcou) add('throttle', 'Gass', '%', 'throttle', rcou, field(rcou, 'C3', 'Ch3'), 0.1, -100);

  // Battery
  const bat = M.BAT ?? M.CURR;
  const vbat = add('vbat', 'Batterispenning', 'V', 'battery', bat, field(bat, 'Volt'));
  const current = add('current', 'Strøm', 'A', 'battery', bat, field(bat, 'Curr'));
  const mahS = add('mah', 'Forbruk', 'mAh', 'battery', bat, field(bat, 'CurrTot'));
  if (mahS) {
    const base = mahS.values[0];
    for (let i = 0; i < n; i++) mahS.values[i] -= base;
  }

  // Link
  const rssi = M.RSSI;
  add('rssi', 'RSSI', '%', 'link', rssi, field(rssi, 'RXRSSI'), 100);
  add('lq', 'Linkkvalitet', '%', 'link', rssi, field(rssi, 'RXLQ'));

  // Baro altitude relative to flight start
  const baroSrc = ctun && field(ctun, 'BAlt', 'BarAlt') ? ctun : M.BARO;
  const baro = add('baroAlt', 'Høyde (baro)', 'm', 'altitude', baroSrc, field(baroSrc, 'BAlt', 'BarAlt', 'Alt'));
  if (baro) {
    const b0 = baro.values[0];
    for (let i = 0; i < n; i++) baro.values[i] -= b0;
  }

  const headers: Record<string, string> = {};
  const parm = M.PARM;
  if (parm) for (let i = 0; i < parm.count; i++) headers[parm.str.Name[i]] = String(parm.num.Value[i]);

  // Plane control surfaces (logical command, -100..100 %), from the servo outputs and SERVOn_* parameters
  if (fw.vehicle === 'plane' && rcou) {
    for (const ctl of PLANE_CONTROLS) {
      const ch = servoChannel(headers, ctl.fn);
      if (!ch) continue;
      const raw = field(rcou, `C${ch.n}`, `Ch${ch.n}`);
      if (!raw) continue;
      const v = Float64Array.from(raw, (pwm) => servoCommand(pwm, ch));
      add(ctl.key, ctl.label, '%', 'motors', rcou, v, 100);
    }
  }

  // Motors (% of 1000..2000 µs), RC input
  const outName = fw.vehicle === 'plane' ? 'Servo' : 'Motor';
  for (let c = 1; c <= 4; c++) add(`motor${c - 1}`, `${outName} ${c}`, '%', 'motors', rcou, field(rcou, `C${c}`, `Ch${c}`), 0.1, -100);
  const rcin = M.RCIN;
  const rcNames = ['roll', 'pitch', 'gass', 'yaw'];
  for (let c = 1; c <= 4; c++) add(`rc${c - 1}`, `RC ${rcNames[c - 1]}`, 'µs', 'rc', rcin, field(rcin, `C${c}`, `Ch${c}`));

  // GPS
  const { gps, home, gpsMessage, dropped } = buildTrack(log, lo, hi, t0);
  if (dropped > 0) warnings.push(`${dropped} ugyldige GPS-punkter ble filtrert bort.`);
  if (gps) series.push(...gpsSeries(gps));

  series.push(
    { key: 'roll', label: 'Roll', unit: '°', group: 'attitude', base: 'main', values: roll },
    { key: 'pitch', label: 'Pitch', unit: '°', group: 'attitude', base: 'main', values: pitch },
  );

  const { events, modes } = buildEvents(log, fw.vehicle, lo, hi, rel, duration);

  const summary = buildSummary({
    time,
    duration,
    gps,
    vbat: vbat?.values ?? null,
    current: current?.values ?? null,
    mAh: mahS?.values ?? null,
    headers,
  });

  return {
    id: `${fileName}#${entry.index}`,
    fileName,
    logIndex: entry.index,
    firmwareType: 'ardupilot',
    firmwareVersion: fw.version,
    firmwareRevision: fw.revision,
    craftName: fw.frame ?? '',
    craftKind: fw.vehicle === 'plane' ? 'plane' : 'quad',
    startDatetime: gpsStartDatetime(log, t0),
    headers,
    t0,
    duration,
    time,
    series,
    gps,
    gpsMessage,
    home,
    attitude: { roll, pitch, yaw, source: 'logged' },
    events,
    modes,
    summary,
    warnings,
    stats: {
      corruptFrames: log.stats.corruptBytes,
      validMainFrames: n,
      desyncFrames: 0,
      totalBytes: log.stats.totalBytes,
      truncated: log.stats.truncated,
      corruptAt: [],
    },
    raw: { main: { names: ['time'], stride: 1, count: 0, values: new Int32Array(0), time: new Float64Array(0) }, gps: null },
  };
}

const GPS_EPOCH_MS = Date.UTC(1980, 0, 6);
const GPS_LEAP_MS = 18_000; // GPS − UTC since 2017

/** Wall-clock time of t0 from the first GPS fix carrying week + time-of-week */
function gpsStartDatetime(log: DfLog, t0: number): string | null {
  const g = log.messages.GPS;
  if (!g) return null;
  const week = field(g, 'GWk', 'Week');
  // Old logs: GPS time-of-week is in TimeMS (boot time is in T)
  const tow = g.num.GMS ?? (g.num.T ? g.num.TimeMS : null);
  if (!week || !tow) return null;
  for (let i = 0; i < g.count; i++) {
    if (week[i] <= 0 || g.num.Status[i] < 3) continue;
    if (g.instance && g.instance[i] !== 0) continue;
    const ms = GPS_EPOCH_MS + week[i] * 604_800_000 + tow[i] - GPS_LEAP_MS - (g.timeUs[i] - t0) / 1000;
    return new Date(Math.round(ms)).toISOString();
  }
  return null;
}

function buildTrack(log: DfLog, lo: number, hi: number, t0: number) {
  const g = log.messages.GPS;
  if (!g || g.count === 0) {
    return { gps: null, home: null, dropped: 0, gpsMessage: 'Loggen inneholder ingen GPS-meldinger. Koble til GPS og sjekk at GPS logges (LOG_BITMASK).' };
  }
  const keep: number[] = [];
  let dropped = 0;
  let anyRow = false;
  let lastT = -Infinity;
  let lastLat = NaN;
  let lastLon = NaN;
  for (let i = 0; i < g.count; i++) {
    const t = g.timeUs[i];
    if (t < lo || t > hi) continue;
    if (g.instance && g.instance[i] !== 0) continue;
    anyRow = true;
    const la = g.num.Lat[i];
    const lon = g.num.Lng[i];
    const valid = g.num.Status[i] >= 3 && Math.abs(la) <= 90 && Math.abs(lon) <= 180 && !(la === 0 && lon === 0) && t >= lastT;
    let jumpOk = true;
    if (valid && Number.isFinite(lastLat)) {
      const dt = Math.max((t - lastT) / 1e6, 0.05);
      jumpOk = haversine(lastLat, lastLon, la, lon) / dt < 150;
    }
    if (valid && jumpOk) {
      keep.push(i);
      lastT = t;
      lastLat = la;
      lastLon = lon;
    } else if (valid) dropped++;
  }
  if (keep.length < 2) {
    return {
      gps: null,
      home: null,
      dropped: 0,
      gpsMessage: anyRow
        ? 'GPS-en hadde ikke 3D-fix i denne flyturen, så flyruta kan ikke vises. Vent på fix før arming.'
        : 'Ingen GPS-data i denne delen av loggen.',
    };
  }
  const k = keep.length;
  const track: GpsTrack = {
    count: k,
    t: new Float64Array(k),
    lat: new Float64Array(k),
    lon: new Float64Array(k),
    altMsl: new Float32Array(k),
    altRel: new Float32Array(k),
    speed: new Float32Array(k),
    course: new Float32Array(k),
    numSat: new Float32Array(k),
    distHome: new Float32Array(k),
  };
  keep.forEach((i, j) => {
    track.t[j] = Math.max(0, (g.timeUs[i] - t0) / 1e6);
    track.lat[j] = g.num.Lat[i];
    track.lon[j] = g.num.Lng[i];
    track.altMsl[j] = g.num.Alt[i];
    track.speed[j] = g.num.Spd?.[i] ?? 0;
    track.course[j] = g.num.GCrs?.[i] ?? 0;
    track.numSat[j] = g.num.NSats?.[i] ?? 0;
  });

  const home = findHome(log, lo, hi, track, t0);
  for (let j = 0; j < k; j++) {
    track.altRel[j] = track.altMsl[j] - home.altMsl;
    track.distHome[j] = haversine(home.lat, home.lon, track.lat[j], track.lon[j]);
  }
  return { gps: track, home, dropped, gpsMessage: null };
}

/** ORGN (4.x, type 0 = EKF origin / 1 = home) or else first valid fix at/after arm */
function findHome(log: DfLog, lo: number, hi: number, track: GpsTrack, t0: number): NonNullable<Flight['home']> {
  const orgn = log.messages.ORGN;
  if (orgn && orgn.count > 0) {
    let pick = -1;
    for (let i = 0; i < orgn.count; i++) {
      if (orgn.timeUs[i] > hi) break;
      const type = orgn.num.Type?.[i] ?? 0;
      if (orgn.num.Lat[i] === 0 && orgn.num.Lng[i] === 0) continue;
      if (type === 1 || pick < 0) pick = i;
    }
    if (pick >= 0) return { lat: orgn.num.Lat[pick], lon: orgn.num.Lng[pick], altMsl: orgn.num.Alt[pick] };
  }
  const ev = log.messages.EV;
  let armUs = lo;
  if (ev) {
    for (let i = 0; i < ev.count; i++) {
      if (ev.num.Id[i] === EV.ARMED && ev.timeUs[i] >= lo && ev.timeUs[i] <= hi) {
        armUs = ev.timeUs[i];
        break;
      }
    }
  }
  const armT = (armUs - t0) / 1e6;
  let j = 0;
  while (j < track.count - 1 && track.t[j] < armT) j++;
  return { lat: track.lat[j], lon: track.lon[j], altMsl: track.altMsl[j] };
}

function buildEvents(log: DfLog, vehicle: ReturnType<typeof apFirmware>['vehicle'], lo: number, hi: number, rel: (us: number) => number, duration: number): { events: FlightEvent[]; modes: ModeChange[] } {
  const events: FlightEvent[] = [];
  const clamp = (t: number) => Math.min(duration, Math.max(0, t));
  const inWin = (t: number) => t >= lo && t <= hi;
  let disarmed = false;
  const ev = log.messages.EV;
  if (ev) {
    for (let i = 0; i < ev.count; i++) {
      const t = ev.timeUs[i];
      if (!inWin(t)) continue;
      const id = ev.num.Id[i];
      if (id === EV.ARMED) events.push({ t: clamp(rel(t)), kind: 'arm', label: 'Arm' });
      else if (id === EV.DISARMED) {
        events.push({ t: clamp(rel(t)), kind: 'disarm', label: 'Disarm' });
        disarmed = true;
      }
    }
  }
  const mode = log.messages.MODE;
  const modes: ModeChange[] = [];
  if (mode) {
    for (let i = 0; i < mode.count; i++) {
      const t = mode.timeUs[i];
      const num = mode.num.ModeNum?.[i] ?? mode.num.Mode[i];
      const name = modeName(vehicle, num);
      // The mode set before this flight started still applies at t = 0
      if (t < lo) modes[0] = { t: 0, label: name };
      if (!inWin(t)) continue;
      if (modes[modes.length - 1]?.label !== name) modes.push({ t: clamp(rel(t)), label: name });
      events.push({ t: clamp(rel(t)), kind: RESCUE_MODES.has(name) ? 'rescue' : 'mode', label: name });
    }
  }
  const err = log.messages.ERR;
  if (err) {
    for (let i = 0; i < err.count; i++) {
      const t = err.timeUs[i];
      if (!inWin(t)) continue;
      const sub = FAILSAFE_SUBSYS[err.num.Subsys[i]];
      if (!sub) continue;
      const on = err.num.ECode[i] !== 0;
      events.push({ t: clamp(rel(t)), kind: on ? 'failsafe' : 'failsafe-end', label: on ? `Failsafe: ${sub}` : `Failsafe slutt: ${sub}` });
    }
  }
  if (!disarmed) events.push({ t: duration, kind: 'end', label: 'Loggslutt' });
  events.sort((a, b) => a.t - b.t);
  return { events, modes };
}
