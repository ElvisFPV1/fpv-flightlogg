/**
 * MAVLink telemetry log (.tlog) reader, as saved by Mission Planner and QGroundControl:
 * each packet is prefixed by an 8-byte big-endian receive time in µs since 1970.
 * Supports MAVLink v1 (0xFE) and v2 (0xFD, incl. signed and truncated payloads).
 *
 * Also reads raw MAVLink streams without the time prefix (Mission Planner .rlog, or telemetry
 * saved as .bin by some ground stations). Time then comes from the vehicle clock (time_boot_ms
 * in the autopilot's messages), and SYSTEM_TIME gives the wall-clock offset when GPS time is known.
 *
 * The vehicle's messages are translated into the same message names and units as the
 * ArduPilot DataFlash decoder produces (ATT, GPS, BAT, CTUN, BARO, RCOU, RCIN, RSSI,
 * EV, MODE, ORGN, MSG, PARM), so buildArdupilotFlight can build the Flight unchanged.
 */
import type { DfLog, DfMessages } from '../ardupilot/dataflash';
import { EV } from '../ardupilot/meta';
import { DEFS, type FieldType, type MsgDef } from './defs';

const STX_V1 = 0xfe;
const STX_V2 = 0xfd;
/** Plausible receive times: 2000-01-01 .. 2100-01-01 */
const TS_MIN = 946_684_800e6;
const TS_MAX = 4_102_444_800e6;
const MAV_AUTOPILOT_INVALID = 8;
const MAV_TYPE_GCS = 6;

const SIZE: Record<FieldType, number> = { f: 4, d: 8, c: 1, b: 1, B: 1, h: 2, H: 2, i: 4, I: 4, q: 8, Q: 8 };

export interface MavPacket {
  /** Receive time, µs since 1970 */
  t: number;
  msgId: number;
  sys: number;
  comp: number;
  name: string;
  f: Record<string, number | number[] | string>;
}

interface Layout {
  def: MsgDef;
  length: number;
  offsets: number[];
  /** Byte offset of time_boot_ms, or -1 */
  bootOffset: number;
}

const MSG_SYSTEM_TIME = 2;

const LAYOUTS = new Map<number, Layout>();
for (const [id, def] of Object.entries(DEFS)) {
  let o = 0;
  const offsets: number[] = [];
  for (const [, type, n] of def.fields) {
    offsets.push(o);
    o += SIZE[type] * Math.max(1, n);
  }
  const b = def.fields.findIndex(([name]) => name === 'time_boot_ms');
  LAYOUTS.set(Number(id), { def, length: o, offsets, bootOffset: b >= 0 ? offsets[b] : -1 });
}

function readTs(d: Uint8Array, p: number): number {
  return readU32BE(d, p) * 2 ** 32 + readU32BE(d, p + 4);
}
function readU32BE(d: Uint8Array, p: number): number {
  return ((d[p] << 24) >>> 0) + (d[p + 1] << 16) + (d[p + 2] << 8) + d[p + 3];
}

/** Bytes before each MAVLink frame: 8 for .tlog (receive time), 0 for a raw stream */
type Prefix = 0 | 8;

/** Total frame size (incl. any time prefix) if a plausible frame starts at p, else 0 */
function frameAt(d: Uint8Array, p: number, pre: Prefix = 8): number {
  if (p + pre + 8 > d.length) return 0;
  const stx = d[p + pre];
  if (stx !== STX_V1 && stx !== STX_V2) return 0;
  if (pre) {
    const ts = readTs(d, p);
    if (ts < TS_MIN || ts > TS_MAX) return 0;
  }
  const len = d[p + pre + 1];
  if (stx === STX_V1) return pre + 6 + len + 2;
  const flags = d[p + pre + 2];
  if (flags & ~1) return 0; // only the "signed" flag is defined
  return pre + 10 + len + 2 + (flags & 1 ? 13 : 0);
}

