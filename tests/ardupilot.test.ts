import { describe, expect, test } from 'vitest';
import { withLogs } from './helpers/logs';
import { readFileSync, existsSync } from 'node:fs';
import { decodeDataflash, isDataflash } from '../src/parser/ardupilot/dataflash';
import { modernHeader, T } from './helpers/dfwriter';
import { apFirmware, indexArdupilot, modeName } from '../src/parser/ardupilot/meta';
import { buildArdupilotFlight } from '../src/model/ardupilotFlight';
import { findSeries } from '../src/model/sample';

const DIR = new URL('../../testlogger/', import.meta.url);
const load = (f: string) => new Uint8Array(readFileSync(new URL(f, DIR)));
const has = (f: string) => existsSync(new URL(f, DIR));
const AP = 'ardupilot-copter-3.3_sitl_log171.bin';

withLogs(has(AP), 'dataflash: ArduCopter 3.3 (gammelt format)', () => {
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

withLogs(has(AP), 'meta: ArduCopter 3.3', () => {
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

withLogs(has(AP), 'flight: ArduCopter 3.3', () => {
  const data = load(AP);
  const log = decodeDataflash(data);
  const entry = indexArdupilot(log, data.length)[0];
  const f = buildArdupilotFlight(log, entry, AP);
  test('grunndata', () => {
    expect(f.firmwareType).toBe('ardupilot');
    expect(f.craftKind).toBe('quad');
    expect(f.attitude.source).toBe('logged');
    expect(f.attitude.roll.length).toBe(f.time.length);
    for (let i = 1; i < f.time.length; i++) if (f.time[i] < f.time[i - 1]) throw new Error('tid går baklengs');
    expect(f.time[0]).toBe(0);
  });
  test('GPS-spor og hjem', () => {
    const g = f.gps!;
    expect(g.count).toBe(909); // alle GPS med fix i flyturvinduet (arm − 2 s → slutt)
    for (let k = 0; k < g.count; k++) {
      expect(Math.abs(g.lat[k] - -35.364)).toBeLessThan(0.05);
      expect(Math.abs(g.lon[k] - 149.165)).toBeLessThan(0.05);
    }
    expect(f.home!.lat).toBeCloseTo(-35.3623738, 6);
    expect(f.home!.lon).toBeCloseTo(149.1658453, 6);
    expect(f.home!.altMsl).toBeCloseTo(590.82, 1);
    expect(f.summary.maxAltRel!).toBeGreaterThan(9);
    expect(f.summary.maxAltRel!).toBeLessThan(13);
    expect(findSeries(f, 'gpsSpeed')).toBeTruthy();
  });
  test('batteri, gass og hendelser', () => {
    expect(findSeries(f, 'vbat')!.values[0]).toBeCloseTo(16.5, 0);
    expect(findSeries(f, 'throttle')).toBeTruthy();
    expect(findSeries(f, 'baroAlt')).toBeTruthy();
    expect(f.events.some((e) => e.kind === 'arm')).toBe(true);
    expect(f.events.some((e) => e.kind === 'mode' && e.label === 'LOITER')).toBe(true);
  });
});

describe('flight: syntetisk 4.x', () => {
  const build = (gpsRows: (number[])[]) => {
    const w = modernHeader();
    w.msg(T.EV, [1e6, 10]);
    for (let t = 1; t <= 20; t++) {
      w.msg(T.ATT, [t * 1e6, 0, 5, 0, -3, 0, 90, 0, 0, 0]);
      w.msg(T.BAT, [t * 1e6, 0, 16.8 - t * 0.01, 16.8, 10, t * 5, 0, 25, 0, 90]);
      w.msg(T.CTUN, [t * 1e6, 0.4, 0, 0.5, 0.4, 10, 10, 10, 0, 0, 0, 0]);
      w.msg(T.RSSI, [t * 1e6, 0.8, 95]);
    }
    for (const r of gpsRows) w.msg(T.GPS, r);
    w.msg(T.EV, [20e6, 11]);
    const log = decodeDataflash(w.bytes());
    return buildArdupilotFlight(log, indexArdupilot(log, 1)[0], 'syntetisk.bin');
  };
  test('uten fix: ingen rute, tydelig melding, resten finnes', () => {
    const rows = [];
    for (let t = 1; t <= 20; t++) rows.push([t * 1e6, 0, 1, 0, 0, 3, 9, 0, 0, 0, 0, 0, 0, 0, 0]);
    const f = build(rows);
    expect(f.gps).toBeNull();
    expect(f.gpsMessage).toMatch(/fix/i);
    expect(findSeries(f, 'vbat')).toBeTruthy();
  });
  test('følger GPS instans 0, enheter fra 4.x', () => {
    const rows = [];
    for (let t = 1; t <= 20; t++) {
      rows.push([t * 1e6, 0, 3, 0, 0, 14, 0.8, 59.9 + t * 1e-5, 10.75, 100 + t, 5, 0, 0, 0, 1]);
      rows.push([t * 1e6, 1, 3, 0, 0, 14, 0.8, 61.0, 12.0, 300, 5, 0, 0, 0, 1]);
    }
    const f = build(rows);
    const g = f.gps!;
    expect(g.count).toBe(20);
    for (let k = 0; k < g.count; k++) expect(g.lat[k]).toBeLessThan(60);
    expect(findSeries(f, 'throttle')!.values[0]).toBeCloseTo(50, 1);
    expect(findSeries(f, 'rssi')!.values[0]).toBeCloseTo(80, 1);
    expect(f.attitude.yaw[0]).toBeCloseTo(90, 1);
    expect(f.attitude.pitch[0]).toBeCloseTo(-3, 1);
    expect(f.summary.mAhUsed!).toBeGreaterThan(90);
    expect(f.events.some((e) => e.kind === 'disarm')).toBe(true);
  });
  test('startdato fra GPS-uke og -ms (minus 18 skuddsekunder)', () => {
    const rows = [];
    for (let t = 5; t <= 20; t++) rows.push([t * 1e6, 0, 3, 123456000 + (t - 5) * 1000, 2400, 14, 0.8, 59.9 + t * 1e-5, 10.75, 100, 5, 0, 0, 0, 1]);
    const f = build(rows);
    // f.t0 = første ATT = 1 s; GPS 5 s → 4 s før
    expect(f.startDatetime).toBe('2026-01-05T10:17:14.000Z');
  });
});

import { createDispatcher } from '../src/worker/dispatch';
describe('worker-dispatch', () => {
  test.runIf(has(AP))('åpner ArduPilot .bin uansett filnavn', () => {
    const d = createDispatcher();
    const r = d.open('LOG00012.BIN', load(AP));
    expect(r.kind).toBe('ardupilot');
    expect(r.entries.length).toBe(1);
    expect(d.parse(0).gps!.count).toBe(909);
    expect(d.open('omdøpt.txt', load(AP)).kind).toBe('ardupilot');
  });
  test.runIf(has('bf-4.2.9_gps_3flyturer_btfl_001.bbl'))('blackbox virker som før', () => {
    const d = createDispatcher();
    const r = d.open('btfl_001.bbl', load('bf-4.2.9_gps_3flyturer_btfl_001.bbl'));
    expect(r.kind).toBe('blackbox');
    expect(d.parse(0).firmwareType).toBe('betaflight');
  });
  test('ukjent fil gir feilmelding som nevner ArduPilot', () => {
    const d = createDispatcher();
    expect(() => d.open('tom.bin', new Uint8Array(1000))).toThrow(/ArduPilot/);
  });
});

import { isSupportedLogName } from '../src/ui/fileTypes';
describe('filvelger', () => {
  test('godtar ArduPilot .bin og de gamle typene', () => {
    for (const n of ['00000012.BIN', 'log.bin', 'btfl_001.bbl', 'LOG00004.TXT', 'a.BFL', 'x.csv']) expect(isSupportedLogName(n)).toBe(true);
    expect(isSupportedLogName('bilde.jpg')).toBe(false);
  });
});

import { DfWriter } from './helpers/dfwriter';
import { AP_MESSAGES } from '../src/model/ardupilotFlight';
describe('gjennomgangsfunn', () => {
  test('Plane: CTUN.ThO er allerede prosent', () => {
    const w = new DfWriter();
    w.fmt(130, 'MSG', 'QZ', ['TimeUS', 'Message'])
      .fmt(132, 'ATT', 'QccccCCCCB', ['TimeUS', 'DesRoll', 'Roll', 'DesPitch', 'Pitch', 'DesYaw', 'Yaw', 'ErrRP', 'ErrYaw', 'AEKF'])
      .fmt(138, 'CTUN', 'QccccffffBfi', ['TimeUS', 'NavRoll', 'Roll', 'NavPitch', 'Pitch', 'ThO', 'RdrOut', 'ThD', 'As', 'AsT', 'SAs', 'E2T']);
    w.msg(130, [0, 'ArduPlane V4.5.7 (abcdef12)']);
    for (let t = 1; t <= 5; t++) {
      w.msg(132, [t * 1e6, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      w.msg(138, [t * 1e6, 0, 0, 0, 0, 50, 0, 0, 15, 15, 0, 0]);
    }
    const log = decodeDataflash(w.bytes());
    const f = buildArdupilotFlight(log, indexArdupilot(log, 1)[0], 'fly.bin');
    expect(f.craftKind).toBe('plane');
    expect(findSeries(f, 'throttle')!.values[0]).toBeCloseTo(50, 1);
  });
  test('omdefinert FMT-type krasjer ikke', () => {
    const w = new DfWriter();
    w.fmt(150, 'XXX', 'QB', ['TimeUS', 'A']).msg(150, [1, 7]);
    w.fmt(150, 'YYY', 'QH', ['TimeUS', 'B']).msg(150, [2, 9]).msg(150, [3, 10]);
    const log = decodeDataflash(w.bytes());
    expect(log.messages.XXX.num.A[0]).toBe(7);
    expect(Array.from(log.messages.YYY.num.B)).toEqual([9, 10]);
  });
  test.runIf(has(AP))('dekoder bare meldingene appen trenger når det bes om', () => {
    const log = decodeDataflash(load(AP), { only: AP_MESSAGES });
    expect(log.messages.IMU).toBeUndefined();
    expect(log.messages.ATT.count).toBe(2383);
    expect(log.messages.GPS.count).toBe(1199);
  });
  test('utfylling (0xFF) på slutten er ikke korrupsjon', () => {
    const w = modernHeader();
    for (let t = 1; t <= 10; t++) w.msg(T.ATT, [t * 1e6, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const b = w.bytes();
    const padded = new Uint8Array(b.length + 4096).fill(0xff);
    padded.set(b);
    const log = decodeDataflash(padded);
    expect(log.messages.ATT.count).toBe(10);
    expect(log.stats.corruptBytes).toBe(0);
    expect(log.stats.truncated).toBe(false);
  });
});

describe('fly: servoutgang til rorkommando', () => {
  test('standardoppsett uten parametere, reversering og trim', async () => {
    const { servoChannel, servoCommand } = await import('../src/model/ardupilotFlight');
    const def = servoChannel({}, 19)!;
    expect(def.n).toBe(2); // ArduPlane default: elevator on output 2
    expect(servoCommand(1900, def)).toBeCloseTo(1);
    expect(servoCommand(1300, def)).toBeCloseTo(-0.5);
    const h = { SERVO1_FUNCTION: '4', SERVO1_TRIM: '1546', SERVO1_REVERSED: '1', SERVO2_FUNCTION: '21' };
    const ail = servoChannel(h, 4)!;
    expect(servoCommand(1546, ail)).toBe(0);
    expect(servoCommand(1100, ail)).toBeCloseTo(1); // reversed: low PWM = roll right
    expect(servoChannel(h, 19)).toBeNull(); // parameters present, no elevator output
    expect(servoCommand(0, ail)).toBe(0); // output off
  });
});
