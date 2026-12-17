import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogIndexEntry } from '../parser/parser';
import type { Flight } from '../model/flight';
import type { WorkerRequest, WorkerResponse } from '../worker/parse.worker';
import { playback } from '../state/playback';
import { isSupportedLogName, SUPPORTED_LOG_TEXT } from './fileTypes';

export interface LoaderState {
  fileName: string | null;
  entries: LogIndexEntry[];
  selected: number | null;
  flight: Flight | null;
  busy: string | null;
  error: string | null;
}

/** Owns the parser worker; files are read locally and never uploaded. */
export function useLogLoader() {
  const workerRef = useRef<Worker | null>(null);
  const [state, setState] = useState<LoaderState>({ fileName: null, entries: [], selected: null, flight: null, busy: null, error: null });

  useEffect(() => {
    const w = new Worker(new URL('../worker/parse.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.type === 'index') {
        setState((s) => ({ ...s, fileName: msg.name, entries: msg.entries, busy: null, error: null }));
        // Pick automatically when there is only one flight
        const usable = msg.entries;
        if (usable.length === 1) select(0);
      } else if (msg.type === 'flight') {
        playback.reset(msg.flight.duration);
        setState((s) => ({ ...s, flight: msg.flight, busy: null, error: null }));
      } else if (msg.type === 'error') {
        setState((s) => ({ ...s, busy: null, error: msg.message }));
      }
    };
    w.onerror = (e) => setState((s) => ({ ...s, busy: null, error: `Feil i parseren: ${e.message}` }));
    return () => w.terminate();
  }, []);

  const send = (m: WorkerRequest, transfer: Transferable[] = []) => workerRef.current?.postMessage(m, transfer);

  const openFile = useCallback(async (file: File) => {
    if (!isSupportedLogName(file.name)) {
      setState((s) => ({ ...s, error: `«${file.name}» ser ikke ut som en flylogg (${SUPPORTED_LOG_TEXT}).` }));
      return;
    }
    playback.pause();
    setState({ fileName: file.name, entries: [], selected: null, flight: null, busy: `Leser ${file.name} …`, error: null });
    const buffer = await file.arrayBuffer();
    send({ type: 'open', name: file.name, buffer }, [buffer]);
  }, []);

  const select = useCallback((index: number) => {
    playback.pause();
    setState((s) => ({ ...s, selected: index, busy: 'Dekoder flytur …', error: null }));
    send({ type: 'parse', index });
  }, []);

  const backToList = useCallback(() => {
    playback.pause();
    setState((s) => ({ ...s, flight: null, selected: null }));
  }, []);

  return { ...state, openFile, select, backToList, clearError: () => setState((s) => ({ ...s, error: null })) };
}
