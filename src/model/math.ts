const R_EARTH = 6371008.8;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Index of the last sample with t[i] <= x (clamped to [0, n-1]). */
export function lowerIndex(t: ArrayLike<number>, x: number): number {
  const n = t.length;
  if (n === 0 || x <= t[0]) return 0;
  if (x >= t[n - 1]) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (t[mid] <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Linear interpolation of v (sampled at t) at time x. */
export function interpAt(t: ArrayLike<number>, v: ArrayLike<number>, x: number): number {
  const n = t.length;
  if (n === 0) return NaN;
  if (x <= t[0]) return v[0];
  if (x >= t[n - 1]) return v[n - 1];
  const i = lowerIndex(t, x);
  const t0 = t[i];
  const t1 = t[i + 1];
  const f = t1 > t0 ? (x - t0) / (t1 - t0) : 0;
  return v[i] + (v[i + 1] - v[i]) * f;
}

/** Interpolate a whole series onto new sample times. */
export function resample(t: ArrayLike<number>, v: ArrayLike<number>, at: ArrayLike<number>): Float32Array {
  const out = new Float32Array(at.length);
  for (let i = 0; i < at.length; i++) out[i] = interpAt(t, v, at[i]);
  return out;
}
