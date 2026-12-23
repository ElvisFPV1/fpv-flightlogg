import { describe, expect, test } from 'vitest';
import { chartData, MAX_POINTS } from '../src/charts/data';
import { chartView, clampRange, revealRange } from '../src/charts/view';
import { smoothSteps } from '../src/model/sample';
import type { Flight, Series } from '../src/model/flight';

const N = 200_000; // 100 s at 2 kHz
const time = Float64Array.from({ length: N }, (_, i) => i / 2000);
const values = new Float32Array(N);
values[123_456] = 50; // one-sample spike
const s: Series = { key: 'gyro0', label: '', unit: '', group: 'gyro', base: 'main', values };
const f = { time, duration: time[N - 1], gps: null } as unknown as Flight;

describe('grafdata', () => {
  test('hele flyturen: begrenset antall punkter, men spissen er med', () => {
    const [xs, ys] = chartData(f, [s]) as [number[], number[]];
    expect(xs.length).toBe(MAX_POINTS);
    expect(Math.max(...ys)).toBe(50);
    expect(xs.every((x, i) => i === 0 || x > xs[i - 1])).toBe(true);
  });
  test('zoomet inn: alle samples', () => {
    const [xs, ys] = chartData(f, [s], 61, 62) as [number[], number[]];
    expect(xs.length).toBeGreaterThanOrEqual(2001);
    expect(xs[0]).toBeLessThanOrEqual(61);
    expect(xs[xs.length - 1]).toBeGreaterThanOrEqual(62);
    expect(xs[ys.indexOf(50)]).toBeCloseTo(61.728, 6);
  });
});

describe('felles tidsutsnitt', () => {
  test('holdes innenfor flyturen og følger avspillingen', () => {
    expect(clampRange({ min: -5, max: 5 }, 100)).toEqual({ min: 0, max: 10 });
    expect(clampRange({ min: 95, max: 105 }, 100)).toEqual({ min: 90, max: 100 });
    const r = { min: 10, max: 20 };
    expect(revealRange(r, 15)).toBe(r);
    expect(revealRange(r, 21)).toEqual({ min: 20, max: 30 });
  });
  test('nullstilles for ny flytur, og full bredde regnes ikke som zoom', () => {
    chartView.reset(100);
    chartView.set({ min: 10, max: 20 });
    expect(chartView.zoomed()).toBe(true);
    chartView.reveal(99);
    expect(chartView.get()).toEqual({ min: 90, max: 100 });
    chartView.set({ min: 0, max: 100 });
    expect(chartView.zoomed()).toBe(false);
    chartView.set({ min: 10, max: 20 });
    chartView.reset(50);
    expect(chartView.get()).toEqual({ min: 0, max: 50 });
  });
});

describe('rutehøyde', () => {
  test('hele meter glattes, finere høyder røres ikke', () => {
    const t = Float64Array.from({ length: 100 }, (_, i) => i / 10);
    const ramp = Float32Array.from(t, (x) => Math.round(x * 2)); // 2 m/s climb in 1 m steps
    const out = smoothSteps(t, ramp);
    for (let i = 10; i < 90; i++) {
      expect(Math.abs(out[i] - t[i] * 2)).toBeLessThan(0.3);
      expect(out[i + 1] - out[i]).toBeLessThan(0.35); // no 1 m jumps left
    }
    const fine = Float32Array.from(t, (x) => x * 0.37);
    expect(smoothSteps(t, fine)).toBe(fine);
  });
});
