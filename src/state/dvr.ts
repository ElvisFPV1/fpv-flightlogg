/** The DVR or action cam video shown next to the map, and where it starts on the flight's clock. */
import { useSyncExternalStore } from 'react';

export interface Dvr {
  url: string;
  name: string;
  /** Flight time (s) at the first video frame (negative when it started before arming); null until synced */
  start: number | null;
}

const KEY = 'fpv-flightlogg-dvr';
let current: Dvr | null = null;
let flightId = '';
const listeners = new Set<() => void>();
const set = (d: Dvr | null) => {
  current = d;
  listeners.forEach((l) => l());
};

/** Synced positions from earlier, by flight and video name */
function remembered(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    return {};
  }
}
const keyOf = (name: string) => `${flightId}|${name}`;

export const isVideoFile = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|ts|avi)$/i.test(f.name);

export const dvr = {
  get: () => current,
  open(file: File) {
    if (current) URL.revokeObjectURL(current.url);
    set({ url: URL.createObjectURL(file), name: file.name, start: remembered()[keyOf(file.name)] ?? null });
  },
  close() {
    if (!current) return;
    URL.revokeObjectURL(current.url);
    set(null);
  },
  /** Another flight: the same video starts somewhere else on its clock */
  setFlight(id: string) {
    if (id === flightId) return;
    flightId = id;
    if (current) set({ ...current, start: remembered()[keyOf(current.name)] ?? null });
  },
  setStart(start: number | null) {
    if (!current) return;
    set({ ...current, start });
    if (start == null) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...remembered(), [keyOf(current.name)]: start }));
    } catch {
      /* private mode: the sync just isn't remembered */
    }
  },
};

export const useDvr = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
