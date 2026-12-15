/**
 * Generates a small glTF 2.0 model (as a data URI) of a quadcopter or a plane,
 * built from boxes. glTF axes: +Y up, +Z forward (nose), so Cesium maps the nose to +X.
 */

interface Box {
  c: [number, number, number]; // centre (x right/left, y up, z forward)
  s: [number, number, number]; // size
  color: [number, number, number, number];
}

const BODY: [number, number, number, number] = [0.12, 0.12, 0.14, 1];
const ARM: [number, number, number, number] = [0.2, 0.2, 0.22, 1];
const PROP_FRONT: [number, number, number, number] = [1.0, 0.35, 0.1, 0.85];
const PROP_REAR: [number, number, number, number] = [0.85, 0.85, 0.9, 0.85];
const ACCENT: [number, number, number, number] = [1.0, 0.25, 0.05, 1];
const WING: [number, number, number, number] = [0.92, 0.92, 0.95, 1];

function quadBoxes(): Box[] {
  const boxes: Box[] = [
    { c: [0, 0, 0], s: [0.35, 0.12, 0.6], color: BODY },
    { c: [0, 0.11, 0.18], s: [0.18, 0.12, 0.14], color: ACCENT }, // camera / nose
  ];
  const d = 0.42;
  for (const [x, z] of [
    [d, d],
    [-d, d],
    [d, -d],
    [-d, -d],
  ]) {
    const len = Math.hypot(x, z);
    // arm as a thin box along the diagonal, approximated with two boxes
    boxes.push({ c: [x / 2, 0, z / 2], s: [Math.abs(x) + 0.08, 0.05, 0.08], color: ARM });
    boxes.push({ c: [x / 2, 0, z / 2], s: [0.08, 0.05, Math.abs(z) + 0.08], color: ARM });
    boxes.push({ c: [x, 0.06, z], s: [0.12, 0.1, 0.12], color: ARM }); // motor
    boxes.push({ c: [x, 0.12, z], s: [0.55, 0.015, 0.55], color: z > 0 ? PROP_FRONT : PROP_REAR }); // prop disc
    void len;
  }
  return boxes;
}

function planeBoxes(): Box[] {
  return [
    { c: [0, 0, 0], s: [0.22, 0.22, 1.6], color: WING }, // fuselage
    { c: [0, 0.02, 0.15], s: [2.4, 0.05, 0.45], color: WING }, // wing
    { c: [1.15, 0.03, 0.15], s: [0.12, 0.06, 0.45], color: ACCENT }, // wingtip (left, +X)
    { c: [-1.15, 0.03, 0.15], s: [0.12, 0.06, 0.45], color: [0.1, 0.8, 0.2, 1] }, // wingtip (right)
    { c: [0, 0.03, -0.72], s: [0.8, 0.04, 0.25], color: WING }, // stabiliser
    { c: [0, 0.2, -0.72], s: [0.04, 0.35, 0.25], color: ACCENT }, // fin
    { c: [0, 0, 0.85], s: [0.12, 0.12, 0.12], color: ACCENT }, // nose
  ];
}

function buildGltf(boxes: Box[]): string {
  // Group boxes by colour -> one primitive per colour
  const groups = new Map<string, Box[]>();
  for (const b of boxes) {
    const key = b.color.join(',');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(b);
  }
  const chunks: ArrayBuffer[] = [];
  let offset = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const primitives: object[] = [];
  const materials: object[] = [];
  const pushView = (data: ArrayBuffer, target: number) => {
    const pad = (4 - (data.byteLength % 4)) % 4;
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: data.byteLength, target });
    chunks.push(data);
    if (pad) chunks.push(new ArrayBuffer(pad));
    offset += data.byteLength + pad;
    return bufferViews.length - 1;
  };
  const faces: { n: [number, number, number]; corners: [number, number, number][] }[] = [
    { n: [1, 0, 0], corners: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
    { n: [-1, 0, 0], corners: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
    { n: [0, 1, 0], corners: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
    { n: [0, -1, 0], corners: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
    { n: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], corners: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  ];
  for (const [key, list] of groups) {
    const pos: number[] = [];
    const nor: number[] = [];
    const idx: number[] = [];
    for (const b of list) {
      for (const f of faces) {
        const base = pos.length / 3;
        for (const c of f.corners) {
          pos.push(b.c[0] + (c[0] * b.s[0]) / 2, b.c[1] + (c[1] * b.s[1]) / 2, b.c[2] + (c[2] * b.s[2]) / 2);
          nor.push(...f.n);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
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
    const color = key.split(',').map(Number);
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0.1, roughnessFactor: 0.7 },
      ...(color[3] < 1 ? { alphaMode: 'BLEND' } : {}),
      doubleSided: true,
    });
    primitives.push({ attributes: { POSITION: pa, NORMAL: na }, indices: ia, material: materials.length - 1 });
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
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives }],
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
  if (kind === 'plane') return (planeUri ??= buildGltf(planeBoxes()));
  return (quadUri ??= buildGltf(quadBoxes()));
}
