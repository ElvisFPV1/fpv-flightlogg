/// <reference lib="webworker" />
/**
 * Parses logs off the main thread. The file stays inside the worker; only the
 * selected flight (typed arrays) is transferred back. Nothing leaves the browser.
 */
import { indexLogs, parseLog, LogParseError, type LogIndexEntry } from '../parser/parser';
import { buildFlight, type Flight } from '../model/flight';
import { parseCsvLog } from '../parser/csv';

export type WorkerRequest =
  | { type: 'open'; name: string; buffer: ArrayBuffer }
  | { type: 'parse'; index: number };

export type WorkerResponse =
  | { type: 'index'; name: string; entries: LogIndexEntry[]; csv: boolean }
  | { type: 'flight'; flight: Flight }
  | { type: 'error'; message: string };

let data: Uint8Array | null = null;
let fileName = '';
let entries: LogIndexEntry[] = [];
let csvFlight: Flight | null = null;

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'open') {
      data = new Uint8Array(msg.buffer);
      fileName = msg.name;
      csvFlight = null;
      if (/\.csv$/i.test(msg.name)) {
        csvFlight = parseCsvLog(new TextDecoder().decode(data), msg.name);
        entries = [csvFlight ? csvEntry(csvFlight) : null].filter(Boolean) as LogIndexEntry[];
        post({ type: 'index', name: msg.name, entries, csv: true });
        return;
      }
      entries = indexLogs(data);
      if (entries.length === 0) {
        post({
          type: 'error',
          message:
            'Fant ingen blackbox-logg i fila. Er det en .bbl/.bfl/.txt fra Betaflight eller INAV? (Mangler "H Product:Blackbox flight data recorder"-header.)',
        });
        return;
      }
      post({ type: 'index', name: msg.name, entries, csv: false });
    } else if (msg.type === 'parse') {
      if (csvFlight) {
        post({ type: 'flight', flight: csvFlight }, transferables(csvFlight));
        return;
      }
      if (!data) throw new Error('Ingen fil er åpnet');
      const entry = entries[msg.index];
      if (!entry) throw new Error('Ugyldig loggnummer');
      const parsed = parseLog(data, entry);
      const flight = buildFlight(parsed, entry, fileName);
      post({ type: 'flight', flight }, transferables(flight));
    }
  } catch (err) {
    const message =
      err instanceof LogParseError || err instanceof Error ? err.message : String(err);
    post({ type: 'error', message: `Kunne ikke lese loggen: ${message}` });
  }
};

function csvEntry(f: Flight): LogIndexEntry {
  return {
    index: 0,
    start: 0,
    end: 0,
    bytes: data?.length ?? 0,
    firmwareRevision: f.firmwareRevision,
    firmwareType: f.firmwareType,
    firmwareVersion: f.firmwareVersion,
    craftName: f.craftName,
    logStartDatetime: f.startDatetime,
    hasGpsFields: !!f.gps,
  };
}

/** Collect unique ArrayBuffers in a flight so they are moved, not copied. */
function transferables(f: Flight): Transferable[] {
  const set = new Set<ArrayBufferLike>();
  const visit = (v: unknown) => {
    if (ArrayBuffer.isView(v)) set.add(v.buffer);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x);
  };
  visit(f);
  // A transferred flight can't be sent twice (CSV re-select), so copy CSV flights instead
  if (f === csvFlight) return [];
  return [...set].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
}
