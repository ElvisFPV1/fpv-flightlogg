/** Sample a flight at an arbitrary time (synchronising GPS rate with main log rate). */
import type { Flight, Series } from './flight';
import { modeAt } from './modes';
import { interpAt, lowerIndex, resample } from './math';
import type { AltitudeSource, ColorBy } from '../state/settings';

export interface FlightSample {
  t: number;
  lat: number | null;
  lon: number | null;
  altRel: number | null;
  altMsl: number | null;
  baroAlt: number | null;
  speed: number | null; // m/s
  course: number | null;
  distHome: number | null;
  sats: number | null;
  heading: number; // deg
  pitch: number;
  roll: number;
  vbat: number | null;
  current: number | null;
  mah: number | null;
  throttle: number | null;
  rssi: number | null;
  mode: string | null;
}

export function findSeries(f: Flight, key: string): Series | undefined {
  return f.series.find((s) => s.key === key);
}

/** Value of a main-time-base series at time t, or null if the flight doesn't have it */
export const mainAt = (f: Flight, key: string, t: number) => {
  const s = findSeries(f, key);
  return s ? interpAt(f.time, s.values, t) : null;
};

export function sampleFlight(f: Flight, t: number): FlightSample {
  const g = f.gps;
  const i = lowerIndex(f.time, t);
  const s: FlightSample = {
    t,
    lat: null,
    lon: null,
    altRel: null,
    altMsl: null,
    baroAlt: mainAt(f, 'baroAlt', t),
    speed: null,
    course: null,
    distHome: null,
    sats: null,
    heading: angleAt(f.time, f.attitude.yaw, t),
    pitch: f.attitude.pitch[i] ?? 0,
    roll: f.attitude.roll[i] ?? 0,
    vbat: mainAt(f, 'vbat', t),
    current: mainAt(f, 'current', t),
    mah: mainAt(f, 'mah', t),
    throttle: mainAt(f, 'throttle', t),
    rssi: mainAt(f, 'rssi', t),
    mode: modeAt(f.modes, t),
  };
  if (g && g.count > 0) {
    s.lat = interpAt(g.t, g.lat, t);
    s.lon = interpAt(g.t, g.lon, t);
    s.altRel = interpAt(g.t, g.altRel, t);
    s.altMsl = interpAt(g.t, g.altMsl, t);
    s.speed = interpAt(g.t, g.speed, t);
    s.course = angleAt(g.t, g.course, t);
    s.distHome = interpAt(g.t, g.distHome, t);
    s.sats = g.numSat[lowerIndex(g.t, t)];
  }
  return s;
}

function angleAt(t: ArrayLike<number>, a: ArrayLike<number>, x: number) {
  const n = t.length;
  if (n === 0) return 0;
  const i = lowerIndex(t, x);
  if (i >= n - 1 || x <= t[0]) return a[i];
  const f = (x - t[i]) / (t[i + 1] - t[i] || 1);
  let d = a[i + 1] - a[i];
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return (((a[i] + d * f) % 360) + 360) % 360;
}

/** Height (m) of each GPS point relative to the chosen reference, before terrain offset. */
export function routeHeights(f: Flight, source: AltitudeSource): Float32Array {
  const g = f.gps!;
  if (source === 'gpsMsl') return smoothSteps(g.t, g.altMsl);
  if (source === 'baro') {
    const baro = findSeries(f, 'baroAlt') ?? findSeries(f, 'navAlt');
    if (baro) return resample(f.time, baro.values, g.t);
  }
  return smoothSteps(g.t, g.altRel);
}

/**
 * INAV logs GPS altitude in whole metres, which draws the route as a staircase. When every step is a whole
 * metre, average over ±1 s for drawing. Finer altitudes are returned as they are, and so are the figures.
 */
export function smoothSteps(t: ArrayLike<number>, h: Float32Array): Float32Array {
  const n = h.length;
  for (let i = 1; i < n; i++) {
    const d = h[i] - h[i - 1];
    if (Math.abs(d - Math.round(d)) > 1e-3) return h;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let weight = 0;
    for (let dir = -1; dir <= 1; dir += 2) {
      for (let k = dir < 0 ? i : i + 1; k >= 0 && k < n; k += dir) {
        const w = 1 - Math.abs(t[k] - t[i]);
        if (w <= 0) break;
        sum += w * h[k];
        weight += w;
      }
    }
    out[i] = sum / weight;
  }
  return out;
}

export function hasBaro(f: Flight) {
  return !!(findSeries(f, 'baroAlt') ?? findSeries(f, 'navAlt'));
}

/** Value per GPS point used for colouring the route. */
export function routeColorValues(f: Flight, by: ColorBy): { values: Float32Array; unit: string; label: string } | null {
  const g = f.gps!;
  switch (by) {
    case 'speed': {
      const v = new Float32Array(g.count);
      for (let k = 0; k < g.count; k++) v[k] = g.speed[k] * 3.6;
      return { values: v, unit: 'km/t', label: 'Fart' };
    }
    case 'sats':
      return { values: g.numSat, unit: '', label: 'Satellitter' };
    case 'altitude':
      return { values: g.altRel, unit: 'm', label: 'Høyde over hjem' };
    case 'throttle':
    case 'vbat':
    case 'current':
    case 'rssi': {
      const s = findSeries(f, by);
      if (!s) return null;
      return { values: resample(f.time, s.values, g.t), unit: s.unit, label: s.label };
    }
    default:
      return null;
  }
}

/** Turbo-like colour ramp, 0..1 -> [r,g,b] 0..1 */
export function ramp(x: number): [number, number, number] {
  x = Math.max(0, Math.min(1, x));
  const stops: [number, number, number][] = [
    [0.19, 0.07, 0.23],
    [0.15, 0.47, 0.92],
    [0.11, 0.82, 0.62],
    [0.64, 0.99, 0.24],
    [0.98, 0.73, 0.22],
    [0.85, 0.22, 0.04],
    [0.48, 0.02, 0.01],
  ];
  const p = x * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  const f = p - i;
  return [0, 1, 2].map((c) => stops[i][c] + (stops[i + 1][c] - stops[i][c]) * f) as [number, number, number];
}

/** Robust min/max (1st..99th percentile) for colour scaling */
export function robustRange(v: ArrayLike<number>): [number, number] {
  const a = Array.from(v).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return [0, 1];
  const lo = a[Math.floor(a.length * 0.01)];
  const hi = a[Math.floor(a.length * 0.99)];
  return hi > lo ? [lo, hi] : [lo, lo + 1];
}
