/**
 * Mesh building blocks for the procedural glTF models (see droneModel.ts).
 * glTF axes: +Y up, +Z forward (nose), +X to the left.
 */

export type RGBA = [number, number, number, number];
export type V3 = [number, number, number];

/** Surface finish: matte plastic/paint (default), metal, glossy (canopy), or self-lit (lights) */
export type Finish = 'matte' | 'metal' | 'gloss' | 'glow';

export interface Mesh {
  pos: number[];
  nor: number[];
  idx: number[];
  color: RGBA;
  finish?: Finish;
}

/** A named glTF node: its meshes are built around the node origin, placed at `translation`. */
export interface Part {
  name?: string;
  translation?: V3;
  meshes: Mesh[];
}

export const rotY = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};
export const rotZ = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
};
export const rotX = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
};

/** Box centred at c with size s; rotated `rz` (twist), then `rx`, then `ry` about its centre */
export function box(c: V3, s: V3, color: RGBA, ry = 0, rx = 0, rz = 0): Mesh {
  const m: Mesh = { pos: [], nor: [], idx: [], color };
  const faces: { n: V3; corners: V3[] }[] = [
    { n: [1, 0, 0], corners: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
    { n: [-1, 0, 0], corners: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
    { n: [0, 1, 0], corners: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
    { n: [0, -1, 0], corners: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
    { n: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], corners: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  ];
  for (const f of faces) {
    const base = m.pos.length / 3;
    for (const k of f.corners) {
      let p: V3 = [(k[0] * s[0]) / 2, (k[1] * s[1]) / 2, (k[2] * s[2]) / 2];
      p = rotY(rotX(rotZ(p, rz), rx), ry);
      m.pos.push(c[0] + p[0], c[1] + p[1], c[2] + p[2]);
      m.nor.push(...rotY(rotX(rotZ(f.n, rz), rx), ry));
    }
    m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return m;
}

/** Cylinder centred at c, radius r, length h, along Y (default) or Z, optionally tilted around X */
export function cyl(c: V3, r: number, h: number, color: RGBA, axis: 'y' | 'z' = 'y', seg = 24, rx = 0): Mesh {
  const m: Mesh = { pos: [], nor: [], idx: [], color };
  const orient = (v: V3): V3 => rotX(axis === 'z' ? [v[0], -v[2], v[1]] : v, rx);
  const put = (p: V3, n: V3) => {
    const q = orient(p);
    m.pos.push(c[0] + q[0], c[1] + q[1], c[2] + q[2]);
    m.nor.push(...orient(n));
  };
  // side
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    const x = Math.cos(a);
    const z = Math.sin(a);
    put([x * r, -h / 2, z * r], [x, 0, z]);
    put([x * r, h / 2, z * r], [x, 0, z]);
  }
  for (let i = 0; i < seg; i++) {
    const k = i * 2;
    m.idx.push(k, k + 1, k + 3, k, k + 3, k + 2);
  }
  // caps
  for (const sgn of [1, -1]) {
    const centre = m.pos.length / 3;
    put([0, (sgn * h) / 2, 0], [0, sgn, 0]);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      put([Math.cos(a) * r, (sgn * h) / 2, Math.sin(a) * r], [0, sgn, 0]);
    }
    for (let i = 0; i < seg; i++) m.idx.push(centre, centre + 1 + i + (sgn > 0 ? 1 : 0), centre + 1 + i + (sgn > 0 ? 0 : 1));
  }
  return m;
}


const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
const centroid = (pts: V3[]): V3 => {
  const c: V3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  return c;
};

/**
 * Smooth surface through a series of rings (cross-sections), each with the same number of points
 * in the same order. Normals are averaged per vertex and turned to face outwards. `closed` joins
 * each ring's last point to its first; `caps` closes the two ends with flat fans.
 */
export function loft(rings: V3[][], color: RGBA, opts: { closed?: boolean; caps?: boolean; finish?: Finish } = {}): Mesh {
  const closed = opts.closed ?? true;
  const caps = opts.caps ?? closed;
  const n = rings[0].length;
  const m: Mesh = { pos: [], nor: [], idx: [], color, finish: opts.finish };
  const acc: V3[] = [];
  for (const ring of rings) for (const p of ring) {
    m.pos.push(...p);
    acc.push([0, 0, 0]);
  }
  const at = (j: number, i: number) => j * n + (i % n);
  const P = (k: number): V3 => [m.pos[k * 3], m.pos[k * 3 + 1], m.pos[k * 3 + 2]];
  const segs = closed ? n : n - 1;
  for (let j = 0; j < rings.length - 1; j++) {
    for (let i = 0; i < segs; i++) {
      const a = at(j, i), b = at(j, i + 1), c = at(j + 1, i + 1), d = at(j + 1, i);
      m.idx.push(a, b, c, a, c, d);
      for (const [x, y, z] of [[a, b, c], [a, c, d]]) {
        const fn = cross(sub(P(y), P(x)), sub(P(z), P(x))); // area-weighted
        for (const k of [x, y, z]) for (let q = 0; q < 3; q++) acc[k][q] += fn[q];
      }
    }
  }
  // Outward: the vertex farthest from the centre must have its normal pointing away from it
  const all: V3[] = acc.map((_, k) => P(k));
  const c0 = centroid(all);
  let far = 0;
  let farD = -1;
  all.forEach((p, k) => {
    const d = dot(sub(p, c0), sub(p, c0));
    if (d > farD && dot(acc[k], acc[k]) > 1e-20) { farD = d; far = k; }
  });
  const flip = dot(acc[far], sub(all[far], c0)) < 0 ? -1 : 1;
  if (flip < 0) for (let t = 0; t < m.idx.length; t += 3) [m.idx[t + 1], m.idx[t + 2]] = [m.idx[t + 2], m.idx[t + 1]];
  for (const a of acc) m.nor.push(...norm([a[0] * flip, a[1] * flip, a[2] * flip]));

  if (caps) {
    for (const [j, nb] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
      const ring = rings[j];
      const c = centroid(ring);
      const nrm = norm(sub(c, centroid(rings[nb])));
      const base = m.pos.length / 3;
      m.pos.push(...c);
      m.nor.push(...nrm);
      for (const p of ring) {
        m.pos.push(...p);
        m.nor.push(...nrm);
      }
      for (let i = 0; i < n; i++) {
        const a = base + 1 + i, b = base + 1 + ((i + 1) % n);
        const fn = cross(sub(ring[(i + 1) % n], c), sub(ring[i], c));
        // wind so the face normal matches the cap normal
        if (dot(fn, nrm) >= 0) m.idx.push(base, b, a);
        else m.idx.push(base, a, b);
      }
    }
  }
  return m;
}

/** Sphere (or ellipsoid with radii r) centred at c */
export function sphere(c: V3, r: V3 | number, color: RGBA, finish?: Finish, seg = 12): Mesh {
  const [rx, ry, rz] = typeof r === 'number' ? [r, r, r] : r;
  const rings: V3[][] = [];
  for (let j = 0; j <= seg / 2; j++) {
    const phi = -Math.PI / 2 + (j / (seg / 2)) * Math.PI;
    const ring: V3[] = [];
    for (let i = 0; i < seg; i++) {
      const th = (i / seg) * Math.PI * 2;
      ring.push([c[0] + rx * Math.cos(phi) * Math.cos(th), c[1] + ry * Math.sin(phi), c[2] + rz * Math.cos(phi) * Math.sin(th)]);
    }
    rings.push(ring);
  }
  return loft(rings, color, { caps: false, finish });
}

/**
 * NACA 4-digit airfoil at chord fraction u (0 = leading edge, 1 = trailing edge):
 * camber line yc and half thickness yt, as fractions of the chord. m = max camber, p = its position, t = thickness.
 */
export function naca(u: number, m: number, p: number, t: number): { yc: number; yt: number } {
  const yt = 5 * t * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1036 * u ** 4);
  const yc = m === 0 ? 0 : u < p ? (m / (p * p)) * (2 * p * u - u * u) : (m / ((1 - p) ** 2)) * (1 - 2 * p + 2 * p * u - u * u);
  return { yc, yt: Math.max(yt, 0.0015) };
}

/**
 * Closed airfoil contour from chord fraction u0 to u1 (cosine-spaced, `k` points per side):
 * upper surface forwards, then lower surface back. Returns [u, offset] pairs with the offset
 * as a fraction of the chord (camber ± half thickness).
 */
export function airfoilContour(u0: number, u1: number, m: number, p: number, t: number, k = 12): [number, number][] {
  const us: number[] = [];
  for (let i = 0; i <= k; i++) us.push(u0 + ((u1 - u0) * (1 - Math.cos((Math.PI * i) / k))) / 2);
  const upper = us.map((u): [number, number] => {
    const a = naca(u, m, p, t);
    return [u, a.yc + a.yt];
  });
  const lower = [...us].reverse().map((u): [number, number] => {
    const a = naca(u, m, p, t);
    return [u, a.yc - a.yt];
  });
  return [...upper, ...lower];
}

/** Catmull-Rom interpolation through a table of [x, ...values] rows (x ascending) */
export function smoothTable(rows: number[][], x: number): number[] {
  let i = 0;
  while (i < rows.length - 2 && x > rows[i + 1][0]) i++;
  const p0 = rows[Math.max(i - 1, 0)], p1 = rows[i], p2 = rows[i + 1], p3 = rows[Math.min(i + 2, rows.length - 1)];
  const t = Math.min(Math.max((x - p1[0]) / (p2[0] - p1[0]), 0), 1);
  const out: number[] = [];
  for (let k = 1; k < p1.length; k++) {
    const a = p0[k], b = p1[k], c = p2[k], d = p3[k];
    out.push(0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t ** 3));
  }
  return out;
}
