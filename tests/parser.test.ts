import { describe, expect, test } from 'vitest';
import { withLogs } from './helpers/logs';
import { readFileSync, existsSync } from 'node:fs';
import { indexLogs, parseLog } from '../src/parser/parser';
import { buildFlight } from '../src/model/flight';
import { interpAt } from '../src/model/math';

const DIR = new URL('../../testlogger/', import.meta.url);
const load = (f: string) => new Uint8Array(readFileSync(new URL(f, DIR)));
const has = (f: string) => existsSync(new URL(f, DIR));
const flight = (f: string, i = 0) => {
  const data = load(f);
  const e = indexLogs(data)[i];
  return buildFlight(parseLog(data, e), e, f);
};

withLogs(has('inav-3.0.1_gps_berlin_LOG00004.TXT'), 'INAV 3.0.1 med GPS', () => {
  const f = flight('inav-3.0.1_gps_berlin_LOG00004.TXT');
  test('gjenkjenner firmware', () => {
    expect(f.firmwareType).toBe('inav');
    expect(f.firmwareVersion).toBe('3.0.1');
    expect(f.startDatetime).toBe('2021-08-28T12:07:01.109+00:00');
  });
  test('hovedframes og varighet', () => {
    expect(f.time.length).toBeGreaterThan(190000);
    expect(f.duration).toBeGreaterThan(395);
    expect(f.duration).toBeLessThan(405);
    for (let i = 1; i < f.time.length; i++) if (f.time[i] < f.time[i - 1]) throw new Error('tid går baklengs');
  });
  test('GPS-spor nær Berlin, i meter og m/s', () => {
    const g = f.gps!;
    expect(g.count).toBeGreaterThan(4000);
    expect(f.home!.lat).toBeCloseTo(52.48435, 4);
    expect(f.home!.lon).toBeCloseTo(13.65224, 4);
    for (let k = 0; k < g.count; k++) {
      expect(Math.abs(g.lat[k] - 52.48)).toBeLessThan(0.05);
      expect(Math.abs(g.lon[k] - 13.65)).toBeLessThan(0.05);
    }
    expect(f.summary.maxAltMsl!).toBeGreaterThan(250);
    expect(f.summary.maxAltMsl!).toBeLessThan(400);
    expect(f.summary.maxSpeed!).toBeGreaterThan(30);
    expect(f.summary.maxSpeed!).toBeLessThan(60);
  });
  test('GPS-høyde stemmer med barometer', () => {
    const baro = f.series.find((s) => s.key === 'baroAlt')!;
    const g = f.gps!;
    // Same shape (baro drifts ~20 m over the flight, which is normal)
    const xs: number[] = [], ys: number[] = [];
    for (let k = 0; k < g.count; k += 10) { xs.push(g.altRel[k]); ys.push(interpAt(f.time, baro.values, g.t[k])); }
    const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
    let sxy = 0, sxx = 0, syy = 0;
    xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; syy += (ys[i] - my) ** 2; });
    expect(sxy / Math.sqrt(sxx * syy)).toBeGreaterThan(0.95);
  });
  test('batteri: 4S, spenning og forbruk', () => {
    expect(f.summary.cells).toBe(4);
    expect(f.summary.maxVoltage!).toBeGreaterThan(16);
    expect(f.summary.minVoltage!).toBeGreaterThan(12);
    expect(f.summary.mAhUsed!).toBeGreaterThan(1000);
  });
  test('logget attitude: heading følger GPS-kurs', () => {
    expect(f.attitude.source).toBe('logged');
    const g = f.gps!;
    let err = 0, n = 0;
    for (let k = 0; k < g.count; k++) {
      if (g.speed[k] < 8) continue;
      err += Math.abs(((g.course[k] - interpAt(f.time, f.attitude.yaw, g.t[k]) + 540) % 360) - 180); n++;
    }
    expect(err / n).toBeLessThan(10);
  });
  test('avkuttet logg varsles, ødelagt hale kuttes', () => {
    expect(f.stats.truncated).toBe(true);
    expect(f.warnings.some((w) => w.includes('End of log'))).toBe(true);
    expect(f.warnings.some((w) => w.includes('kuttet'))).toBe(true);
    for (let i = 0; i < f.time.length; i++) {
      if (Math.abs(f.attitude.roll[i]) > 180 || Math.abs(f.attitude.pitch[i]) > 90) throw new Error(`ugyldig attitude ved ${f.time[i]} s`);
    }
    expect(f.events.every((e) => e.t <= f.duration)).toBe(true);
  });
});

