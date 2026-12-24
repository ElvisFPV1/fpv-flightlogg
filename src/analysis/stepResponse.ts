/**
 * How the craft answers a sudden stick movement, estimated from the whole flight: the response from setpoint to
 * gyro is found by Wiener deconvolution in 2 s windows (the method of PID-Analyzer and PIDtoolbox) and summed to a
 * step response. 1.0 = the gyro has reached the setpoint.
 */
import type { Flight } from '../model/flight';
import { findSeries } from '../model/sample';
import { cleanWindows, Fft, hann, sampleRate } from './fft';

const SHOW_S = 0.5;
const MAX_WINDOWS = 800;
/** Windows with smaller stick input than this carry no information (°/s) */
const MIN_INPUT = 20;
export const MIN_WINDOWS = 15;

export interface StepResponse {
  axis: number;
  /** ms */
  t: Float32Array;
  y: Float32Array;
  windows: number;
  /** Time to half of the setpoint, ms */
  delayMs: number;
  /** How far past the setpoint the peak goes, % */
  overshoot: number;
}

export function analyseSteps(f: Flight): StepResponse[] {
  const rate = sampleRate(f.time);
  if (rate < 100) return [];
  const out: StepResponse[] = [];
  const size = 2 ** Math.round(Math.log2(rate * 2));
  const starts = cleanWindows(f.time, rate, size, size >> 2, MAX_WINDOWS);
  const fft = new Fft(size);
  const win = hann(size);
  const show = Math.round(SHOW_S * rate);
  for (let axis = 0; axis < 3; axis++) {
    const sp = findSeries(f, `setpoint${axis}`)?.values;
    const gy = findSeries(f, `gyro${axis}`)?.values;
    if (!sp || !gy) continue;
    const sum = new Float64Array(show);
    let windows = 0;
    const sr = new Float64Array(size);
    const si = new Float64Array(size);
    const gr = new Float64Array(size);
    const gi = new Float64Array(size);
    const reg = 1e-4 * size * size;
    for (const i0 of starts) {
      let top = 0;
      for (let i = i0; i < i0 + size; i++) top = Math.max(top, Math.abs(sp[i]));
      if (top < MIN_INPUT) continue;
      for (let i = 0; i < size; i++) {
        sr[i] = sp[i0 + i] * win[i];
        gr[i] = gy[i0 + i] * win[i];
        si[i] = gi[i] = 0;
      }
      fft.forward(sr, si);
      fft.forward(gr, gi);
      for (let k = 0; k < size; k++) {
        const d = sr[k] * sr[k] + si[k] * si[k] + reg;
        const re = (gr[k] * sr[k] + gi[k] * si[k]) / d;
        const im = (gi[k] * sr[k] - gr[k] * si[k]) / d;
        gr[k] = re;
        gi[k] = im;
      }
      fft.inverse(gr, gi);
      let acc = 0;
      let steady = 0;
      const from = Math.round(0.2 * rate);
      const y = new Float64Array(show);
      for (let i = 0; i < show; i++) {
        acc += gr[i];
        y[i] = acc;
        if (i >= from) steady += acc;
      }
      steady /= show - from;
      // A response that doesn't settle near the setpoint means the window was dominated by something else (wind, propwash)
      if (steady < 0.5 || steady > 1.5) continue;
      for (let i = 0; i < show; i++) sum[i] += y[i] / steady;
      windows++;
    }
    if (windows < MIN_WINDOWS) continue;
    const y = Float32Array.from(sum, (v) => v / windows);
    const half = y.findIndex((v) => v >= 0.5);
    let peak = 0;
    for (const v of y) peak = Math.max(peak, v);
    out.push({
      axis,
      t: Float32Array.from({ length: show }, (_, i) => (i / rate) * 1000),
      y,
      windows,
      delayMs: half >= 0 ? (half / rate) * 1000 : NaN,
      overshoot: Math.max(0, (peak - 1) * 100),
    });
  }
  return out;
}
