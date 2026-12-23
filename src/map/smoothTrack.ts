/**
 * Smooth curve through the GPS points for drawing (GPS is often only 5 Hz, which gives a jagged route and a
 * camera that changes direction in steps). Cubic Hermite: the curve passes through every measured point at its
 * own time, and only the part between two points is filled in. Exports and figures use the raw points.
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

const STEP_S = 0.04;
const MAX_STEPS = 10;
const MAX_POINTS = 40_000;
/** Across longer gaps nothing is known about the path, so the line stays straight */
const MAX_GAP_S = 2;

export function smoothTrack<T extends Vec3>(t: ArrayLike<number>, p: T[], make: (x: number, y: number, z: number) => T): { t: Float64Array; p: T[] } {
  const n = p.length;
  if (n < 3) return { t: Float64Array.from(t), p };
  const maxSteps = Math.max(1, Math.min(MAX_STEPS, Math.floor(MAX_POINTS / n)));
  const outT: number[] = [];
  const outP: T[] = [];
  const axes = ['x', 'y', 'z'] as const;
  /** Velocity at point k from its neighbours, one-sided at the ends and next to gaps */
  const velocity = (k: number): [number, number, number] => {
    let a = Math.max(0, k - 1);
    let b = Math.min(n - 1, k + 1);
    if (t[k] - t[a] > MAX_GAP_S) a = k;
    if (t[b] - t[k] > MAX_GAP_S) b = k;
    const dt = t[b] - t[a];
    return dt > 0 ? [(p[b].x - p[a].x) / dt, (p[b].y - p[a].y) / dt, (p[b].z - p[a].z) / dt] : [0, 0, 0];
  };
  let v1 = velocity(0);
  for (let k = 0; k < n - 1; k++) {
    const v0 = v1;
    v1 = velocity(k + 1);
    outT.push(t[k]);
    outP.push(p[k]);
    const dt = t[k + 1] - t[k];
    const steps = Math.min(maxSteps, Math.ceil(dt / STEP_S));
    const chord = Math.hypot(p[k + 1].x - p[k].x, p[k + 1].y - p[k].y, p[k + 1].z - p[k].z);
    if (steps < 2 || dt > MAX_GAP_S || chord < 0.05) continue;
    // Limit the tangents, or a sudden stop would make the curve overshoot and loop back
    const limit = (v: number[]) => Math.min(1, (2 * chord) / Math.max(Math.hypot(v[0], v[1], v[2]) * dt, 1e-9));
    const l0 = limit(v0);
    const l1 = limit(v1);
    for (let s = 1; s < steps; s++) {
      const u = s / steps;
      const u2 = u * u;
      const u3 = u2 * u;
      const h01 = 3 * u2 - 2 * u3;
      const h10 = (u3 - 2 * u2 + u) * dt * l0;
      const h11 = (u3 - u2) * dt * l1;
      // Relative to p[k], so the large earth-centred coordinates don't cost precision
      const [x, y, z] = axes.map((c, i) => p[k][c] + (p[k + 1][c] - p[k][c]) * h01 + v0[i] * h10 + v1[i] * h11);
      outT.push(t[k] + u * dt);
      outP.push(make(x, y, z));
    }
  }
  outT.push(t[n - 1]);
  outP.push(p[n - 1]);
  return { t: Float64Array.from(outT), p: outP };
}
