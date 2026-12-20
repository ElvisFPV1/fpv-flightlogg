/**
 * Writes synthetic .tlog files (MAVLink v1 or v2 frames with 8-byte BE µs prefix) for tests.
 * With `raw`, frames have no prefix (raw MAVLink stream, like Mission Planner's .rlog) and
 * time_boot_ms is filled from the time given to add() relative to `bootUs`.
 */
import { DEFS } from '../../src/parser/mavlink/defs';

const SIZE: Record<string, number> = { f: 4, d: 8, c: 1, b: 1, B: 1, h: 2, H: 2, i: 4, I: 4, q: 8, Q: 8 };

function crc(bytes: number[], extra: number): number {
  let c = 0xffff;
  for (const b of [...bytes, extra]) {
    let t = b ^ (c & 0xff);
    t = (t ^ (t << 4)) & 0xff;
    c = ((c >> 8) ^ (t << 8) ^ (t << 3) ^ (t >> 4)) & 0xffff;
  }
  return c;
}

export class TlogWriter {
  private chunks: number[] = [];
  private seq = 0;

  constructor(private v2 = false, private raw: { bootUs: number } | null = null) {}

  add(tUs: number, name: string, values: Record<string, number | string | number[]>, sys = 1, comp = 1, opts: { badCrc?: boolean } = {}) {
    const [idStr, def] = Object.entries(DEFS).find(([, d]) => d.name === name)!;
    const id = Number(idStr);
    let len = 0;
    for (const [, t, n] of def.fields) len += SIZE[t] * Math.max(1, n);
    const buf = new ArrayBuffer(len);
    const dv = new DataView(buf);
    let o = 0;
    for (const [field, t, n] of def.fields) {
      const v = values[field] ?? (this.raw && field === 'time_boot_ms' ? Math.round((tUs - this.raw.bootUs) / 1000) : 0);
      const count = Math.max(1, n);
      for (let i = 0; i < count; i++) {
        const x = t === 'c' ? (typeof v === 'string' ? v.charCodeAt(i) || 0 : 0) : Array.isArray(v) ? (v[i] ?? 0) : (v as number);
        const off = o + i * SIZE[t];
        switch (t) {
          case 'f': dv.setFloat32(off, x, true); break;
          case 'd': dv.setFloat64(off, x, true); break;
          case 'c': case 'B': dv.setUint8(off, x); break;
          case 'b': dv.setInt8(off, x); break;
          case 'h': dv.setInt16(off, x, true); break;
          case 'H': dv.setUint16(off, x, true); break;
          case 'i': dv.setInt32(off, x, true); break;
          case 'I': dv.setUint32(off, x, true); break;
          case 'q': dv.setBigInt64(off, BigInt(x), true); break;
          default: dv.setBigUint64(off, BigInt(x), true);
        }
      }
      o += SIZE[t] * count;
    }
    let payload = [...new Uint8Array(buf)];
    if (this.v2) while (payload.length > 1 && payload[payload.length - 1] === 0) payload.pop(); // v2 truncation
    const hdr = this.v2
      ? [payload.length, 0, 0, this.seq++ & 0xff, sys, comp, id & 0xff, (id >> 8) & 0xff, id >> 16]
      : [payload.length, this.seq++ & 0xff, sys, comp, id];
    let c = crc([...hdr, ...payload], def.crcExtra);
    if (opts.badCrc) c ^= 0xffff;
    const ts = BigInt(Math.round(tUs));
    const tsBytes: number[] = [];
    for (let i = 7; i >= 0; i--) tsBytes.push(Number((ts >> BigInt(i * 8)) & 0xffn));
    this.chunks.push(...(this.raw ? [] : tsBytes), this.v2 ? 0xfd : 0xfe, ...hdr, ...payload, c & 0xff, c >> 8);
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}
