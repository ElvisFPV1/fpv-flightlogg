/**
 * ArduPilot DataFlash (.bin) decoder.
 *
 * Message layout and format characters follow JsDataflashParser
 * (github.com/Williangalvani/JsDataflashParser, GPL-3.0, used by UAV Log Viewer)
 * and pymavlink DFReader. As in pymavlink, values are scaled by their format type only
 * (c/C/e/E ×0.01, L ×1e-7); FMTU is used to find instance fields.
 */

const HEAD1 = 0xa3;
const HEAD2 = 0x95;
const FMT_TYPE = 0x80;

const SIZES: Record<string, number> = {
  b: 1, B: 1, M: 1, h: 2, H: 2, c: 2, C: 2, i: 4, I: 4, e: 4, E: 4, L: 4, f: 4, n: 4, d: 8, q: 8, Q: 8, N: 16, Z: 64, a: 64,
};
const STRING_TYPES = new Set(['n', 'N', 'Z']);

/** Fields without FMTU (old logs) that are logged in scaled integers */
const LEGACY_SCALE: Record<string, Record<string, number>> = {
  CURR: { Volt: 0.01, Curr: 0.01, Vcc: 0.001 },
};

export interface DfMessages {
  name: string;
  fields: string[];
  count: number;
  timeUs: Float64Array;
  num: Record<string, Float64Array>;
  str: Record<string, string[]>;
  instance?: Uint8Array;
}

export interface DfLog {
  messages: Record<string, DfMessages>;
  stats: { totalBytes: number; corruptBytes: number; truncated: boolean };
}

export class DataflashError extends Error {}

interface Fmt {
  /** Identity of this layout (a type id can be redefined later in a file) */
  key: string;
  type: number;
  name: string;
  length: number;
  format: string;
  fields: string[];
  offsets: number[];
}

export function isDataflash(data: Uint8Array): boolean {
  return data.length >= 3 && data[0] === HEAD1 && data[1] === HEAD2 && data[2] === FMT_TYPE;
}

const td = new TextDecoder('latin1');
function cstr(data: Uint8Array, start: number, len: number): string {
  let end = start;
  const max = start + len;
  while (end < max && data[end] !== 0) end++;
  return td.decode(data.subarray(start, end));
}

function readFmt(data: Uint8Array, p: number): Fmt | null {
  // p points at the header; FMT body: type B, length B, name n, format N, labels Z
  const type = data[p + 3];
  const length = data[p + 4];
  const name = cstr(data, p + 5, 4);
  const format = cstr(data, p + 9, 16);
  const labels = cstr(data, p + 25, 64);
  const fields = labels ? labels.split(',') : [];
  let size = 3;
  const offsets: number[] = [];
  for (const c of format) {
    const s = SIZES[c];
    if (s === undefined) return null;
    offsets.push(size);
    size += s;
  }
  if (size !== length || fields.length !== format.length || !name) return null;
  return { key: `${type}|${name}|${format}|${labels}`, type, name, length, format, fields, offsets };
}

function readNum(dv: DataView, o: number, c: string): number {
  switch (c) {
    case 'b': return dv.getInt8(o);
    case 'B': case 'M': return dv.getUint8(o);
    case 'h': return dv.getInt16(o, true);
    case 'H': return dv.getUint16(o, true);
    case 'c': return dv.getInt16(o, true) / 100;
    case 'C': return dv.getUint16(o, true) / 100;
    case 'i': return dv.getInt32(o, true);
    case 'I': return dv.getUint32(o, true);
    case 'e': return dv.getInt32(o, true) / 100;
    case 'E': return dv.getUint32(o, true) / 100;
    case 'L': return dv.getInt32(o, true) / 1e7;
    case 'f': return dv.getFloat32(o, true);
    case 'd': return dv.getFloat64(o, true);
    case 'q': return Number(dv.getBigInt64(o, true));
    case 'Q': return Number(dv.getBigUint64(o, true));
    default: return NaN;
  }
}

/**
 * Walk the file once. Calls onMsg for every valid message; returns stats.
 * FMT messages are always registered before onMsg is called for them.
 */
function walk(data: Uint8Array, fmts: Map<number, Fmt>, onMsg: (f: Fmt, p: number) => void) {
  let p = 0;
  let corruptBytes = 0;
  let truncated = false;
  const n = data.length;
  // Flash-chip and MAVLink downloads can end in 0xFF/0x00 padding: not corruption
  let padFrom = n;
  const padByte = data[n - 1];
  if (padByte === 0xff || padByte === 0x00) while (padFrom > 0 && data[padFrom - 1] === padByte) padFrom--;
  while (p + 3 <= n) {
    if (p >= padFrom) break;
    if (data[p] !== HEAD1 || data[p + 1] !== HEAD2) {
      p++;
      corruptBytes++;
      continue;
    }
    const type = data[p + 2];
    if (type === FMT_TYPE) {
      if (p + 89 > n) {
        truncated = true;
        break;
      }
      const f = readFmt(data, p);
      if (!f) {
        p++;
        corruptBytes++;
        continue;
      }
      if (f.type === FMT_TYPE) {
        p += 89;
        continue;
      }
      fmts.set(f.type, f);
      onMsg(fmts.get(FMT_TYPE)!, p);
      p += 89;
      continue;
    }
    const f = fmts.get(type);
    if (!f) {
      p++;
      corruptBytes++;
      continue;
    }
    if (p + f.length > n) {
      truncated = true;
      break;
    }
    // A valid message is followed by another header (or end of file)
    const next = p + f.length;
    if (next + 2 <= n && next < padFrom && (data[next] !== HEAD1 || data[next + 1] !== HEAD2)) {
      p++;
      corruptBytes++;
      continue;
    }
    onMsg(f, p);
    p = next;
  }
  if (p < padFrom && !truncated && n - p < 3) truncated = true;
  return { corruptBytes, truncated };
}

