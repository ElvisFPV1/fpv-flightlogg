import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { withLogs } from './helpers/logs';
import { cleanWindows, Fft, sampleRate } from '../src/analysis/fft';
import { analyseNoise } from '../src/analysis/spectrum';
import { analyseSteps } from '../src/analysis/stepResponse';
import { consumptionBySpeed, findings, firstStretch, motorBalance, recordTimes } from '../src/analysis/insights';
import { toSrt } from '../src/export/formats';
import { buildFlight, type Flight, type Series } from '../src/model/flight';
import { indexLogs, parseLog } from '../src/parser/parser';

/** Repeatable noise, evenly spread in ±1 */
function noise(seed = 1) {
  let s = seed;
  return () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1;
}
const series = (key: string, group: Series['group'], values: Float32Array): Series => ({ key, label: key, unit: '', group, base: 'main', values });
function flight(rate: number, seconds: number, list: Series[], over: Partial<Flight> = {}): Flight {
  const n = rate * seconds;
  return {
    time: Float64Array.from({ length: n }, (_, i) => i / rate), duration: (n - 1) / rate, series: list, gps: null, craftKind: 'quad', firmwareType: 'betaflight',
    attitude: { roll: new Float32Array(n), pitch: new Float32Array(n), yaw: new Float32Array(n), source: 'logged' },
    events: [], modes: [], summary: { cells: null }, ...over,
  } as unknown as Flight;
}

describe('FFT', () => {
  test('fram og tilbake gir samme signal', () => {
    const r = noise();
    const x = Float64Array.from({ length: 256 }, r);
    const re = x.slice();
    const im = new Float64Array(256);
    const f = new Fft(256);
    f.forward(re, im);
    f.inverse(re, im);
    x.forEach((v, i) => expect(re[i]).toBeCloseTo(v, 10));
  });
  test('vinduer med hull i loggen utelates, og raten påvirkes ikke av hull', () => {
    const t = Float64Array.from({ length: 1000 }, (_, i) => i / 500 + (i >= 500 ? 3 : 0));
    expect(sampleRate(t)).toBeCloseTo(500, 3);
    expect(cleanWindows(t, 500, 200, 100, 99)).toEqual([0, 100, 200, 300, 500, 600, 700, 800]);
  });
});

describe('støyspektrum', () => {
  test('finner frekvens og nivå til en kjent tone', () => {
    const rate = 1000;
    const n = rate * 20;
    const r = noise(7);
    // 5 °/s at 180 Hz in white noise with variance 1/3
    const g = Float32Array.from({ length: n }, (_, i) => 5 * Math.sin((2 * Math.PI * 180 * i) / rate) + r());
    const quiet = Float32Array.from({ length: n }, r);
    const a = analyseNoise(flight(rate, 20, [series('gyro0', 'gyro', g), series('gyro1', 'gyro', quiet), series('gyro2', 'gyro', quiet)]))!;
    expect(a.axes[0].peaks.length).toBe(1);
    expect(Math.abs(a.axes[0].peaks[0].hz - 180)).toBeLessThan(2);
    expect(a.axes[1].peaks).toEqual([]);
    // White noise: variance / Nyquist = (1/3)/500 -> -31.8 dB
    const mid = Array.from(a.axes[1].filtered.slice(100, 400));
    expect(mid.reduce((x, y) => x + y, 0) / mid.length).toBeCloseTo(-31.8, 0);
  });
  test('for lav loggrate gir ingen analyse', () => {
    const z = new Float32Array(500);
    expect(analyseNoise(flight(50, 10, [0, 1, 2].map((a) => series(`gyro${a}`, 'gyro', z))))).toBeNull();
  });
});

describe('step response', () => {
  test('gjenfinner et kjent andreordens system med forsinkelse', () => {
    const rate = 1000;
    const n = rate * 60;
    const r = noise(3);
    const sp = new Float32Array(n);
    let level = 0;
    for (let i = 0; i < n; i++) {
      if (i % 370 === 0) level = r() * 400;
      sp[i] = level;
    }
    // wn = 60 rad/s, zeta = 0.5: overshoot exp(-pi*z/sqrt(1-z²)) = 16.3 %, 5 ms transport delay
    const gy = new Float32Array(n);
    let y = 0;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const u = i >= 5 ? sp[i - 5] : 0;
      for (let k = 0; k < 10; k++) {
        v += (3600 * (u - y) - 60 * v) / (rate * 10);
        y += v / (rate * 10);
      }
      gy[i] = y + r() * 2;
    }
    const [s] = analyseSteps(flight(rate, 60, [series('setpoint0', 'setpoint', sp), series('gyro0', 'gyro', gy)]));
    expect(s.windows).toBeGreaterThan(50);
    expect(s.overshoot).toBeGreaterThan(12);
    expect(s.overshoot).toBeLessThan(20);
    // Undamped rise to 0.5 for this system is 21.6 ms, plus the delay
    expect(Math.abs(s.delayMs - 26.6)).toBeLessThan(4);
    expect(s.y[s.y.length - 1]).toBeCloseTo(1, 1);
  });
});

