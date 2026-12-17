/// <reference lib="webworker" />
/**
 * Parses logs off the main thread. The file stays inside the worker; only the
 * selected flight (typed arrays) is transferred back. Nothing leaves the browser.
 */
import { LogParseError, type LogIndexEntry } from '../parser/parser';
import type { Flight } from '../model/flight';
import { createDispatcher, NO_LOG_MESSAGE } from './dispatch';

export type WorkerRequest =
  | { type: 'open'; name: string; buffer: ArrayBuffer }
  | { type: 'parse'; index: number };

export type WorkerResponse =
  | { type: 'index'; name: string; entries: LogIndexEntry[]; csv: boolean }
  | { type: 'flight'; flight: Flight }
  | { type: 'error'; message: string };

const dispatcher = createDispatcher();

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'open') {
    try {
      const { entries, kind } = dispatcher.open(msg.name, new Uint8Array(msg.buffer));
      post({ type: 'index', name: msg.name, entries, csv: kind === 'csv' });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      post({ type: 'error', message: message === NO_LOG_MESSAGE ? message : `Kunne ikke lese loggen: ${message}` });
    }
    return;
  }
  try {
    const flight = dispatcher.parse(msg.index);
    post({ type: 'flight', flight }, transferables(flight));
  } catch (err) {
    const message = err instanceof LogParseError || err instanceof Error ? err.message : String(err);
    post({ type: 'error', message: `Kunne ikke lese loggen: ${message}` });
  }
};

/** Collect unique ArrayBuffers in a flight so they are moved, not copied. */
function transferables(f: Flight): Transferable[] {
  if (dispatcher.isCached(f)) return [];
  const set = new Set<ArrayBufferLike>();
  const visit = (v: unknown) => {
    if (ArrayBuffer.isView(v)) set.add(v.buffer);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) visit(x);
  };
  visit(f);
  return [...set].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
}
