/**
 * Import of CSV exported by Blackbox Explorer / blackbox_decode (main CSV, optionally with
 * merged GPS columns). Values with units in the column name are converted back to the raw
 * units the rest of the app expects.
 *
 * NOTE: this importer is based on the documented export format and has not been tested
 * against every exporter version. Native .bbl/.bfl/.txt is the preferred input.
 */
import { GrowableFrames } from './frames';
import { parseFirmware, type ParsedLog, type LogIndexEntry, type FrameDef } from './parser';
import { buildFlight, type Flight } from '../model/flight';

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function frameDef(names: string[]): FrameDef {
  const index: Record<string, number> = {};
  names.forEach((n, i) => (index[n] = i));
  return { names, signed: names.map(() => 1), predictor: names.map(() => 0), encoding: names.map(() => 0), count: names.length, index };
}

export function parseCsvLog(text: string, fileName: string): Flight {
  const lines = text.split(/\r?\n/);
  const headers: Record<string, string> = {};
  let headerRow = -1;
  for (let i = 0; i < Math.min(lines.length, 2000); i++) {
    const cells = splitCsvLine(lines[i]);
    if (cells.some((c) => /^loopIteration$/i.test(c) || /^time( \(us\))?$/i.test(c))) {
      headerRow = i;
      break;
    }
    if (cells.length === 2 && cells[0]) headers[cells[0]] = cells[1];
  }
  if (headerRow < 0) {
    throw new Error('Fant ikke kolonneraden (loopIteration/time) i CSV-fila. Er dette en CSV fra Blackbox Explorer?');
  }
  const fw = parseFirmware(headers);
  const isInav = fw.type === 'inav';
  const columns = splitCsvLine(lines[headerRow]).map((c) => {
    const m = /^(.+?)\s*\((.+)\)$/.exec(c);
    return m ? { name: m[1].trim(), unit: m[2].trim() } : { name: c, unit: '' };
  });
  const names = columns.map((c) => c.name);
  const timeIdx = names.indexOf('time');
  if (timeIdx < 0) throw new Error('CSV-fila mangler tidskolonne.');
  const gpsNames = ['GPS_numSat', 'GPS_coord[0]', 'GPS_coord[1]', 'GPS_altitude', 'GPS_speed', 'GPS_ground_course'];
  const gpsCols = gpsNames.map((n) => names.indexOf(n));
  const hasGps = gpsCols[1] >= 0 && gpsCols[2] >= 0;
  const mainNames = names.map((n, i) => (gpsCols.includes(i) ? null : n)).filter((n): n is string => n !== null);
  // Ensure loopIteration,time first (buildFlight relies on the time column)
  const orderedMain = ['loopIteration', 'time', ...mainNames.filter((n) => n !== 'loopIteration' && n !== 'time')];
  const mainSrc = orderedMain.map((n) => names.indexOf(n));
  const main = new GrowableFrames(orderedMain, 1);
  const gpsFrameNames = ['time', ...gpsNames];
  const gps = hasGps ? new GrowableFrames(gpsFrameNames, 0) : null;

  const conv = (i: number, raw: string): number => {
    if (raw === '') return NaN;
    let v = Number(raw);
    if (!Number.isFinite(v)) return NaN;
    const { name, unit } = columns[i];
    if (name.startsWith('GPS_coord')) return Math.round(raw.includes('.') ? v * 1e7 : v);
    if (name === 'GPS_altitude') return Math.round(unit === 'm' || raw.includes('.') ? (isInav ? v : v * 10) : v);
    if (name === 'GPS_speed') return Math.round(unit === 'm/s' ? v * 100 : unit === 'km/h' || unit === 'kph' ? (v / 3.6) * 100 : v);
    if (name === 'GPS_ground_course') return Math.round(unit === 'deg' || unit === '°' || raw.includes('.') ? v * 10 : v);
    if (unit === 'V') v *= 100;
    else if (unit === 'A') v *= 100;
    else if (unit === 'ms') v *= 1000;
    return Math.round(v);
  };

  const row = new Array<number>(orderedMain.length).fill(0);
  const grow = new Array<number>(gpsFrameNames.length).fill(0);
  let lastLat = NaN;
  let lastLon = NaN;
  for (let li = headerRow + 1; li < lines.length; li++) {
    if (!lines[li].trim()) continue;
    const cells = splitCsvLine(lines[li]);
    const t = Number(cells[timeIdx]);
    if (!Number.isFinite(t)) continue;
    for (let k = 0; k < mainSrc.length; k++) {
      const v = mainSrc[k] >= 0 ? conv(mainSrc[k], cells[mainSrc[k]] ?? '') : 0;
      row[k] = Number.isFinite(v) ? v : 0;
    }
    if (mainSrc[0] < 0) row[0] = li;
    main.push(row);
    if (gps) {
      const la = conv(gpsCols[1], cells[gpsCols[1]] ?? '');
      const lo = conv(gpsCols[2], cells[gpsCols[2]] ?? '');
      if (Number.isFinite(la) && Number.isFinite(lo) && (la !== lastLat || lo !== lastLon)) {
        grow[0] = t;
        for (let k = 0; k < gpsNames.length; k++) {
          const v = gpsCols[k] >= 0 ? conv(gpsCols[k], cells[gpsCols[k]] ?? '') : 0;
          grow[k + 1] = Number.isFinite(v) ? v : 0;
        }
        gps.push(grow);
        lastLat = la;
        lastLon = lo;
      }
    }
  }

  const parsed: ParsedLog = {
    headers,
    firmwareType: fw.type === 'unknown' ? 'betaflight' : fw.type,
    firmwareVersion: fw.type === 'unknown' ? '4.0.0' : fw.version,
    firmwareRevision: headers['Firmware revision'] ?? 'CSV-import',
    craftName: (headers['Craft name'] ?? '').trim(),
    logStartDatetime: headers['Log start datetime'] && !headers['Log start datetime'].startsWith('0000') ? headers['Log start datetime'] : null,
    dataVersion: 2,
    frameDefs: { I: frameDef(orderedMain), P: frameDef(orderedMain), ...(gps ? { G: frameDef(gpsFrameNames), H: frameDef(['GPS_home[0]', 'GPS_home[1]']) } : {}) },
    main,
    gps,
    homes: [],
    slow: null,
    events: [],
    stats: { corruptFrames: 0, validMainFrames: main.count, desyncFrames: 0, totalBytes: text.length, truncated: false, corruptAt: [] },
  };
  const entry: LogIndexEntry = {
    index: 0,
    start: 0,
    end: text.length,
    bytes: text.length,
    firmwareRevision: parsed.firmwareRevision,
    firmwareType: parsed.firmwareType,
    firmwareVersion: parsed.firmwareVersion,
    craftName: parsed.craftName,
    logStartDatetime: parsed.logStartDatetime,
    hasGpsFields: hasGps,
  };
  const flight = buildFlight(parsed, entry, fileName);
  flight.warnings.unshift('Importert fra CSV: enheter er tolket fra kolonnenavnene, og events (arm/disarm/failsafe) finnes ikke i CSV.');
  return flight;
}
