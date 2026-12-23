/** The time range all charts show. Shared, so zooming one chart zooms every chart, also ones opened later. */
import { useSyncExternalStore } from 'react';

export interface Range {
  min: number;
  max: number;
}

/** null = the whole flight */
let current: Range | null = null;
let duration = 0;
const listeners = new Set<() => void>();

export const same = (a: Range, b: Range) => Math.abs(a.min - b.min) < 1e-3 && Math.abs(a.max - b.max) < 1e-3;

export const chartView = {
  get: (): Range => current ?? { min: 0, max: duration },
  zoomed: () => current != null,
  reset(newDuration = duration) {
    duration = newDuration;
    if (current == null) return;
    current = null;
    listeners.forEach((l) => l());
  },
  set(r: Range) {
    const next = clampRange(r, duration);
    if (same(next, chartView.get())) return;
    current = next.max - next.min >= duration - 1e-3 ? null : next;
    listeners.forEach((l) => l());
  },
  /** Pan so t is visible, keeping the zoom level */
  reveal(t: number) {
    if (!current) return;
    const next = revealRange(current, t);
    if (next !== current) chartView.set(next);
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

/** Keep the range inside the flight without changing its width */
export function clampRange(r: Range, dur: number): Range {
  const w = Math.min(Math.max(r.max - r.min, 0.02), dur);
  const min = Math.min(Math.max(r.min, 0), dur - w);
  return { min, max: min + w };
}

/** The same range if t is inside it, else moved so t sits a tenth in from the left */
export function revealRange(r: Range, t: number): Range {
  if (t >= r.min && t <= r.max) return r;
  const w = r.max - r.min;
  return { min: t - w * 0.1, max: t + w * 0.9 };
}

export const useZoomed = () => useSyncExternalStore(chartView.subscribe, chartView.zoomed);
