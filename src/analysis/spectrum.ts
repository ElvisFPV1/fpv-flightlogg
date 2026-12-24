/** Gyro noise: average spectrum per axis, and noise level by throttle and frequency. */
import type { Flight } from '../model/flight';
import { findSeries } from '../model/sample';
import { cleanWindows, Fft, hann, sampleRate } from './fft';

/** Below this rate motor noise is above what the log can show */
export const MIN_RATE = 200;
const MAX_WINDOWS = 1200;
/** A throttle level needs this many windows before its row says more than chance */
const MIN_PER_BIN = 3;
export const THROTTLE_BINS = 20;

export interface Peak {
  hz: number;
  db: number;
}

export interface AxisSpectrum {
  axis: number;
  /** dB re 1 (°/s)²/Hz per frequency bin */
  filtered: Float32Array;
  unfiltered: Float32Array | null;
  /** Strongest narrow peaks above 60 Hz in the unfiltered signal (or the filtered when that is all there is) */
  peaks: Peak[];
}

export interface NoiseAnalysis {
  rate: number;
  hz: Float32Array;
  axes: AxisSpectrum[];
  /** dB, [throttle bin][frequency bin], mean of the axes; NaN where nothing was flown */
  heat: Float32Array[] | null;
  heatSource: 'unfiltered' | 'filtered';
  /** Mean motor frequency per throttle bin when RPM is logged (Hz) */
  motorHz: (number | null)[] | null;
}

const toDb = (p: number) => 10 * Math.log10(Math.max(p, 1e-12));

export function analyseNoise(f: Flight): NoiseAnalysis | null {
  const rate = sampleRate(f.time);
  if (rate < MIN_RATE) return null;
  const gyro = [0, 1, 2].map((a) => findSeries(f, `gyro${a}`)?.values ?? null);
  if (!gyro.every(Boolean)) return null;
  const raw = [0, 1, 2].map((a) => findSeries(f, `gyroUnfilt${a}`)?.values ?? null);
  // About 3 Hz resolution or better
  const size = 2 ** Math.max(7, Math.round(Math.log2(rate / 2)));
  const starts = cleanWindows(f.time, rate, size, size >> 1, MAX_WINDOWS);
  if (starts.length < 4) return null;
  const fft = new Fft(size);
  const win = hann(size);
  const bins = size >> 1;
  const hz = Float32Array.from({ length: bins }, (_, i) => (i * rate) / size);
  const winPower = win.reduce((s, w) => s + w * w, 0);
  const norm = 2 / (rate * winPower);
  const throttle = findSeries(f, 'throttle')?.values ?? null;
  const heatSource = raw.every(Boolean) ? 'unfiltered' : 'filtered';
  const heatSum = throttle ? Array.from({ length: THROTTLE_BINS }, () => new Float64Array(bins)) : null;
  const heatN = new Uint32Array(THROTTLE_BINS);
  const throttleBin = starts.map((i0) => {
    if (!throttle) return 0;
    let s = 0;
    for (let i = i0; i < i0 + size; i++) s += throttle[i];
    return Math.min(THROTTLE_BINS - 1, Math.max(0, Math.floor((s / size / 100) * THROTTLE_BINS)));
  });
  for (const b of throttleBin) heatN[b]++;

  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const psd = (x: Float32Array, forHeat: boolean): Float32Array => {
    const sum = new Float64Array(bins);
    starts.forEach((i0, w) => {
      let mean = 0;
      for (let i = 0; i < size; i++) mean += x[i0 + i];
      mean /= size;
      for (let i = 0; i < size; i++) {
        re[i] = (x[i0 + i] - mean) * win[i];
        im[i] = 0;
      }
      fft.forward(re, im);
      const heat = forHeat && heatSum ? heatSum[throttleBin[w]] : null;
      for (let k = 0; k < bins; k++) {
        const p = (re[k] * re[k] + im[k] * im[k]) * norm;
        sum[k] += p;
        if (heat) heat[k] += p;
      }
    });
    return Float32Array.from(sum, (p) => toDb(p / starts.length));
  };

  const axes = gyro.map((g, axis): AxisSpectrum => {
    const u = raw[axis];
    const filtered = psd(g!, heatSource === 'filtered');
    const unfiltered = u ? psd(u, heatSource === 'unfiltered') : null;
    return { axis, filtered, unfiltered, peaks: findPeaks(hz, unfiltered ?? filtered) };
  });

  const rpm = f.series.filter((s) => s.group === 'rpm');
  const motorHz =
    throttle && rpm.length
      ? Array.from({ length: THROTTLE_BINS }, (_, b) => {
          let s = 0;
          let n = 0;
          for (let i = 0; i < throttle.length; i += 8) {
            if (Math.floor((throttle[i] / 100) * THROTTLE_BINS) !== b) continue;
            for (const m of rpm) s += m.values[i];
            n += rpm.length;
          }
          return n > 50 ? s / n / 60 : null;
        })
      : null;
  return {
    rate,
    hz,
    axes,
    heat: heatSum && heatN.filter((n) => n >= MIN_PER_BIN).length >= 3 ? heatSum.map((h, b) => Float32Array.from(h, (p) => (heatN[b] >= MIN_PER_BIN ? toDb(p / (heatN[b] * 3)) : NaN))) : null,
    heatSource,
    motorHz,
  };
}

/** Local maxima above 60 Hz that stand at least 6 dB over their surroundings (±40 Hz median), strongest first */
export function findPeaks(hz: Float32Array, db: Float32Array, max = 3): Peak[] {
  const df = hz[1] - hz[0];
  const r = Math.max(3, Math.round(40 / df));
  const found: Peak[] = [];
  for (let k = Math.ceil(60 / df); k < db.length - 2; k++) {
    if (db[k] < db[k - 1] || db[k] <= db[k + 1]) continue;
    const around = Array.from(db.subarray(Math.max(1, k - r), Math.min(db.length, k + r + 1))).sort((a, b) => a - b);
    if (db[k] - around[around.length >> 1] >= 6) found.push({ hz: hz[k], db: db[k] });
  }
  found.sort((a, b) => b.db - a.db);
  const out: Peak[] = [];
  for (const p of found) if (out.length < max && out.every((q) => Math.abs(q.hz - p.hz) > 15)) out.push(p);
  return out;
}