function crcX25(d: Uint8Array, start: number, end: number, extra: number): number {
  let crc = 0xffff;
  const acc = (b: number) => {
    let tmp = b ^ (crc & 0xff);
    tmp = (tmp ^ (tmp << 4)) & 0xff;
    crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
  };
  for (let i = start; i < end; i++) acc(d[i]);
  acc(extra);
  return crc;
}

/** True if the data starts with (at least two) consecutive .tlog frames */
export function isTlog(d: Uint8Array): boolean {
  let p = 0;
  for (let k = 0; k < 3; k++) {
    const n = frameAt(d, p);
    if (!n || p + n > d.length) return false;
    p += n;
    if (p === d.length) return true; // tiny file: every frame lined up
  }
  return true;
}

/**
 * True if the data is a raw MAVLink stream (no time prefix): the first frames line up
 * back to back and at least two known messages have a valid CRC.
 */
export function isRawMavlink(d: Uint8Array): boolean {
  let p = 0;
  while (p < Math.min(d.length, 300) && d[p] !== STX_V1 && d[p] !== STX_V2) p++;
  let frames = 0;
  let valid = 0;
  while (frames < 8) {
    const n = frameAt(d, p, 0);
    if (!n || p + n > d.length) break;
    if (crcOk(d, p, 0)) valid++;
    frames++;
    p += n;
  }
  return valid >= 2 && frames >= 3;
}

/** Known message with a valid CRC at p? */
function crcOk(d: Uint8Array, p: number, pre: Prefix): boolean {
  const v2 = d[p + pre] === STX_V2;
  const len = d[p + pre + 1];
  const msgId = v2 ? d[p + pre + 7] | (d[p + pre + 8] << 8) | (d[p + pre + 9] << 16) : d[p + pre + 5];
  const hdrEnd = p + pre + (v2 ? 10 : 6);
  const lay = LAYOUTS.get(msgId);
  if (!lay) return false;
  return crcX25(d, p + pre + 1, hdrEnd + len, lay.def.crcExtra) === (d[hdrEnd + len] | (d[hdrEnd + len + 1] << 8));
}

const latin1 = new TextDecoder('latin1');

function unpack(lay: Layout, d: Uint8Array, start: number, len: number): Record<string, number | number[] | string> {
  // v2 strips trailing zero bytes; pad back to the full length
  let buf: Uint8Array;
  if (len >= lay.length) buf = d.subarray(start, start + lay.length);
  else {
    buf = new Uint8Array(lay.length);
    buf.set(d.subarray(start, start + len));
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, lay.length);
  const out: Record<string, number | number[] | string> = {};
  lay.def.fields.forEach(([name, type, n], k) => {
    const o = lay.offsets[k];
    if (type === 'c') {
      const s = buf.subarray(o, o + Math.max(1, n));
      const z = s.indexOf(0);
      out[name] = latin1.decode(z >= 0 ? s.subarray(0, z) : s);
      return;
    }
    const get = (off: number): number => {
      switch (type) {
        case 'f': return dv.getFloat32(off, true);
        case 'd': return dv.getFloat64(off, true);
        case 'b': return dv.getInt8(off);
        case 'B': return dv.getUint8(off);
        case 'h': return dv.getInt16(off, true);
        case 'H': return dv.getUint16(off, true);
        case 'i': return dv.getInt32(off, true);
        case 'I': return dv.getUint32(off, true);
        case 'q': return Number(dv.getBigInt64(off, true));
        default: return Number(dv.getBigUint64(off, true));
      }
    };
    if (n > 0) {
      const arr: number[] = [];
      for (let i = 0; i < n; i++) arr.push(get(o + i * SIZE[type]));
      out[name] = arr;
    } else out[name] = get(o);
  });
  return out;
}

export interface TlogStats {
  totalBytes: number;
  corruptBytes: number;
  truncated: boolean;
  packets: number;
  /** Raw streams: first vehicle clock reading (µs since boot, after reboot stitching), or -1 if none */
  firstClockUs: number;
  /** Raw streams: wall-clock time (µs since 1970) minus stream time, from SYSTEM_TIME; null if unknown */
  wallOffsetUs: number | null;
}