const FMT_SELF: Fmt = { key: 'FMT', type: FMT_TYPE, name: 'FMT', length: 89, format: 'BBnNZ', fields: ['Type', 'Length', 'Name', 'Format', 'Columns'], offsets: [3, 4, 5, 9, 25] };

export interface DecodeOptions {
  /** Only decode these message names (all are still walked and validated). Default: all. */
  only?: ReadonlySet<string>;
}

export function decodeDataflash(data: Uint8Array, options: DecodeOptions = {}): DfLog {
  const only = options.only;
  if (!isDataflash(data)) throw new DataflashError('Fila er ikke en ArduPilot DataFlash-logg (.bin).');
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);

  // Pass 1: formats, counts, and FMTU instance fields
  const counts = new Map<string, number>();
  const fmts1 = new Map<number, Fmt>([[FMT_TYPE, FMT_SELF]]);
  const instanceField = new Map<number, number>(); // type -> field index
  let fmtuType = -1;
  walk(data, fmts1, (f, p) => {
    counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
    if (f.type === FMT_TYPE && cstr(data, p + 5, 4) === 'FMTU') fmtuType = data[p + 3];
    if (f.type === fmtuType) {
      const iType = f.fields.indexOf('FmtType');
      const iUnits = f.fields.indexOf('UnitIds');
      if (iType >= 0 && iUnits >= 0) {
        const t = readNum(dv, p + f.offsets[iType], f.format[iType]);
        const units = cstr(data, p + f.offsets[iUnits], SIZES[f.format[iUnits]]);
        const idx = units.indexOf('#');
        if (idx >= 0) instanceField.set(t, idx);
      }
    }
  });

  // Allocate per type (keyed by name; later FMT with same name replaces earlier)
  const fmts = new Map<number, Fmt>([[FMT_TYPE, FMT_SELF]]);
  const out = new Map<string, DfMessages>();
  const ensure = (f: Fmt): DfMessages => {
    let m = out.get(f.key);
    if (m) return m;
    const cap = counts.get(f.key) ?? 0;
    m = { name: f.name, fields: f.fields, count: 0, timeUs: new Float64Array(cap), num: {}, str: {} };
    f.format.split('').forEach((c, i) => {
      if (STRING_TYPES.has(c)) m!.str[f.fields[i]] = new Array(cap);
      else if (c !== 'a') m!.num[f.fields[i]] = new Float64Array(cap);
    });
    const iField = instanceField.get(f.type);
    if (iField !== undefined && iField < f.fields.length) m.instance = new Uint8Array(cap);
    out.set(f.key, m);
    return m;
  };

  let lastTime = 0;
  const stats = walk(data, fmts, (f, p) => {
    if (only && !only.has(f.name)) {
      // Still track time so later untimed messages inherit the right timestamp
      const iT = f.fields.indexOf('TimeUS');
      if (iT >= 0) {
        const v = readNum(dv, p + f.offsets[iT], f.format[iT]);
        if (v > 0) lastTime = v;
      }
      return;
    }
    const m = ensure(f);
    const k = m.count;
    if (k >= m.timeUs.length) return;
    const legacy = LEGACY_SCALE[f.name];
    let t = NaN;
    let tMs = NaN;
    let tGps = NaN;
    for (let i = 0; i < f.format.length; i++) {
      const c = f.format[i];
      const name = f.fields[i];
      const o = p + f.offsets[i];
      if (STRING_TYPES.has(c)) {
        m.str[name][k] = cstr(data, o, SIZES[c]);
        continue;
      }
      if (c === 'a') continue;
      let v = readNum(dv, o, c);
      if (legacy && legacy[name] !== undefined) v *= legacy[name];
      m.num[name][k] = v;
      if (name === 'TimeUS') t = v;
      else if (name === 'TimeMS') tMs = v;
      else if (name === 'T' && f.name.startsWith('GPS')) tGps = v;
    }
    if (m.instance) m.instance[k] = m.num[f.fields[instanceField.get(f.type)!]][k];
    let time = !Number.isNaN(t) ? t : !Number.isNaN(tGps) ? tGps * 1000 : !Number.isNaN(tMs) ? tMs * 1000 : NaN;
    if (Number.isNaN(time)) time = lastTime;
    else if (time > 0) lastTime = time;
    m.timeUs[k] = time;
    m.count++;
  });

  const messages: Record<string, DfMessages> = {};
  for (const m of out.values()) {
    if (m.count < m.timeUs.length) {
      m.timeUs = m.timeUs.slice(0, m.count);
      for (const key of Object.keys(m.num)) m.num[key] = m.num[key].slice(0, m.count);
      for (const key of Object.keys(m.str)) m.str[key] = m.str[key].slice(0, m.count);
      if (m.instance) m.instance = m.instance.slice(0, m.count);
    }
    // Several layouts with the same name (redefinitions): keep the one with most rows
    if (!messages[m.name] || messages[m.name].count < m.count) messages[m.name] = m;
  }
  return { messages, stats: { totalBytes: data.length, ...stats } };
}
