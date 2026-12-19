/**
 * MAVLink telemetry log (.tlog) reader, as saved by Mission Planner and QGroundControl:
 * each packet is prefixed by an 8-byte big-endian receive time in µs since 1970.
 * Supports MAVLink v1 (0xFE) and v2 (0xFD, incl. signed and truncated payloads).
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
}

const LAYOUTS = new Map<number, Layout>();
for (const [id, def] of Object.entries(DEFS)) {
  let o = 0;
  const offsets: number[] = [];
  for (const [, type, n] of def.fields) {
    offsets.push(o);
    o += SIZE[type] * Math.max(1, n);
  }
  LAYOUTS.set(Number(id), { def, length: o, offsets });
}

function readTs(d: Uint8Array, p: number): number {
  return readU32BE(d, p) * 2 ** 32 + readU32BE(d, p + 4);
}
function readU32BE(d: Uint8Array, p: number): number {
  return ((d[p] << 24) >>> 0) + (d[p + 1] << 16) + (d[p + 2] << 8) + d[p + 3];
}

/** Total frame size (incl. the 8-byte time prefix) if a plausible frame starts at p, else 0 */
function frameAt(d: Uint8Array, p: number): number {
  if (p + 8 + 8 > d.length) return 0;
  const stx = d[p + 8];
  if (stx !== STX_V1 && stx !== STX_V2) return 0;
  const ts = readTs(d, p);
  if (ts < TS_MIN || ts > TS_MAX) return 0;
  const len = d[p + 9];
  if (stx === STX_V1) return 8 + 6 + len + 2;
  const signed = (d[p + 10] & 1) !== 0;
  return 8 + 10 + len + 2 + (signed ? 13 : 0);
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
}

/** Walk all frames; calls onPacket for every known message with a valid CRC (optionally only ids in `only`) */
export function readTlog(d: Uint8Array, onPacket: (p: MavPacket) => void, only?: ReadonlySet<number>): TlogStats {
  const stats: TlogStats = { totalBytes: d.length, corruptBytes: 0, truncated: false, packets: 0 };
  let p = 0;
  let lastT = 0;
  while (p < d.length) {
    const n = frameAt(d, p);
    if (!n) {
      if (d.length - p < 16) {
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
    const v2 = d[p + 8] === STX_V2;
    const len = d[p + 9];
    const msgId = v2 ? d[p + 15] | (d[p + 16] << 8) | (d[p + 17] << 16) : d[p + 13];
    const hdrEnd = p + (v2 ? 18 : 14);
    const lay = LAYOUTS.get(msgId);
    if (lay) {
      const crc = d[hdrEnd + len] | (d[hdrEnd + len + 1] << 8);
      if (crcX25(d, p + 9, hdrEnd + len, lay.def.crcExtra) !== crc) {
        stats.corruptBytes++;
        p++;
        continue;
      }
      const t = Math.max(readTs(d, p), lastT);
      lastT = t;
      stats.packets++;
      if (!only || only.has(msgId)) onPacket({
        t,
        msgId,
        sys: v2 ? d[p + 13] : d[p + 11],
        comp: v2 ? d[p + 14] : d[p + 12],
        name: lay.def.name,
        f: unpack(lay, d, hdrEnd, len),
      });
    } else if (!frameAt(d, p + n) && p + n < d.length) {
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

/** Decode a .tlog into DataFlash-style messages for the vehicle (first ArduPilot/autopilot system seen) */
export function decodeTlog(d: Uint8Array): DfLog {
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
  });

  // Every field must have one value per row (SYS_STATUS fallback has no CurrTot)
  const messages: Record<string, DfMessages> = {};
  for (const col of Object.values(C)) {
    if (col.t.length === 0) continue;
    for (const [k, v] of Object.entries(col.num)) if (v.length !== col.t.length) delete col.num[k];
    messages[col.name] = col.done();
  }
  return { messages, stats: { totalBytes: stats.totalBytes, corruptBytes: stats.corruptBytes, truncated: stats.truncated } };
}