/**
 * Walk all frames; calls onPacket for every known message with a valid CRC (optionally only ids in `only`).
 * With `raw`, frames have no time prefix and packet times are the vehicle clock (µs since boot,
 * monotonic across reboots); packets before the first clock reading get t = -1.
 */
export function readTlog(d: Uint8Array, onPacket: (p: MavPacket) => void, only?: ReadonlySet<number>, raw = false): TlogStats {
  const stats: TlogStats = { totalBytes: d.length, corruptBytes: 0, truncated: false, packets: 0, firstClockUs: -1, wallOffsetUs: null };
  const pre: Prefix = raw ? 0 : 8;
  let p = 0;
  let lastT = raw ? -1 : 0;
  let clockSys = -1; // raw: the autopilot whose time_boot_ms drives the clock
  let lastBootUs = -1;
  let rebootBaseUs = 0;
  while (p < d.length) {
    const n = frameAt(d, p, pre);
    if (!n) {
      if (d.length - p < pre + 8) {
        stats.truncated = true; // tail too short for a frame
        break;
      }
      stats.corruptBytes++;
      p++;
      continue;
    }
    if (p + n > d.length) {
      stats.truncated = true;
      break;
    }
    const q = p + pre;
    const v2 = d[q] === STX_V2;
    const len = d[q + 1];
    const msgId = v2 ? d[q + 7] | (d[q + 8] << 8) | (d[q + 9] << 16) : d[q + 5];
    const hdrEnd = q + (v2 ? 10 : 6);
    const sys = v2 ? d[q + 5] : d[q + 3];
    const comp = v2 ? d[q + 6] : d[q + 4];
    const lay = LAYOUTS.get(msgId);
    if (lay) {
      const crc = d[hdrEnd + len] | (d[hdrEnd + len + 1] << 8);
      if (crcX25(d, q + 1, hdrEnd + len, lay.def.crcExtra) !== crc) {
        stats.corruptBytes++;
        p++;
        continue;
      }
      let t: number;
      let f: Record<string, number | number[] | string> | null = null;
      if (!raw) t = Math.max(readTs(d, p), lastT);
      else {
        // Vehicle clock: time_boot_ms from the autopilot (component 1)
        if (comp === 1 && lay.bootOffset >= 0 && (clockSys < 0 || sys === clockSys)) {
          f = unpack(lay, d, hdrEnd, len);
          const bootUs = (f.time_boot_ms as number) * 1000;
          if (bootUs > 0) {
            clockSys = sys;
            // Reboot (clock jumps back by > 5 s): continue from where the previous boot ended
            if (lastBootUs >= 0 && bootUs < lastBootUs - 5e6) rebootBaseUs += lastBootUs - bootUs;
            lastBootUs = bootUs;
            const st = bootUs + rebootBaseUs;
            if (stats.firstClockUs < 0) stats.firstClockUs = st;
            lastT = Math.max(st, lastT);
            if (msgId === MSG_SYSTEM_TIME && stats.wallOffsetUs === null && (f.time_unix_usec as number) > TS_MIN) {
              stats.wallOffsetUs = (f.time_unix_usec as number) - st;
            }
          }
        }
        t = lastT;
      }
      lastT = t;
      stats.packets++;
      if (!only || only.has(msgId)) onPacket({ t, msgId, sys, comp, name: lay.def.name, f: f ?? unpack(lay, d, hdrEnd, len) });
    } else if (!frameAt(d, p + n, pre) && p + n < d.length) {
      // unknown message: CRC can't be checked, so require the next frame to line up
      stats.corruptBytes++;
      p++;
      continue;
    }
    p += n;
  }
  return stats;
}

/** Column store for one pseudo-DataFlash message */
class Col {
  t: number[] = [];
  num: Record<string, number[]> = {};
  str: Record<string, string[]> = {};
  constructor(readonly name: string) {}
  push(t: number, values: Record<string, number>, strs?: Record<string, string>) {
    this.t.push(t);
    for (const [k, v] of Object.entries(values)) (this.num[k] ??= []).push(v);
    if (strs) for (const [k, v] of Object.entries(strs)) (this.str[k] ??= []).push(v);
  }
  done(): DfMessages {
    const num: Record<string, Float64Array> = {};
    for (const [k, v] of Object.entries(this.num)) num[k] = Float64Array.from(v);
    return {
      name: this.name,
      fields: [...Object.keys(this.num), ...Object.keys(this.str)],
      count: this.t.length,
      timeUs: Float64Array.from(this.t),
      num,
      str: this.str,
    };
  }
}

