/** Minimal ArduPilot DataFlash writer for tests (little-endian, A3 95 headers). */
const SIZES: Record<string, number> = {
  b: 1, B: 1, M: 1, h: 2, H: 2, c: 2, C: 2, i: 4, I: 4, e: 4, E: 4, L: 4, f: 4, n: 4, d: 8, q: 8, Q: 8, N: 16, Z: 64, a: 64,
};

export class DfWriter {
  private chunks: Uint8Array[] = [];
  private formats = new Map<number, string>();

  constructor() {
    this.formats.set(128, 'BBnNZ');
  }

  fmt(type: number, name: string, format: string, fields: string[]) {
    const len = 3 + [...format].reduce((s, c) => s + SIZES[c], 0);
    this.formats.set(type, format);
    this.msg(128, [type, len, name, format, fields.join(',')]);
    return this;
  }

  /** FMTU (type 177 by convention here): units/mults strings for an already defined type */
  fmtu(type: number, units: string, mults: string) {
    if (!this.formats.has(177)) this.fmt(177, 'FMTU', 'QBNN', ['TimeUS', 'FmtType', 'UnitIds', 'MultIds']);
    this.msg(177, [0, type, units, mults]);
    return this;
  }

  msg(type: number, values: (number | string)[]) {
    const format = this.formats.get(type);
    if (!format) throw new Error(`unknown type ${type}`);
    const len = 3 + [...format].reduce((s, c) => s + SIZES[c], 0);
    const buf = new Uint8Array(len);
    const dv = new DataView(buf.buffer);
    buf[0] = 0xa3;
    buf[1] = 0x95;
    buf[2] = type;
    let o = 3;
    [...format].forEach((c, i) => {
      const v = values[i];
      const n = typeof v === 'number' ? v : 0;
      switch (c) {
        case 'b': dv.setInt8(o, n); break;
        case 'B': case 'M': dv.setUint8(o, n); break;
        case 'h': dv.setInt16(o, n, true); break;
        case 'H': dv.setUint16(o, n, true); break;
        case 'c': dv.setInt16(o, Math.round(n * 100), true); break;
        case 'C': dv.setUint16(o, Math.round(n * 100), true); break;
        case 'i': dv.setInt32(o, n, true); break;
        case 'I': dv.setUint32(o, n, true); break;
        case 'e': dv.setInt32(o, Math.round(n * 100), true); break;
        case 'E': dv.setUint32(o, Math.round(n * 100), true); break;
        case 'L': dv.setInt32(o, Math.round(n * 1e7), true); break;
        case 'f': dv.setFloat32(o, n, true); break;
        case 'd': dv.setFloat64(o, n, true); break;
        case 'q': dv.setBigInt64(o, BigInt(Math.round(n)), true); break;
        case 'Q': dv.setBigUint64(o, BigInt(Math.round(n)), true); break;
        case 'n': case 'N': case 'Z': {
          const s = new TextEncoder().encode(String(v ?? ''));
          buf.set(s.slice(0, SIZES[c]), o);
          break;
        }
        default: break;
      }
      o += SIZES[c];
    });
    this.chunks.push(buf);
    return this;
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

/** Common 4.x definitions used by several tests */
export const T = { PARM: 129, MSG: 130, GPS: 131, ATT: 132, BAT: 133, EV: 134, MODE: 135, ERR: 136, ORGN: 137, CTUN: 138, RCOU: 139, RSSI: 140, BARO: 141 };

export function modernHeader(w = new DfWriter()): DfWriter {
  w.fmt(T.MSG, 'MSG', 'QZ', ['TimeUS', 'Message'])
    .fmt(T.GPS, 'GPS', 'QBBIHBcLLeffffB', ['TimeUS', 'I', 'Status', 'GMS', 'GWk', 'NSats', 'HDop', 'Lat', 'Lng', 'Alt', 'Spd', 'GCrs', 'VZ', 'Yaw', 'U'])
    .fmtu(T.GPS, 's#-s-S-DUmnhnh-', 'F--C--0GGB000--')
    .fmt(T.ATT, 'ATT', 'QccccCCCCB', ['TimeUS', 'DesRoll', 'Roll', 'DesPitch', 'Pitch', 'DesYaw', 'Yaw', 'ErrRP', 'ErrYaw', 'AEKF'])
    .fmt(T.BAT, 'BAT', 'QBfffffcfB', ['TimeUS', 'Inst', 'Volt', 'VoltR', 'Curr', 'CurrTot', 'EnrgTot', 'Temp', 'Res', 'RemPct'])
    .fmtu(T.BAT, 's#vvAaXOw%', 'F-000!/?00')
    .fmt(T.EV, 'EV', 'QB', ['TimeUS', 'Id'])
    .fmt(T.MODE, 'MODE', 'QMBB', ['TimeUS', 'Mode', 'ModeNum', 'Rsn'])
    .fmt(T.ERR, 'ERR', 'QBB', ['TimeUS', 'Subsys', 'ECode'])
    .fmt(T.ORGN, 'ORGN', 'QBLLe', ['TimeUS', 'Type', 'Lat', 'Lng', 'Alt'])
    .fmt(T.CTUN, 'CTUN', 'Qffffffefhhf', ['TimeUS', 'ThI', 'ABst', 'ThO', 'ThH', 'DAlt', 'Alt', 'BAlt', 'DSAlt', 'SAlt', 'TAlt', 'DCRt'])
    .fmt(T.RCOU, 'RCOU', 'QHHHHHHHH', ['TimeUS', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8'])
    .fmt(T.RSSI, 'RSSI', 'Qff', ['TimeUS', 'RXRSSI', 'RXLQ']);
  w.msg(T.MSG, [1000, 'ArduCopter V4.5.7 (2a3dc4b7)']).msg(T.MSG, [1001, 'Frame: QUAD/X']);
  return w;
}