withLogs(has('bf-4.2.9_gps_3flyturer_btfl_001.bbl'), 'Betaflight 4.2.9 med GPS, flere logger', () => {
  test('tre logger i fila', () => {
    const idx = indexLogs(load('bf-4.2.9_gps_3flyturer_btfl_001.bbl'));
    expect(idx.length).toBe(3);
    expect(idx.every((e) => e.firmwareType === 'betaflight' && e.firmwareVersion === '4.2.9')).toBe(true);
    expect(idx[0].craftName).toBe('DIATONE ROMA F5');
  });
  const f = flight('bf-4.2.9_gps_3flyturer_btfl_001.bbl', 2);
  test('GPS i Texas, høyde i desimeter -> meter', () => {
    expect(f.home!.lat).toBeCloseTo(29.813, 2);
    expect(f.home!.lon).toBeCloseTo(-95.782, 2);
    expect(f.summary.maxAltMsl!).toBeGreaterThan(30);
    expect(f.summary.maxAltMsl!).toBeLessThan(150);
    expect(f.summary.maxSpeed!).toBeGreaterThan(20);
    expect(f.summary.maxSpeed!).toBeLessThan(50);
  });
  test('6S og strøm', () => {
    expect(f.summary.cells).toBe(6);
    expect(f.summary.maxCurrent!).toBeGreaterThan(20);
  });
  test('estimert attitude: nesa ned i fart', () => {
    expect(f.attitude.source).toBe('estimated');
    const g = f.gps!;
    let s = 0, n = 0;
    for (let k = 0; k < g.count; k++) if (g.speed[k] > 10) { s += interpAt(f.time, f.attitude.pitch, g.t[k]); n++; }
    expect(s / n).toBeLessThan(-5);
  });
  test('disarm-event finnes', () => {
    expect(f.events.some((e) => e.kind === 'disarm')).toBe(true);
  });
});

withLogs(has('bf-4.2.8_utengps_btfl_002.bbl'), 'Betaflight uten GPS', () => {
  const f = flight('bf-4.2.8_utengps_btfl_002.bbl');
  test('ingen GPS, men tydelig melding', () => {
    expect(f.gps).toBeNull();
    expect(f.gpsMessage).toMatch(/GPS/);
    expect(f.duration).toBeGreaterThan(130);
  });
});

withLogs(has('bf-4.2.8_utengps_44logger_btfl_all.bbl'), 'Mange logger i én fil', () => {
  test('44 logger', () => {
    expect(indexLogs(load('bf-4.2.8_utengps_44logger_btfl_all.bbl')).length).toBe(44);
  });
});

withLogs(has('bf-4.3.0_gpsfelt_utenhome_LOG00001.BFL'), 'GPS-felt uten posisjoner', () => {
  const f = flight('bf-4.3.0_gpsfelt_utenhome_LOG00001.BFL');
  test('melding om manglende fix', () => {
    expect(f.gps).toBeNull();
    expect(f.gpsMessage).toMatch(/fix/);
  });
});

withLogs(has('feil_odelagt_error-recovery.bbl'), 'Ødelagt logg', () => {
  test('krasjer ikke, teller ødelagte frames', () => {
    const data = load('feil_odelagt_error-recovery.bbl');
    const e = indexLogs(data)[0];
    const p = parseLog(data, e);
    expect(p.stats.corruptFrames).toBeGreaterThan(0);
  });
});

test('fil uten blackbox-header gir ingen logger', () => {
  expect(indexLogs(new TextEncoder().encode('hei dette er ikke en logg'))).toEqual([]);
});