const PLANE_TYPES = new Set([1, 16, 19, 20, 21, 22, 23, 24, 25]);
const deg = (rad: number) => (rad * 180) / Math.PI;

/** Pressure altitude (m) from absolute pressure (hPa), standard atmosphere */
function pressureAlt(hPa: number): number {
  return 44330 * (1 - Math.pow(hPa / 1013.25, 1 / 5.255));
}

export interface MavLog extends DfLog {
  /** Times are µs since 1970 (true for .tlog, and for raw streams once SYSTEM_TIME had GPS time) */
  wallClock: boolean;
}

/**
 * Decode a .tlog (or, with `raw`, a raw MAVLink stream) into DataFlash-style messages
 * for the vehicle (first ArduPilot/autopilot system seen).
 */
export function decodeTlog(d: Uint8Array, raw = false): MavLog {
  // Pass 1 (heartbeats + battery only): find the vehicle and whether it sends BATTERY_STATUS.
  // Vehicle = system sending an autopilot heartbeat (not a GCS); prefer component 1.
  let vSys = -1;
  let vType = -1;
  let vFromAutopilot = false;
  const batterySys = new Set<number>();
  readTlog(
    d,
    (p) => {
      if (p.name === 'BATTERY_STATUS') {
        if (p.f.id === 0) batterySys.add(p.sys);
        return;
      }
      if (vFromAutopilot || p.f.autopilot === MAV_AUTOPILOT_INVALID || p.f.type === MAV_TYPE_GCS) return;
      if (vSys < 0 || (p.sys === vSys && p.comp === 1)) {
        vSys = p.sys;
        vType = p.f.type as number;
        vFromAutopilot = p.comp === 1;
      }
    },
    new Set([0, 147]),
    raw,
  );
  const plane = PLANE_TYPES.has(vType);
  // SYS_STATUS is only a fallback when the vehicle never sends BATTERY_STATUS (it has no mAh)
  const hasBattery = batterySys.has(vSys);

  const C = {
    ATT: new Col('ATT'), GPS: new Col('GPS'), BAT: new Col('BAT'), CTUN: new Col('CTUN'), BARO: new Col('BARO'),
    RCOU: new Col('RCOU'), RCIN: new Col('RCIN'), RSSI: new Col('RSSI'), EV: new Col('EV'), MODE: new Col('MODE'),
    ORGN: new Col('ORGN'), MSG: new Col('MSG'), PARM: new Col('PARM'),
  };

  let fix = -1; // -1 = no GPS_RAW_INT seen
  let sats = 0;
  let course = 0;
  let armed: boolean | null = null;
  let mode: number | null = null;
  let lastHome = '';

  // Pass 2: translate the vehicle's messages
  const stats = readTlog(d, (p) => {
    if (p.sys !== vSys) return;
    const f = p.f as Record<string, number> & Record<string, number[]> & Record<string, string>;
    const t = p.t;
    switch (p.name) {
      case 'HEARTBEAT': {
        if (p.comp !== 1 || f.autopilot === MAV_AUTOPILOT_INVALID) break;
        const a = (f.base_mode & 128) !== 0;
        if (armed === null ? a : a !== armed) C.EV.push(t, { Id: a ? EV.ARMED : EV.DISARMED });
        armed = a;
        if (f.custom_mode !== mode) C.MODE.push(t, { Mode: f.custom_mode, ModeNum: f.custom_mode });
        mode = f.custom_mode;
        break;
      }
      case 'ATTITUDE':
        C.ATT.push(t, { Roll: deg(f.roll), Pitch: deg(f.pitch), Yaw: (deg(f.yaw) + 360) % 360 });
        break;
      case 'GPS_RAW_INT':
        fix = f.fix_type;
        sats = f.satellites_visible === 255 ? 0 : f.satellites_visible;
        break;
      case 'GLOBAL_POSITION_INT': {
        const spd = Math.hypot(f.vx, f.vy) / 100;
        if (spd > 0.5) course = (deg(Math.atan2(f.vy, f.vx)) + 360) % 360;
        const status = fix < 0 ? (f.lat !== 0 || f.lon !== 0 ? 3 : 0) : fix;
        C.GPS.push(t, { Status: status, Lat: f.lat * 1e-7, Lng: f.lon * 1e-7, Alt: f.alt / 1000, Spd: spd, GCrs: course, NSats: sats });
        break;
      }
      case 'HOME_POSITION': {
        if (f.latitude === 0 && f.longitude === 0) break;
        const key = `${f.latitude},${f.longitude},${f.altitude}`;
        if (key === lastHome) break; // repeated on every request
        lastHome = key;
        C.ORGN.push(t, { Type: 1, Lat: f.latitude * 1e-7, Lng: f.longitude * 1e-7, Alt: f.altitude / 1000 });
        break;
      }
      case 'VFR_HUD':
        // CTUN.ThO convention: Plane logs percent, Copter 0..1
        C.CTUN.push(t, { ThO: plane ? f.throttle : f.throttle / 100 });
        break;
      case 'BATTERY_STATUS': {
        if (f.id !== 0) break;
        const v = (f.voltages as unknown as number[]).filter((x) => x !== 65535).reduce((s, x) => s + x, 0) / 1000;
        C.BAT.push(t, {
          Volt: v,
          Curr: f.current_battery < 0 ? 0 : f.current_battery / 100,
          CurrTot: f.current_consumed < 0 ? 0 : f.current_consumed,
        });
        break;
      }
      case 'SYS_STATUS':
        if (!hasBattery && f.voltage_battery !== 65535) {
          C.BAT.push(t, { Volt: f.voltage_battery / 1000, Curr: f.current_battery < 0 ? 0 : f.current_battery / 100 });
        }
        break;
      case 'SCALED_PRESSURE':
        if (f.press_abs > 0) C.BARO.push(t, { Alt: pressureAlt(f.press_abs) });
        break;
      case 'SERVO_OUTPUT_RAW': {
        if (f.port !== 0) break;
        const v: Record<string, number> = {};
        for (let c = 1; c <= 8; c++) v[`C${c}`] = f[`servo${c}_raw`];
        C.RCOU.push(t, v);
        break;
      }
      case 'RC_CHANNELS': {
        const v: Record<string, number> = {};
        for (let c = 1; c <= 8; c++) v[`C${c}`] = f[`chan${c}_raw`];
        C.RCIN.push(t, v);
        if (f.rssi !== 255) C.RSSI.push(t, { RXRSSI: f.rssi / 254 });
        break;
      }
      case 'STATUSTEXT':
        C.MSG.push(t, {}, { Message: f.text });
        break;
      case 'PARAM_VALUE':
        C.PARM.push(t, { Value: f.param_value }, { Name: f.param_id });
        break;
    }
  }, undefined, raw);

  if (raw) {
    // Packets before the first clock reading get the first reading; then shift to wall clock if known
    const first = Math.max(0, stats.firstClockUs);
    const off = stats.wallOffsetUs ?? 0;
    for (const col of Object.values(C)) for (let i = 0; i < col.t.length; i++) col.t[i] = (col.t[i] < 0 ? first : col.t[i]) + off;
  }

  // Every field must have one value per row (SYS_STATUS fallback has no CurrTot)
  const messages: Record<string, DfMessages> = {};
  for (const col of Object.values(C)) {
    if (col.t.length === 0) continue;
    for (const [k, v] of Object.entries(col.num)) if (v.length !== col.t.length) delete col.num[k];
    messages[col.name] = col.done();
  }
  return {
    messages,
    stats: { totalBytes: stats.totalBytes, corruptBytes: stats.corruptBytes, truncated: stats.truncated },
    wallClock: !raw || stats.wallOffsetUs !== null,
  };
}
