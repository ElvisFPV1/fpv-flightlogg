import { describe, expect, test } from 'vitest';
import { smoothTrack, type Vec3 } from '../src/map/smoothTrack';

const make = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const E = 6_371_000; // earth-centred coordinates are this large

describe('glatt rute gjennom GPS-punktene', () => {
  test('går gjennom alle målte punkter og følger en sirkel bedre enn rette linjer', () => {
    const R = 30;
    const w = 20 / R; // 20 m/s at 5 Hz
    const t = Float64Array.from({ length: 40 }, (_, i) => i / 5);
    const at = (s: number) => make(E + R * Math.cos(w * s), R * Math.sin(w * s), 0);
    const p = Array.from(t, at);
    const out = smoothTrack(t, p, make);
    for (let k = 0; k < p.length; k++) expect(out.p[out.t.indexOf(t[k])]).toBe(p[k]);
    const chordError = R * (1 - Math.cos((w * 0.2) / 2));
    for (let i = 10; i < out.p.length - 10; i++) {
      const err = Math.abs(Math.hypot(out.p[i].x - E, out.p[i].y) - R);
      expect(err).toBeLessThan(chordError / 10);
    }
    expect(out.t.every((x, i) => i === 0 || x > out.t[i - 1])).toBe(true);
  });
  test('bråstopp gir ikke sløyfe, og hull i dataene holdes rette', () => {
    const t = Float64Array.from([0, 0.2, 0.4, 0.6, 0.8, 10, 10.2]);
    const p = [0, 6, 12, 12.1, 12.1, 50, 56].map((x) => make(x, 0, 0));
    const out = smoothTrack(t, p, make);
    for (let i = 1; i < out.p.length; i++) expect(out.p[i].x).toBeGreaterThanOrEqual(out.p[i - 1].x - 0.02);
    expect(out.t.filter((x) => x > 0.8 && x < 10).length).toBe(0);
  });
  test('tåler like tidsstempler og få punkter', () => {
    const p = [0, 1, 2, 3].map((x) => make(x, 0, 0));
    const out = smoothTrack([0, 0, 0.2, 0.2], p, make);
    expect(out.p.every((q) => Number.isFinite(q.x))).toBe(true);
    expect(smoothTrack([0, 1], p.slice(0, 2), make).p.length).toBe(2);
  });
});
