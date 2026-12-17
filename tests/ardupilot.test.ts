import { describe, expect, test } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { decodeDataflash, isDataflash } from '../src/parser/ardupilot/dataflash';
import { modernHeader, T } from './helpers/dfwriter';
import { apFirmware, indexArdupilot, modeName } from '../src/parser/ardupilot/meta';

const DIR = new URL('../../testlogger/', import.meta.url);
const load = (f: string) => new Uint8Array(readFileSync(new URL(f, DIR)));
const has = (f: string) => existsSync(new URL(f, DIR));
const AP = 'ardupilot-copter-3.3_sitl_log171.bin';

describe.runIf(has(AP))('dataflash: ArduCopter 3.3 (gammelt format)', () => {
  const data = load(AP);
  const log = decodeDataflash(data);
  test('gjenkjennes som DataFlash, blackbox gjør ikke', () => {
    expect(isDataflash(data)).toBe(true);
    if (has('inav-3.0.1_gps_berlin_LOG00004.TXT')) expect(isDataflash(load('inav-3.0.1_gps_berlin_LOG00004.TXT'))).toBe(false);
  });
  test('meldingsantall og tekst', () => {
    expect(log.messages.GPS.count).toBe(1199);
    expect(log.messages.ATT.count).toBe(2383);
    expect(log.messages.MSG.str.Message[0]).toBe('APM:Copter V3.3-dev (ae3192b8)');
  });
  test('skalering: koordinater og legacy CURR', () => {
    expect(log.messages.GPS.num.Lat[0]).toBeCloseTo(-35.3640332, 6);
    expect(log.messages.GPS.num.Lng[0]).toBeCloseTo(149.1647457, 6);
    expect(log.messages.CURR.num.Volt[0]).toBeCloseTo(16.54, 2);
    expect(log.messages.CURR.num.Curr[0]).toBeCloseTo(0.55, 2);
  });
  test('tid: TimeMS, GPS via T, og arvet tid for EV', () => {
    expect(log.messages.ATT.timeUs[0]).toBe(11478000);
    expect(log.messages.GPS.timeUs[0]).toBe(11737000);
    const ev = log.messages.EV.timeUs;
    expect(ev.length).toBe(5);
    for (let i = 0; i < ev.length; i++) {
      expect(ev[i]).toBeGreaterThan(0);
      if (i > 0) expect(ev[i]).toBeGreaterThanOrEqual(ev[i - 1]);
    }
  });
  test('avkuttet fil krasjer ikke', () => {
    const cut = decodeDataflash(data.slice(0, 1_000_003));
    expect(cut.stats.truncated).toBe(true);
    expect(cut.messages.GPS.count).toBeGreaterThan(300);
  });
  test('søppelbytes hoppes over', () => {
    const junk = new Uint8Array(data.length + 64);
    junk.set(data.subarray(0, 500_000));
    for (let i = 0; i < 64; i++) junk[500_000 + i] = (i * 37 + 11) & 0xff;
    junk.set(data.subarray(500_000), 500_064);
    const d = decodeDataflash(junk);
    expect(d.stats.corruptBytes).toBeGreaterThanOrEqual(64);
    expect(d.messages.GPS.count).toBeGreaterThanOrEqual(1190);
  });
});

describe('dataflash: syntetisk 4.x', () => {
  test('TimeUS, typeskalering og instansfelt', () => {
    const w = modernHeader();
    w.msg(T.GPS, [5_000_000, 0, 3, 0, 0, 14, 0.8, 59.9123456, 10.7543210, 123.45, 12.5, 270, 0, 0, 1]);
    w.msg(T.GPS, [5_000_000, 1, 3, 0, 0, 12, 0.9, 60.1, 11.1, 99, 1, 0, 0, 0, 1]);
    const log = decodeDataflash(w.bytes());
    const g = log.messages.GPS;
    expect(g.count).toBe(2);
    expect(g.timeUs[0]).toBe(5_000_000);
    expect(g.num.Lat[0]).toBeCloseTo(59.9123456, 6);
    expect(g.num.Alt[0]).toBeCloseTo(123.45, 2);
    expect(g.num.Spd[0]).toBeCloseTo(12.5, 4);
    expect(g.instance![0]).toBe(0);
    expect(g.instance![1]).toBe(1);
    expect(log.messages.MSG.str.Message[0]).toBe('ArduCopter V4.5.7 (2a3dc4b7)');
  });
});

describe.runIf(has(AP))('meta: ArduCopter 3.3', () => {
  const data = load(AP);
  const log = decodeDataflash(data);
  test('firmware og ramme', () => {
    expect(apFirmware(log)).toEqual({ vehicle: 'copter', version: '3.3.0', revision: 'APM:Copter V3.3-dev (ae3192b8)', frame: 'QUAD' });
  });
  test('arm uten disarm gir én flytur til slutten av loggen', () => {
    const e = indexArdupilot(log, data.length);
    expect(e.length).toBe(1);
    expect(e[0].firmwareType).toBe('ardupilot');
    expect(e[0].hasGpsFields).toBe(true);
    const lastAtt = log.messages.ATT.timeUs[log.messages.ATT.count - 1];
    expect(e[0].tEndUs).toBe(lastAtt);
    expect(e[0].tStartUs!).toBeLessThan(lastAtt);
    expect(e[0].tStartUs!).toBeGreaterThan(60e6);
  });
});

describe('meta: modusnavn og oppdeling', () => {
  test('modusnavn', () => {
    expect(modeName('copter', 5)).toBe('LOITER');
    expect(modeName('plane', 11)).toBe('RTL');
    expect(modeName('copter', 99)).toBe('Modus 99');
  });
  const synth = (arms: [number, number][]) => {
    const w = modernHeader();
    for (let t = 0; t <= 100; t++) w.msg(T.ATT, [t * 1e6, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const log = decodeDataflash(w.bytes());
    // EV messages written after ATT keep their own TimeUS
    const w2 = modernHeader();
    const events: [number, number][] = [];
    for (const [a, d] of arms) events.push([a, 10], [d, 11]);
    let k = 0;
    for (let t = 0; t <= 100; t++) {
      while (k < events.length && events[k][0] <= t) {
        w2.msg(T.EV, [events[k][0] * 1e6, events[k][1]]);
        k++;
      }
      w2.msg(T.ATT, [t * 1e6, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
    return arms.length ? decodeDataflash(w2.bytes()) : log;
  };
  test('to arm/disarm-par gir to flyturer med 2 s margin', () => {
    const e = indexArdupilot(synth([[10, 30], [50, 80]]), 1);
    expect(e.length).toBe(2);
    expect(e[0].tStartUs).toBe(8e6);
    expect(e[0].tEndUs).toBe(32e6);
    expect(e[1].tStartUs).toBe(48e6);
    expect(e[1].tEndUs).toBe(82e6);
    expect(e[0].craftName).toBe('QUAD/X');
    expect(e[0].firmwareVersion).toBe('4.5.7');
  });
  test('uten arm dekker én flytur hele loggen', () => {
    const e = indexArdupilot(synth([]), 1);
    expect(e.length).toBe(1);
    expect(e[0].tStartUs).toBe(0);
    expect(e[0].tEndUs).toBe(100e6);
  });
});
