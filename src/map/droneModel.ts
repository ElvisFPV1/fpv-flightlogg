/**
 * Generates small glTF 2.0 models (as data URIs) of an FPV quad and a plane, built in code
 * from boxes and cylinders (no external model files, no licence questions).
 * glTF axes: +Y up, +Z forward (nose), +X to the left. Cesium maps the nose to +X.
 */

type RGBA = [number, number, number, number];
type V3 = [number, number, number];

interface Mesh {
  pos: number[];
  nor: number[];
  idx: number[];
  color: RGBA;
}

/** A named glTF node: its meshes are built around the node origin, placed at `translation`. */
interface Part {
  name?: string;
  translation?: V3;
  meshes: Mesh[];
}

/** Names of the spinning nodes, so the scene can animate them. Spin axis is glTF +Y (quad) or +Z (plane). */
export const PROP_NODES = { quad: ['prop0', 'prop1', 'prop2', 'prop3'], plane: ['prop0'] } as const;
export const DISC_NODES = { quad: ['disc0', 'disc1', 'disc2', 'disc3'], plane: [] as string[] } as const;

const CARBON: RGBA = [0.06, 0.06, 0.07, 1];
const CARBON_EDGE: RGBA = [0.16, 0.16, 0.18, 1];
const ALU_RED: RGBA = [0.75, 0.08, 0.08, 1];
const MOTOR_BELL: RGBA = [0.55, 0.56, 0.6, 1];
const MOTOR_DARK: RGBA = [0.1, 0.1, 0.11, 1];
const TPU_ORANGE: RGBA = [1.0, 0.42, 0.08, 1];
const LENS: RGBA = [0.02, 0.03, 0.06, 1];
const PCB: RGBA = [0.05, 0.2, 0.12, 1];
const LIPO: RGBA = [0.13, 0.14, 0.16, 1];
const LIPO_LABEL: RGBA = [0.75, 0.76, 0.8, 1];
const STRAP: RGBA = [0.6, 0.05, 0.05, 1];
const PROP_FRONT: RGBA = [1.0, 0.38, 0.06, 1];
const PROP_REAR: RGBA = [0.15, 0.55, 0.95, 1];
const BLUR_FRONT: RGBA = [1.0, 0.45, 0.1, 0.12];
const BLUR_REAR: RGBA = [0.3, 0.65, 1.0, 0.12];
const ACCENT: RGBA = [1.0, 0.25, 0.05, 1];
const WING: RGBA = [0.92, 0.92, 0.95, 1];

const rotY = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};
const rotZ = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
};
const rotX = (v: V3, a: number): V3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
};

