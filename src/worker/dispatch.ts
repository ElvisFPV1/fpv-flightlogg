/**
 * Pure open/parse logic behind the parse worker: picks the reader from file content
 * (ArduPilot DataFlash, MAVLink .tlog, raw MAVLink stream, Blackbox Explorer CSV, or Betaflight/INAV blackbox).
 */
import { indexLogs, parseLog, type LogIndexEntry } from '../parser/parser';
import { buildFlight, type Flight } from '../model/flight';
import { parseCsvLog } from '../parser/csv';
import { decodeDataflash, isDataflash, type DfLog } from '../parser/ardupilot/dataflash';
import { indexArdupilot } from '../parser/ardupilot/meta';
import { AP_MESSAGES, buildArdupilotFlight } from '../model/ardupilotFlight';
import { decodeTlog, isRawMavlink, isTlog } from '../parser/mavlink/tlog';

export type FileKind = 'blackbox' | 'csv' | 'ardupilot';

export const NO_LOG_MESSAGE =
  'Fant ingen logg i fila. Støttet: .bbl/.bfl/.txt fra Betaflight eller INAV (med "H Product:Blackbox flight data recorder"-header), CSV fra Blackbox Explorer, ArduPilot .bin (DataFlash) og MAVLink-telemetrilogg (.tlog, eller rå MAVLink som .rlog/.bin).';

export function createDispatcher() {
  let data: Uint8Array | null = null;
  let fileName = '';
  let entries: LogIndexEntry[] = [];
  let kind: FileKind = 'blackbox';
  let csvFlight: Flight | null = null;
  let df: DfLog | null = null;
  /** MAVLink log whose times are µs since 1970 */
  let tlog = false;

  return {
    open(name: string, bytes: Uint8Array): { entries: LogIndexEntry[]; kind: FileKind } {
      data = bytes;
      fileName = name;
      csvFlight = null;
      df = null;
      tlog = false;
      if (isDataflash(bytes)) {
        kind = 'ardupilot';
        df = decodeDataflash(bytes, { only: AP_MESSAGES });
        entries = indexArdupilot(df, bytes.length);
        data = null; // the decoded columns are all we need; free the file
      } else if (isTlog(bytes) || isRawMavlink(bytes)) {
        // .tlog has receive times; a raw stream (.rlog, or a ground station's .bin) uses the vehicle clock
        kind = 'ardupilot';
        const mav = decodeTlog(bytes, !isTlog(bytes));
        tlog = mav.wallClock;
        df = mav;
        entries = df.messages.ATT ? indexArdupilot(df, bytes.length) : [];
        for (const e of entries) e.logStartDatetime = tlog && e.tStartUs ? new Date(e.tStartUs / 1000).toISOString() : null;
        data = null;
      } else if (/\.csv$/i.test(name)) {
        kind = 'csv';
        csvFlight = parseCsvLog(new TextDecoder().decode(bytes), name);
        entries = csvFlight ? [csvEntry(csvFlight, bytes.length)] : [];
      } else {
        kind = 'blackbox';
        entries = indexLogs(bytes);
      }
      if (entries.length === 0) throw new Error(NO_LOG_MESSAGE);
      return { entries, kind };
    },
    parse(index: number): Flight {
      if (csvFlight) return csvFlight;
      const entry = entries[index];
      if (!entry && (df || data)) throw new Error('Ugyldig loggnummer');
      if (df) {
        const f = buildArdupilotFlight(df, entry, fileName);
        // MAVLink log times are wall-clock times (µs since 1970)
        if (tlog && !f.startDatetime) f.startDatetime = new Date(f.t0 / 1000).toISOString();
        return f;
      }
      if (!data) throw new Error('Ingen fil er åpnet');
      return buildFlight(parseLog(data, entry), entry, fileName);
    },
    /** CSV flights are cached and re-sent, so they must be copied, not transferred */
    isCached(f: Flight) {
      return f === csvFlight;
    },
  };
}

function csvEntry(f: Flight, bytes: number): LogIndexEntry {
  return {
    index: 0,
    start: 0,
    end: 0,
    bytes,
    firmwareRevision: f.firmwareRevision,
    firmwareType: f.firmwareType,
    firmwareVersion: f.firmwareVersion,
    craftName: f.craftName,
    logStartDatetime: f.startDatetime,
    hasGpsFields: !!f.gps,
  };
}