describe('funn og tall', () => {
  test('firstStretch krever varighet', () => {
    const t = [0, 1, 2, 3, 4, 5, 6];
    expect(firstStretch(t, [9, 2, 9, 2, 1, 2, 9], (x) => x < 3, 2)).toEqual({ t: 3, worst: 1 });
    expect(firstStretch(t, [9, 2, 9, 2, 9, 2, 9], (x) => x < 3, 1)).toBeNull();
  });
  test('motorbalanse: tung bak på Betaflight-rekkefølge', () => {
    const c = (v: number) => new Float32Array(500).fill(v);
    // 1 rear right, 2 front right, 3 rear left, 4 front left
    const f = flight(100, 5, [series('throttle', 'throttle', c(40)), ...[48, 40, 48, 40].map((v, k) => series(`motor${k}`, 'motors', c(v)))]);
    const m = motorBalance(f)!;
    expect([m.rear, m.right, m.diagonal]).toEqual([8, 0, 0]);
    expect(findings(f).map((x) => x.text)).toEqual(['Bakmotorene jobber 8 prosentpoeng mer']);
  });
  test('forbruk per fart: 10 A i 72 km/t gir 139 mAh/km', () => {
    const n = 1000;
    const mah = Float32Array.from({ length: n }, (_, i) => ((i / 10) * 10) / 3.6);
    const g = Array.from({ length: 200 }, (_, k) => k / 2);
    const gps = { count: 200, t: Float64Array.from(g), speed: new Float32Array(200).fill(20), altRel: new Float32Array(200).fill(50), numSat: new Float32Array(200).fill(12), distHome: new Float32Array(200) };
    const bins = consumptionBySpeed(flight(10, 100, [series('mah', 'battery', mah)], { gps } as unknown as Partial<Flight>));
    expect(bins.length).toBe(1);
    expect(bins[0].from).toBe(70);
    expect(bins[0].mAhPerKm).toBeCloseTo(138.9, 0);
    expect(bins[0].amps).toBeCloseTo(10, 1);
  });
  test('SRT følger videoens klokke', () => {
    const f = flight(10, 10, [series('vbat', 'battery', new Float32Array(100).fill(16.4))]);
    const before = toSrt(f, -3).split('\n'); // recording started 3 s before the log
    expect(before[1]).toBe('00:00:03,000 --> 00:00:03,500');
    expect(before[2]).toBe('16,4 V  0:00');
    expect(toSrt(f, 4).split('\n')[1]).toBe('00:00:00,000 --> 00:00:00,500');
    expect(toSrt(f, 4).split('\n')[2]).toBe('16,4 V  0:04');
  });
});

const berlin = new URL('../../testlogger/inav-3.0.1_gps_berlin_LOG00004.TXT', import.meta.url);
withLogs(existsSync(berlin), 'analyse av ekte flytur', () => {
  const data = new Uint8Array(readFileSync(berlin));
  const e = indexLogs(data)[0];
  const f = buildFlight(parseLog(data, e), e, 'b');
  test('rekordtidene peker på verdiene i sammendraget', () => {
    const r = recordTimes(f);
    const g = f.gps!;
    expect(g.speed[Array.from(g.t).indexOf(r.maxSpeed!)]).toBeCloseTo(f.summary.maxSpeed!, 3);
    expect(g.distHome[Array.from(g.t).indexOf(r.maxDist!)]).toBeCloseTo(f.summary.maxDistHome!, 0);
  });
  test('forbruk per fart ligger rundt snittet for turen', () => {
    const bins = consumptionBySpeed(f);
    expect(bins.length).toBeGreaterThan(4);
    for (const b of bins) expect(b.mAhPerKm).toBeLessThan(f.summary.mAhPerKm! * 4);
  });
});
