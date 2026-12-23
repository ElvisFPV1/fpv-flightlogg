/**
 * Blackbox log decoder for Betaflight and INAV.
 *
 * Ported and restructured from Betaflight / INAV Blackbox Explorer (GPL-3.0),
 * flightlog_parser.js. Frame format: https://betaflight.com/docs/development/Blackbox-Internals
 */
import { ByteStream, EOF, signExtend14 } from './stream';
import { GrowableFrames } from './frames';

// Encodings
const ENC_SIGNED_VB = 0;
const ENC_UNSIGNED_VB = 1;
const ENC_NEG_14BIT = 3;
const ENC_TAG8_8SVB = 6;
const ENC_TAG2_3S32 = 7;
const ENC_TAG8_4S16 = 8;
const ENC_NULL = 9;
const ENC_TAG2_3SVARIABLE = 10;

// Predictors
const PRED_0 = 0;
const PRED_PREVIOUS = 1;
const PRED_STRAIGHT_LINE = 2;
const PRED_AVERAGE_2 = 3;
const PRED_MINTHROTTLE = 4;
const PRED_MOTOR_0 = 5;
const PRED_INC = 6;
const PRED_HOME_COORD = 7;
const PRED_1500 = 8;
const PRED_VBATREF = 9;
const PRED_LAST_MAIN_FRAME_TIME = 10;
const PRED_MINMOTOR = 11;
const PRED_HOME_COORD_1 = 256; // internal: second half of a lat/lon pair

const MAX_FRAME_LENGTH = 256;
const MAX_TIME_JUMP = 10 * 1_000_000;
const MAX_ITERATION_JUMP = 500 * 10;

export const LOG_START_MARKER = 'H Product:Blackbox flight data recorder by Nicholas Sherlock';

export const EVENT = {
  SYNC_BEEP: 0,
  AUTOTUNE_CYCLE_START: 10,
  AUTOTUNE_CYCLE_RESULT: 11,
  AUTOTUNE_TARGETS: 12,
  INFLIGHT_ADJUSTMENT: 13,
  LOGGING_RESUME: 14,
  DISARM: 15,
  GTUNE_CYCLE_RESULT: 20,
  FLIGHT_MODE: 30,
  TWITCH_TEST: 40, // INAV: IMU failure
  LOG_END: 255,
} as const;

export type FirmwareType = 'betaflight' | 'inav' | 'emuflight' | 'rotorflight' | 'cleanflight' | 'ardupilot' | 'unknown';

export interface FrameDef {
  names: string[];
  signed: number[];
  predictor: number[];
  encoding: number[];
  count: number;
  index: Record<string, number>;
}

export interface LogEvent {
  /** Microseconds, same clock as main frame time */
  time: number;
  type: number;
  data: Record<string, number | string>;
}

export interface ParsedLog {
  headers: Record<string, string>;
  firmwareType: FirmwareType;
  firmwareVersion: string; // e.g. "4.2.9"
  firmwareRevision: string;
  craftName: string;
  logStartDatetime: string | null;
  dataVersion: number;
  frameDefs: Partial<Record<'I' | 'P' | 'G' | 'H' | 'S', FrameDef>>;
  /** Main frames (I+P). Column "time" in µs is kept as float64. */
  main: GrowableFrames;
  /** GPS frames, only stored while a valid GPS home is known */
  gps: GrowableFrames | null;
  /** GPS home positions as they were logged (raw 1e-7 degrees) */
  homes: { time: number; lat: number; lon: number; /** same unit as GPS_altitude, only logged by Betaflight 2025.12+ */ alt?: number }[];
  slow: GrowableFrames | null;
  events: LogEvent[];
  stats: {
    corruptFrames: number;
    validMainFrames: number;
    desyncFrames: number;
    totalBytes: number;
    truncated: boolean;
    /** Main-clock time (µs) of the last good frame when each corrupt frame was found */
    corruptAt: number[];
  };
}

export interface LogIndexEntry {
  index: number;
  start: number;
  end: number;
  bytes: number;
  firmwareRevision: string;
  firmwareType: FirmwareType;
  firmwareVersion: string;
  craftName: string;
  logStartDatetime: string | null;
  hasGpsFields: boolean;
  /** ArduPilot only: flight window on the log clock (µs) and vehicle type */
  tStartUs?: number;
  tEndUs?: number;
  vehicle?: 'copter' | 'plane' | 'rover' | 'heli' | 'sub' | 'unknown';
}

