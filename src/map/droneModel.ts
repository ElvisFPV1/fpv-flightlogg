/**
 * Generates small glTF 2.0 models (as data URIs) of an FPV quad and a plane, built in code
 * from boxes and cylinders (no external model files, no licence questions).
 * glTF axes: +Y up, +Z forward (nose), +X to the left. Cesium maps the nose to +X.
 */
import { box, cyl, type Mesh, type Part, type RGBA, type V3 } from './geometry';
import { plane, type ControlNode } from './planeModel';

/** Names of the spinning nodes, so the scene can animate them. Spin axis is glTF +Y (quad) or +Z (plane). */
export const PROP_NODES = { quad: ['prop0', 'prop1', 'prop2', 'prop3'], plane: ['prop0'] } as const;
export const DISC_NODES = { quad: ['disc0', 'disc1', 'disc2', 'disc3'], plane: ['disc0'] } as const;

/** Moving control surfaces of a model (none on the quad) */
export function controlNodes(kind: 'quad' | 'plane'): ControlNode[] {
  return kind === 'plane' ? plane().controls : [];
}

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
    const color = key.split('|')[0].split(',').map(Number);
    const finish = key.split('|')[1] ?? 'matte';
    const isMetal = finish === 'metal' || key === MOTOR_BELL.join(',') || key === ALU_RED.join(',');
    const pbr = finish === 'gloss' ? { metallicFactor: 0.0, roughnessFactor: 0.12 } : isMetal ? { metallicFactor: 0.6, roughnessFactor: 0.35 } : { metallicFactor: 0.1, roughnessFactor: 0.6 };
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: color, ...pbr },
      ...(finish === 'glow' ? { emissiveFactor: color.slice(0, 3) } : {}),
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
      const key = mesh.color.join(',') + (mesh.finish && mesh.finish !== 'matte' ? `|${mesh.finish}` : '');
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
  if (kind === 'plane') return (planeUri ??= buildGltf(plane().parts));
  return (quadUri ??= buildGltf(quadParts()));
}
