/** Data for one chart: at most MAX_POINTS per series, as a min/max envelope so short spikes stay visible. */
import type { AlignedData } from 'uplot';
import type { Flight, Series } from '../model/flight';
import { interpAt, lowerIndex } from '../model/math';

export const MAX_POINTS = 6000;

/**
 * Samples between t0 and t1 (s), plus one on each side so lines reach the edges. Ask again with a narrower
 * range when zooming: a long gyro trace only shows every sample once the range is short enough.
 */
export function chartData(f: Flight, list: Series[], t0 = 0, t1 = f.duration): AlignedData {
  const gps = f.gps;
  const allMain = list.every((s) => s.base === 'main');
  if (!allMain && gps && list.every((s) => s.base === 'gps')) {
    return [Array.from(gps.t), ...list.map((s) => Array.from(s.values))] as AlignedData;
  }
  if (!allMain) {
    // Mixed rates: common grid
    const n = Math.min(MAX_POINTS, Math.max(200, Math.round((t1 - t0) * 20)));
    const xs = Array.from({ length: n }, (_, i) => t0 + (i / (n - 1)) * (t1 - t0));
    return [xs, ...list.map((s) => xs.map((x) => interpAt(s.base === 'gps' && gps ? gps.t : f.time, s.values, x)))] as AlignedData;
  }
  const from = lowerIndex(f.time, t0);
  const to = Math.min(f.time.length, lowerIndex(f.time, t1) + 2);
  const n = to - from;
  if (n <= MAX_POINTS) {
    return [Array.from(f.time.subarray(from, to)), ...list.map((s) => Array.from(s.values.subarray(from, to)))] as AlignedData;
  }
  const buckets = Math.floor(MAX_POINTS / 2);
  const size = n / buckets;
  const xs: number[] = [];
  const ys: number[][] = list.map(() => []);
  for (let b = 0; b < buckets; b++) {
    const i0 = from + Math.floor(b * size);
    const i1 = Math.min(to, from + Math.floor((b + 1) * size));
    if (i1 <= i0) continue;
    xs.push(f.time[i0], f.time[Math.floor((i0 + i1) / 2)]);
    list.forEach((s, k) => {
      let lo = i0;
      let hi = i0;
      for (let i = i0; i < i1; i++) {
        if (s.values[i] < s.values[lo]) lo = i;
        if (s.values[i] > s.values[hi]) hi = i;
      }
      // Keep the order in time
      ys[k].push(s.values[Math.min(lo, hi)], s.values[Math.max(lo, hi)]);
    });
  }
  return [xs, ...ys] as AlignedData;
}