/** Find all logs in a file (a .bbl can contain several). */
export function indexLogs(data: Uint8Array): LogIndexEntry[] {
  const marker = new TextEncoder().encode(LOG_START_MARKER);
  const starts: number[] = [];
  outer: for (let i = 0; i <= data.length - marker.length; i++) {
    if (data[i] !== marker[0]) continue;
    for (let j = 1; j < marker.length; j++) {
      if (data[i + j] !== marker[j]) continue outer;
    }
    starts.push(i);
    i += marker.length - 1;
  }
  const entries: LogIndexEntry[] = [];
  starts.forEach((start, n) => {
    const end = n + 1 < starts.length ? starts[n + 1] : data.length;
    const headers = readHeaderLines(data, start, end).headers;
    const fw = parseFirmware(headers);
    entries.push({
      index: n,
      start,
      end,
      bytes: end - start,
      firmwareRevision: headers['Firmware revision'] ?? '',
      firmwareType: fw.type,
      firmwareVersion: fw.version,
      craftName: (headers['Craft name'] ?? '').trim(),
      logStartDatetime: cleanDatetime(headers['Log start datetime']),
      hasGpsFields: 'Field G name' in headers,
    });
  });
  return entries;
}

function cleanDatetime(s: string | undefined): string | null {
  if (!s || s.startsWith('0000-')) return null;
  return s;
}

function readHeaderLines(data: Uint8Array, start: number, end: number) {
  const headers: Record<string, string> = {};
  let pos = start;
  const decoder = new TextDecoder('latin1');
  while (pos < end && data[pos] === 0x48 /* H */ && data[pos + 1] === 0x20) {
    let lineEnd = pos;
    while (lineEnd < end && data[lineEnd] !== 0x0a && lineEnd - pos < 2048) lineEnd++;
    if (data[lineEnd] !== 0x0a) break;
    const line = decoder.decode(data.subarray(pos + 2, lineEnd));
    const colon = line.indexOf(':');
    if (colon > 0) {
      const name = line.substring(0, colon);
      // Keep the first occurrence; some headers repeat
      if (!(name in headers)) headers[name] = line.substring(colon + 1);
    }
    pos = lineEnd + 1;
  }
  return { headers, dataStart: pos };
}

export function parseFirmware(headers: Record<string, string>): { type: FirmwareType; version: string } {
  const rev = headers['Firmware revision'] ?? '';
  const m = /(Betaflight|INAV|EmuFlight|Rotorflight|Cleanflight|Butterflight|Raceflight)\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(rev);
  if (m) {
    const name = m[1].toLowerCase();
    const type: FirmwareType =
      name === 'inav'
        ? 'inav'
        : name === 'emuflight'
          ? 'emuflight'
          : name === 'rotorflight'
            ? 'rotorflight'
            : name === 'cleanflight'
              ? 'cleanflight'
              : 'betaflight';
    return { type, version: `${+m[2]}.${+m[3]}.${m[4] ? +m[4] : 0}` };
  }
  return { type: 'unknown', version: '0.0.0' };
}