/** Box centred at c with size s; rotated `rz` (twist), then `rx`, then `ry` about its centre */
function box(c: V3, s: V3, color: RGBA, ry = 0, rx = 0, rz = 0): Mesh {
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
function cyl(c: V3, r: number, h: number, color: RGBA, axis: 'y' | 'z' = 'y', seg = 24, rx = 0): Mesh {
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

/** A tapered, slightly pitched propeller blade from the hub outwards at angle a */
function blade(hub: V3, a: number, len: number, color: RGBA): Mesh[] {
  const at = (d: number): V3 => [hub[0] + Math.cos(a) * d, hub[1], hub[2] + Math.sin(a) * d];
  const ry = Math.PI / 2 - a; // box long axis (Z) along the blade
  const inner = len * 0.55;
  const outer = len - inner;
  return [
    box(at(0.01 + inner / 2), [0.036, 0.004, inner], color, ry, 0, 0.22),
    box(at(0.01 + inner + outer / 2 - 0.002), [0.024, 0.0035, outer], color, ry, 0, 0.14),
  ];
}

function quadParts(): Part[] {
  const m: Mesh[] = [];
  const parts: Part[] = [{ meshes: m }];
  const armR = 0.3; // centre to motor
  const motors: V3[] = [45, 135, 225, 315].map((deg) => {
    const a = (deg * Math.PI) / 180;
    return [Math.sin(a) * armR, 0, Math.cos(a) * armR];
  });

  // Bottom plate + arms (true X)
  m.push(box([0, 0, 0], [0.13, 0.014, 0.3], CARBON));
  for (const [x, , z] of motors) {
    const a = Math.atan2(x, z);
    m.push(box([x / 2, 0, z / 2], [0.055, 0.014, armR + 0.03], CARBON, a));
    m.push(box([x / 2, 0.0075, z / 2], [0.058, 0.001, armR + 0.02], CARBON_EDGE, a));
  }
  // Top plate
  m.push(box([0, 0.085, -0.01], [0.11, 0.01, 0.26], CARBON));
  // Standoffs
  for (const [x, z] of [[0.045, 0.1], [-0.045, 0.1], [0.045, -0.11], [-0.045, -0.11]]) m.push(cyl([x, 0.043, z], 0.007, 0.075, ALU_RED, 'y', 10));
  // FC / ESC stack
  m.push(box([0, 0.025, -0.02], [0.075, 0.008, 0.075], PCB));
  m.push(box([0, 0.042, -0.02], [0.075, 0.008, 0.075], PCB));
  // FPV camera, tilted up, in TPU side plates
  m.push(box([0, 0.045, 0.125], [0.05, 0.05, 0.045], MOTOR_DARK, 0, -0.35));
  m.push(cyl([0, 0.052, 0.155], 0.018, 0.03, LENS, 'z', 20, -0.35));
  m.push(cyl([0, 0.052, 0.147], 0.021, 0.012, TPU_ORANGE, 'z', 20, -0.35));
  for (const x of [0.033, -0.033]) m.push(box([x, 0.045, 0.125], [0.008, 0.07, 0.06], TPU_ORANGE));
  // Battery strapped on top, with label and strap
  m.push(box([0, 0.128, -0.015], [0.085, 0.07, 0.2], LIPO));
  m.push(box([0, 0.1645, -0.015], [0.07, 0.002, 0.12], LIPO_LABEL));
  m.push(box([0, 0.128, -0.015], [0.09, 0.075, 0.025], STRAP));
  // Rear antenna (TPU mount + whip)
  m.push(box([0, 0.1, -0.15], [0.03, 0.03, 0.02], TPU_ORANGE));
  m.push(cyl([0, 0.15, -0.165], 0.005, 0.08, MOTOR_DARK, 'y', 8, -0.5));
  m.push(cyl([0, 0.19, -0.19], 0.009, 0.025, MOTOR_DARK, 'y', 10, -0.5));

  // Motors and props
  const propR = 0.17;
  motors.forEach(([x, , z], i) => {
    const front = z > 0;
    m.push(cyl([x, 0.012, z], 0.034, 0.012, MOTOR_DARK)); // base
    m.push(cyl([x, 0.036, z], 0.037, 0.038, MOTOR_BELL)); // bell
    m.push(cyl([x, 0.057, z], 0.03, 0.006, i % 2 ? ALU_RED : MOTOR_DARK)); // cap
    m.push(cyl([x, 0.068, z], 0.006, 0.02, MOTOR_DARK, 'y', 8)); // shaft + nut
    // Prop and its blur disc are their own nodes at the hub, so they can spin
    const hub: V3 = [x, 0.07, z];
    const o: V3 = [0, 0, 0];
    const a0 = 0.6 + i * 1.3; // different stop angle per prop so they don't look stamped
    const col = front ? PROP_FRONT : PROP_REAR;
    parts.push({
      name: `prop${i}`,
      translation: hub,
      meshes: [cyl(o, 0.016, 0.012, col, 'y', 16), ...blade(o, a0, propR - 0.012, col), ...blade(o, a0 + Math.PI, propR - 0.012, col)],
    });
    // faint disc so the props read as spinning (hidden while disarmed)
    parts.push({ name: `disc${i}`, translation: hub, meshes: [cyl(o, propR, 0.002, front ? BLUR_FRONT : BLUR_REAR, 'y', 40)] });
  });
  return parts;
}

function planeParts(): Part[] {
  const body = [
    box([0, 0, 0], [0.22, 0.22, 1.6], WING), // fuselage
    box([0, 0.02, 0.15], [2.4, 0.05, 0.45], WING), // wing
    box([1.15, 0.03, 0.15], [0.12, 0.06, 0.45], ACCENT), // wingtip (left, +X)
    box([-1.15, 0.03, 0.15], [0.12, 0.06, 0.45], [0.1, 0.8, 0.2, 1]), // wingtip (right)
    box([0, 0.03, -0.72], [0.8, 0.04, 0.25], WING), // stabiliser
    box([0, 0.2, -0.72], [0.04, 0.35, 0.25], ACCENT), // fin
  ];
  return [
    { meshes: body },
    {
      name: 'prop0',
      translation: [0, 0, 0.85],
      meshes: [
        cyl([0, 0, -0.03], 0.07, 0.1, ACCENT, 'z'), // spinner
        box([0, 0, 0.03], [0.5, 0.02, 0.04], [0.15, 0.15, 0.16, 1]), // propeller
      ],
    },
  ];
}

function buildGltf(parts: Part[]): string {
  const chunks: ArrayBuffer[] = [];
  let offset = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const materials: object[] = [];
  const materialIndex = new Map<string, number>();
  const gltfMeshes: object[] = [];
  const nodes: object[] = [];
  const pushView = (data: ArrayBuffer, target: number) => {
    const pad = (4 - (data.byteLength % 4)) % 4;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength, target });
    chunks.push(data);
    if (pad) chunks.push(new ArrayBuffer(pad));
    offset += data.byteLength + pad;
    return bufferViews.length - 1;
  };
  const materialFor = (key: string) => {
    const known = materialIndex.get(key);
    if (known != null) return known;
    const color = key.split(',').map(Number);
    const isMetal = key === MOTOR_BELL.join(',') || key === ALU_RED.join(',');
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: isMetal ? 0.6 : 0.1, roughnessFactor: 0.6 },
      ...(color[3] < 1 ? { alphaMode: 'BLEND' } : {}),
      doubleSided: true,
    });
    materialIndex.set(key, materials.length - 1);
    return materials.length - 1;
  };
  for (const part of parts) {
    // Merge the part's meshes by colour -> one primitive per colour
    const groups = new Map<string, Mesh[]>();
    for (const mesh of part.meshes) {
      const key = mesh.color.join(',');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(mesh);
    }
    const primitives: object[] = [];
    for (const [key, list] of groups) {
      const pos: number[] = [];
      const nor: number[] = [];
      const idx: number[] = [];
      for (const mesh of list) {
        const base = pos.length / 3;
        pos.push(...mesh.pos);
        nor.push(...mesh.nor);
        for (const k of mesh.idx) idx.push(base + k);
      }
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k], pos[i + k]);
          max[k] = Math.max(max[k], pos[i + k]);
        }
      }
      const pv = pushView(new Float32Array(pos).buffer, 34962);
      const nv = pushView(new Float32Array(nor).buffer, 34962);
      const iv = pushView(new Uint16Array(idx).buffer, 34963);
      accessors.push({ bufferView: pv, componentType: 5126, count: pos.length / 3, type: 'VEC3', min, max });
      const pa = accessors.length - 1;
      accessors.push({ bufferView: nv, componentType: 5126, count: nor.length / 3, type: 'VEC3' });
      const na = accessors.length - 1;
      accessors.push({ bufferView: iv, componentType: 5123, count: idx.length, type: 'SCALAR' });
      const ia = accessors.length - 1;
      primitives.push({ attributes: { POSITION: pa, NORMAL: na }, indices: ia, material: materialFor(key) });
    }
    gltfMeshes.push({ primitives });
    nodes.push({ mesh: gltfMeshes.length - 1, ...(part.name ? { name: part.name } : {}), ...(part.translation ? { translation: part.translation } : {}) });
  }
  const total = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) {
    total.set(new Uint8Array(c), p);
    p += c.byteLength;
  }
  let bin = '';
  for (let i = 0; i < total.length; i++) bin += String.fromCharCode(total[i]);
  const gltf = {
    asset: { version: '2.0', generator: 'fpv-flightlogg' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes: gltfMeshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset, uri: `data:application/octet-stream;base64,${btoa(bin)}` }],
  };
  return `data:model/gltf+json;base64,${btoa(JSON.stringify(gltf))}`;
}

let quadUri: string | null = null;
let planeUri: string | null = null;

export function droneModelUri(kind: 'quad' | 'plane'): string {
  if (kind === 'plane') return (planeUri ??= buildGltf(planeParts()));
  return (quadUri ??= buildGltf(quadParts()));
}
