import { useCallback, useEffect, useRef, useState } from 'react';
import type { LogIndexEntry } from '../parser/parser';
import type { Flight } from '../model/flight';
import type { WorkerRequest, WorkerResponse } from '../worker/parse.worker';
import { playback } from '../state/playback';
import { fileId, recent } from '../state/recent';
import { getSettings } from '../state/settings';
import { isSupportedLogName, SUPPORTED_LOG_TEXT } from './fileTypes';

export interface LoaderState {
  fileName: string | null;
  entries: LogIndexEntry[];
  selected: number | null;
  flight: Flight | null;
  busy: string | null;
  error: string | null;
}

const EMPTY: LoaderState = { fileName: null, entries: [], selected: null, flight: null, busy: null, error: null };

/** Owns the parser worker; files are read locally and never uploaded. */
export function useLogLoader() {
  const workerRef = useRef<Worker | null>(null);
  /** Number of the newest request; answers to older ones are dropped */
  const seq = useRef(0);
  const fileRef = useRef<File | null>(null);
  const [state, setState] = useState<LoaderState>(EMPTY);

  const send = useCallback((m: WorkerRequest, transfer: Transferable[] = []) => workerRef.current?.postMessage(m, transfer), []);

  const select = useCallback(
    (index: number) => {
      playback.pause();
      setState((s) => ({ ...s, selected: index, busy: 'Dekoder flytur …', error: null }));
      send({ type: 'parse', index, id: ++seq.current });
    },
    [send],
  );

  const startWorker = useCallback(() => {
    const w = new Worker(new URL('../worker/parse.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = w;
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (msg.id !== seq.current) return;
      if (msg.type === 'index') {
        setState((s) => ({ ...s, fileName: msg.name, entries: msg.entries, busy: null, error: null }));
        // Saved only once it turned out to be a log
        if (fileRef.current && getSettings().keepRecent) recent.add(fileRef.current, msg.entries.length);
        // Pick automatically when there is only one flight
        if (msg.entries.length === 1) select(0);
      } else if (msg.type === 'flight') {
        if (fileRef.current && getSettings().keepRecent) recent.describe(fileId(fileRef.current), msg.flight);
        playback.reset(msg.flight.duration);
        setState((s) => ({ ...s, flight: msg.flight, busy: null, error: null }));
      } else {
        fail(msg.message);
      }
    };
    // A crashed worker (typically out of memory) can't answer any more: say so and start a new one
    w.onerror = (e) => {
      w.terminate();
      if (workerRef.current === w) startWorker();
      setState({ ...EMPTY, error: `Loggen kunne ikke leses: ${e.message || 'leseren stoppet, kanskje fordi fila er for stor'}` });
    };
  }, [select]);

  useEffect(() => {
    startWorker();
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [startWorker]);

  /** Go back to the last screen that works: the flight list if the file has several, else the start page */
  const fail = (error: string) =>
    setState((s) => (s.entries.length > 1 ? { ...s, flight: null, selected: null, busy: null, error } : { ...EMPTY, error }));

  const openFile = useCallback(
    async (file: File) => {
      if (!isSupportedLogName(file.name)) {
        setState((s) => ({ ...s, error: `«${file.name}» ser ikke ut som en flylogg (${SUPPORTED_LOG_TEXT}).` }));
        return;
      }
      const id = ++seq.current;
      fileRef.current = file;
      playback.pause();
      setState({ ...EMPTY, fileName: file.name, busy: `Leser ${file.name} …` });
      try {
        const buffer = await file.arrayBuffer();
        if (id === seq.current) send({ type: 'open', name: file.name, buffer, id }, [buffer]);
      } catch {
        if (id === seq.current) setState({ ...EMPTY, error: `Nettleseren fikk ikke lest «${file.name}». Ligger fila i skyen, last den ned først.` });
      }
    },
    [send],
  );

  const backToList = useCallback(() => {
    seq.current++;
    playback.pause();
    setState((s) => ({ ...s, flight: null, selected: null, busy: null }));
  }, []);

  /** Close the file and show the start page */
  const close = useCallback(() => {
    seq.current++;
    playback.pause();
    setState(EMPTY);
  }, []);

  return { ...state, openFile, select, backToList, close, clearError: () => setState((s) => ({ ...s, error: null })) };
}