export function versionAtLeast(version: string, min: string): boolean {
  const a = version.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

function csvInts(s: string | undefined): number[] {
  if (!s) return [];
  return s.split(',').map((x) => parseInt(x, 10));
}

function buildFrameDefs(headers: Record<string, string>) {
  const defs: ParsedLog['frameDefs'] = {};
  for (const t of ['I', 'P', 'G', 'H', 'S'] as const) {
    const namesStr = headers[`Field ${t} name`];
    if (t !== 'P' && !namesStr) continue;
    if (t === 'P' && !headers['Field P predictor']) continue;
    const names = namesStr ? namesStr.split(',') : [];
    const index: Record<string, number> = {};
    names.forEach((n, i) => (index[n] = i));
    defs[t] = {
      names,
      signed: csvInts(headers[`Field ${t} signed`]),
      predictor: csvInts(headers[`Field ${t} predictor`]),
      encoding: csvInts(headers[`Field ${t} encoding`]),
      count: names.length,
      index,
    };
  }
  return defs;
}

export class LogParseError extends Error {}

/** Parse one log (byte range from indexLogs) completely. */
export function parseLog(data: Uint8Array, entry: { start: number; end: number }): ParsedLog {
  const { headers, dataStart } = readHeaderLines(data, entry.start, entry.end);
  const fw = parseFirmware(headers);
  const defs = buildFrameDefs(headers);
  const I = defs.I;
  const P = defs.P;
  if (!I || I.count === 0 || I.encoding.length !== I.count || I.predictor.length !== I.count) {
    throw new LogParseError('Loggen mangler definisjon av I-frames. Headeren kan være ødelagt.');
  }
  if (!P) throw new LogParseError('Loggen mangler definisjon av P-frames. Headeren kan være ødelagt.');
  P.names = I.names;
  P.count = I.count;
  P.index = I.index;
  P.signed = I.signed;
  if (P.encoding.length !== P.count || P.predictor.length !== P.count) {
    throw new LogParseError('P-frame-definisjonen passer ikke med I-frames. Headeren kan være ødelagt.');
  }

  const G = defs.G;
  const H = defs.H;
  const S = defs.S;
  if (G && H) {
    for (let i = 1; i < G.count; i++) {
      if (G.predictor[i - 1] === PRED_HOME_COORD && G.predictor[i] === PRED_HOME_COORD) {
        G.predictor[i] = PRED_HOME_COORD_1;
      }
    }
  }

  const dataVersion = parseInt(headers['Data version'] ?? '1', 10);
  const frameIntervalI = Math.max(1, parseInt(headers['I interval'] ?? '32', 10));
  let pNum = 1;
  let pDenom = 1;
  const pInt = headers['P interval'];
  if (pInt) {
    const slash = pInt.indexOf('/');
    if (slash === -1) pDenom = parseInt(pInt, 10);
    else {
      pNum = parseInt(pInt.substring(0, slash), 10);
      pDenom = parseInt(pInt.substring(slash + 1), 10);
    }
  }
  const minthrottle = parseInt(headers['minthrottle'] ?? '1150', 10);
  const motorOutput = csvInts(headers['motorOutput']);
  const minMotor = motorOutput.length ? motorOutput[0] : minthrottle;
  const vbatref = parseInt(headers['vbatref'] ?? '4095', 10);

  const IDX_ITER = 0;
  const IDX_TIME = 1;
  const motor0Index = I.index['motor[0]'];

  const stream = new ByteStream(data, dataStart, entry.end);
  const main = new GrowableFrames(I.names, IDX_TIME);
  const gps = G && H ? new GrowableFrames(G.names, G.index['time'] ?? -1) : null;
  const slow = S ? new GrowableFrames(S.names, -1) : null;
  const homes: ParsedLog['homes'] = [];
  const events: LogEvent[] = [];
  const stats = { corruptFrames: 0, validMainFrames: 0, desyncFrames: 0, totalBytes: entry.end - dataStart, truncated: false, corruptAt: [] as number[] };

  // State
  const ring = [new Array<number>(I.count).fill(0), new Array<number>(I.count).fill(0), new Array<number>(I.count).fill(0)];
  let cur = 0; // index into ring for current
  let prev: number[] | null = null;
  let prev2: number[] | null = null;
  let mainStreamIsValid = false;
  let lastMainIteration = -1;
  let lastMainTime = -1;
  let lastSkipped = 0;
  const gpsHomeHistory: [number[], number[]] = [new Array(H?.count ?? 0).fill(0), new Array(H?.count ?? 0).fill(0)];
  let gpsHomeIsValid = false;
  const lastGPS = new Array<number>(G?.count ?? 0).fill(0);
  const lastSlow = new Array<number>(S?.count ?? 0).fill(0);
  let lastEvent: LogEvent | null = null;
  const values = new Array<number>(8).fill(0);
  let logEnded = false;

  const invalidateMainStream = () => {
    mainStreamIsValid = false;
    prev = null;
    prev2 = null;
  };

  const streamTrusted = () => mainStreamIsValid || lastMainIteration === -1;

  const shouldHaveFrame = (frameIndex: number) =>
    (((frameIndex % frameIntervalI) + pNum - 1) % pDenom) < pNum;

  const countSkippedFrames = () => {
    if (lastMainIteration === -1) return 0;
    let count = 0;
    for (let f = lastMainIteration + 1; !shouldHaveFrame(f) && count < 10000; f++) count++;
    return count;
  };

  const lastMainTimeForPrediction = () => (prev ? prev[IDX_TIME] : 0);

  const applyPrediction = (
    def: FrameDef,
    fieldIndex: number,
    predictor: number,
    value: number,
    current: number[],
    previous: number[] | null,
    previous2: number[] | null,
  ): number => {
    switch (predictor) {
      case PRED_0:
        break;
      case PRED_MINTHROTTLE:
        value = value + minthrottle;
        break;
      case PRED_MINMOTOR:
        value = value + minMotor;
        break;
      case PRED_1500:
        value += 1500;
        break;
      case PRED_MOTOR_0:
        if (motor0Index === undefined) throw new LogParseError('Prediksjon fra motor[0] uten motor[0]-felt');
        value += current[motor0Index];
        break;
      case PRED_VBATREF:
        value += vbatref;
        break;
      case PRED_PREVIOUS:
        if (previous) value += previous[fieldIndex];
        break;
      case PRED_STRAIGHT_LINE:
        if (previous && previous2) value += 2 * previous[fieldIndex] - previous2[fieldIndex];
        break;
      case PRED_AVERAGE_2:
        if (previous && previous2) value += Math.trunc((previous[fieldIndex] + previous2[fieldIndex]) / 2);
        break;
      case PRED_HOME_COORD:
        value += gpsHomeHistory[1][H!.index['GPS_home[0]']];
        break;
      case PRED_HOME_COORD_1:
        value += gpsHomeHistory[1][H!.index['GPS_home[1]']];
        break;
      case PRED_LAST_MAIN_FRAME_TIME:
        value += lastMainTimeForPrediction();
        break;
      default:
        throw new LogParseError(`Ukjent prediktor ${predictor}`);
    }
    // Mimic C int32/uint32 arithmetic of the firmware
    return def.signed[fieldIndex] ? value | 0 : value >>> 0;
  };

  const parseFrame = (
    def: FrameDef,
    current: number[],
    previous: number[] | null,
    previous2: number[] | null,
    skipped: number,
    raw: boolean,
  ) => {
    const { predictor, encoding } = def;
    let i = 0;
    while (i < def.count) {
      if (predictor[i] === PRED_INC) {
        current[i] = skipped + 1 + (previous ? previous[i] : 0);
        i++;
        continue;
      }
      let value: number;
      const pred = (k: number) => (raw ? PRED_0 : predictor[k]);
      switch (encoding[i]) {
        case ENC_SIGNED_VB:
          value = stream.readSignedVB();
          break;
        case ENC_UNSIGNED_VB:
          value = stream.readUnsignedVB();
          break;
        case ENC_NEG_14BIT:
          value = -signExtend14(stream.readUnsignedVB());
          break;
        case ENC_TAG8_4S16:
          if (dataVersion < 2) stream.readTag8_4S16v1(values);
          else stream.readTag8_4S16v2(values);
          for (let j = 0; j < 4 && i < def.count; j++, i++) {
            current[i] = applyPrediction(def, i, pred(i), values[j], current, previous, previous2);
          }
          continue;
        case ENC_TAG2_3S32:
          stream.readTag2_3S32(values);
          for (let j = 0; j < 3 && i < def.count; j++, i++) {
            current[i] = applyPrediction(def, i, pred(i), values[j], current, previous, previous2);
          }
          continue;
        case ENC_TAG2_3SVARIABLE:
          stream.readTag2_3SVariable(values);
          for (let j = 0; j < 3 && i < def.count; j++, i++) {
            current[i] = applyPrediction(def, i, pred(i), values[j], current, previous, previous2);
          }
          continue;
        case ENC_TAG8_8SVB: {
          let j = i + 1;
          for (; j < i + 8 && j < def.count; j++) {
            if (encoding[j] !== ENC_TAG8_8SVB) break;
          }
          const group = j - i;
          stream.readTag8_8SVB(values, group);
          for (let k = 0; k < group; k++, i++) {
            current[i] = applyPrediction(def, i, pred(i), values[k], current, previous, previous2);
          }
          continue;
        }
        case ENC_NULL:
          value = 0;
          break;
        default:
          throw new LogParseError(`Ukjent feltenkoding ${encoding[i]} for felt ${def.names[i]}`);
      }
      current[i] = applyPrediction(def, i, pred(i), value, current, previous, previous2);
      i++;
    }
  };

  const advanceRing = () => {
    cur = (cur + 1) % 3;
  };

  type FrameHandler = { parse: () => void; complete: (start: number, end: number) => boolean };

  const handlers: Record<string, FrameHandler> = {
    I: {
      parse: () => {
        parseFrame(I, ring[cur], prev, null, 0, false);
      },
      complete: () => {
        const frame = ring[cur];
        let accept = true;
        if (lastMainIteration !== -1) {
          accept =
            frame[IDX_ITER] >= lastMainIteration &&
            frame[IDX_ITER] < lastMainIteration + MAX_ITERATION_JUMP &&
            frame[IDX_TIME] >= lastMainTime &&
            frame[IDX_TIME] < lastMainTime + MAX_TIME_JUMP;
        }
        if (accept) {
          lastMainIteration = frame[IDX_ITER];
          lastMainTime = frame[IDX_TIME];
          mainStreamIsValid = true;
          main.push(frame);
          stats.validMainFrames++;
        } else {
          invalidateMainStream();
        }
        // Both previous states become the I-frame
        prev = frame;
        prev2 = frame;
        advanceRing();
        return mainStreamIsValid;
      },
    },
    P: {
      parse: () => {
        lastSkipped = countSkippedFrames();
        parseFrame(P, ring[cur], prev, prev2, lastSkipped, false);
      },
      complete: () => {
        const frame = ring[cur];
        if (
          mainStreamIsValid &&
          (frame[IDX_TIME] > lastMainTime + MAX_TIME_JUMP || frame[IDX_ITER] > lastMainIteration + MAX_ITERATION_JUMP)
        ) {
          mainStreamIsValid = false;
        }
        if (mainStreamIsValid) {
          lastMainIteration = frame[IDX_ITER];
          lastMainTime = frame[IDX_TIME];
          main.push(frame);
          stats.validMainFrames++;
          prev2 = prev;
          prev = frame;
          advanceRing();
        }
        return mainStreamIsValid;
      },
    },
    G: {
      parse: () => {
        if (G) parseFrame(G, lastGPS, null, null, 0, false);
      },
      complete: () => {
        // Ignore GPS frames while the main stream is desynced (often garbage after a corrupt section)
        const ok = gpsHomeIsValid && streamTrusted();
        if (ok && gps) gps.push(lastGPS);
        return ok;
      },
    },
    H: {
      parse: () => {
        if (H) parseFrame(H, gpsHomeHistory[0], null, null, 0, false);
      },
      complete: () => {
        if (!H || !streamTrusted()) return false;
        for (let i = 0; i < H.count; i++) gpsHomeHistory[1][i] = gpsHomeHistory[0][i];
        gpsHomeIsValid = true;
        homes.push({
          time: lastMainTime,
          lat: gpsHomeHistory[1][H.index['GPS_home[0]']],
          lon: gpsHomeHistory[1][H.index['GPS_home[1]']],
          alt: 'GPS_home[2]' in H.index ? gpsHomeHistory[1][H.index['GPS_home[2]']] : undefined,
        });
        return true;
      },
    },
    S: {
      parse: () => {
        if (S) parseFrame(S, lastSlow, null, null, 0, false);
      },
      complete: () => {
        if (!streamTrusted()) return false;
        if (slow) slow.push(lastSlow, lastMainTime);
        return true;
      },
    },
    E: {
      parse: () => parseEvent(),
      complete: () => {
        if (!lastEvent) return false;
        if (lastEvent.type !== EVENT.LOG_END && !streamTrusted()) return false;
        if (lastEvent.type === EVENT.LOGGING_RESUME) {
          lastMainIteration = lastEvent.data.logIteration as number;
          lastMainTime = lastEvent.data.currentTime as number;
        }
        events.push(lastEvent);
        return true;
      },
    },
  };

  const parseEvent = () => {
    const type = stream.readU8();
    const ev: LogEvent = { time: lastMainTime, type, data: {} };
    lastEvent = ev;
    switch (type) {
      case EVENT.SYNC_BEEP:
        ev.data.time = stream.readUnsignedVB();
        ev.time = ev.data.time as number;
        break;
      case EVENT.FLIGHT_MODE:
        ev.data.newFlags = stream.readUnsignedVB();
        ev.data.lastFlags = stream.readUnsignedVB();
        break;
      case EVENT.DISARM:
        ev.data.reason = stream.readUnsignedVB();
        break;
      case EVENT.AUTOTUNE_CYCLE_START:
        stream.readU8();
        stream.readU8();
        stream.readU8();
        stream.readU8();
        stream.readU8();
        break;
      case EVENT.AUTOTUNE_CYCLE_RESULT:
        stream.readU8();
        stream.readU8();
        stream.readU8();
        stream.readU8();
        break;
      case EVENT.AUTOTUNE_TARGETS:
        stream.readS16();
        stream.readS8();
        stream.readS8();
        stream.readS16();
        stream.readS16();
        break;
      case EVENT.GTUNE_CYCLE_RESULT:
        stream.readU8();
        stream.readSignedVB();
        stream.readS16();
        break;
      case EVENT.INFLIGHT_ADJUSTMENT: {
        const tmp = stream.readU8();
        ev.data.func = tmp & 127;
        ev.data.value = tmp < 128 ? stream.readSignedVB() : stream.readU32();
        break;
      }
      case EVENT.TWITCH_TEST:
        if (fw.type === 'inav') {
          ev.data.imuFailure = stream.readUnsignedVB();
        } else {
          stream.readU8();
          stream.readU32();
        }
        break;
      case EVENT.LOGGING_RESUME:
        ev.data.logIteration = stream.readUnsignedVB();
        ev.data.currentTime = stream.readUnsignedVB();
        break;
      case EVENT.LOG_END: {
        const msg = 'End of log\0';
        const s = stream.readString(msg.length);
        if (s === msg) {
          stream.end = stream.pos;
          logEnded = true;
        } else {
          lastEvent = null;
        }
        break;
      }
      default:
        lastEvent = null;
    }
  };

  const isKnownFrame = (c: number) => {
    const ch = String.fromCharCode(c);
    if (ch === 'E') return true;
    return (ch === 'I' || ch === 'P' || ch === 'G' || ch === 'H' || ch === 'S') && !!defs[ch as 'I'];
  };

  // Main loop (mirrors parseLogData in the reference implementation)
  let lastFrame: FrameHandler | null = null;
  let frameStart = 0;
  let prematureEof = false;
  while (true) {
    const command = stream.readByte();
    if (lastFrame) {
      const size = stream.pos - frameStart;
      const looksComplete = (command !== EOF && isKnownFrame(command)) || (!prematureEof && command === EOF);
      if (size <= MAX_FRAME_LENGTH && looksComplete) {
        const accepted = lastFrame.complete(frameStart, stream.pos);
        if (!accepted) stats.desyncFrames++;
      } else {
        mainStreamIsValid = false;
        stats.corruptFrames++;
        if (stats.corruptAt.length < 200000) stats.corruptAt.push(lastMainTime);
        stream.pos = frameStart + 1;
        stream.eof = false;
        lastFrame = null;
        prematureEof = false;
        continue;
      }
    }
    if (command === EOF) break;
    frameStart = stream.pos - 1;
    if (isKnownFrame(command)) {
      lastFrame = handlers[String.fromCharCode(command)];
      lastFrame.parse();
      if (stream.eof) prematureEof = true;
    } else {
      mainStreamIsValid = false;
      lastFrame = null;
    }
  }
  stats.truncated = !logEnded;

  return {
    headers,
    firmwareType: fw.type,
    firmwareVersion: fw.version,
    firmwareRevision: headers['Firmware revision'] ?? '',
    craftName: (headers['Craft name'] ?? '').trim(),
    logStartDatetime: cleanDatetime(headers['Log start datetime']),
    dataVersion,
    frameDefs: defs,
    main,
    gps,
    homes,
    slow,
    events,
    stats,
  };
}
