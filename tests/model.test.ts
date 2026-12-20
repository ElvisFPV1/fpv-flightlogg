import { describe, expect, test } from 'vitest';
import { controlNodes, DISC_NODES, droneModelUri, PROP_NODES } from '../src/map/droneModel';

/** Decode a data-URI glTF into its JSON and binary buffer */
function decode(uri: string) {
  const json = JSON.parse(Buffer.from(uri.split(',')[1], 'base64').toString('utf8'));
  const bin = Buffer.from(json.buffers[0].uri.split(',')[1], 'base64');
  const view = (accessor: number) => {
    const a = json.accessors[accessor];
    const bv = json.bufferViews[a.bufferView];
    const buf = bin.buffer.slice(bin.byteOffset + bv.byteOffset, bin.byteOffset + bv.byteOffset + bv.byteLength);
    return a.componentType === 5126 ? new Float32Array(buf) : new Uint16Array(buf);
  };
  return { json, view };
}

describe('3D-modeller', () => {
  for (const kind of ['quad', 'plane'] as const) {
    test(`${kind}: gyldig glTF med navngitte noder`, () => {
      const { json, view } = decode(droneModelUri(kind));
      const names = json.nodes.map((n: { name?: string }) => n.name).filter(Boolean);
      for (const n of [...PROP_NODES[kind], ...DISC_NODES[kind], ...controlNodes(kind).map((c) => c.name)]) expect(names).toContain(n);
      for (const mesh of json.meshes) {
        for (const p of mesh.primitives) {
          const pos = view(p.attributes.POSITION);
          const nor = view(p.attributes.NORMAL);
          const idx = view(p.indices);
          const count = pos.length / 3;
          expect(count).toBeLessThan(65536);
          expect(pos.every(Number.isFinite)).toBe(true);
          expect(nor.every(Number.isFinite)).toBe(true);
          for (let i = 0; i < nor.length; i += 3) expect(Math.hypot(nor[i], nor[i + 1], nor[i + 2])).toBeCloseTo(1, 2);
          expect(Math.max(...idx)).toBeLessThan(count);
        }
      }
    });
  }

  test('fly: rorflater har hengselakse og fornuftig utslag', () => {
    const ctl = controlNodes('plane');
    expect(ctl.map((c) => c.key).sort()).toEqual(['ctrlAileron', 'ctrlAileron', 'ctrlElevator', 'ctrlRudder']);
    for (const c of ctl) {
      expect(Math.hypot(...c.axis)).toBeCloseTo(1, 6);
      expect(c.maxDeg).toBeGreaterThan(10);
      expect(c.maxDeg).toBeLessThan(35);
    }
    // ailerons move opposite ways for the same command
    const [l, r] = ctl.filter((c) => c.key === 'ctrlAileron');
    expect(l.sign).toBe(-r.sign);
  });
});
