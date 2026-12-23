import { describe, expect, test } from 'vitest';
import { withLogs } from './helpers/logs';
import { existsSync, readFileSync } from 'node:fs';
import { decodeTlog, isRawMavlink, isTlog, readTlog } from '../src/parser/mavlink/tlog';
import { isDataflash } from '../src/parser/ardupilot/dataflash';
import { createDispatcher } from '../src/worker/dispatch';
import { findSeries } from '../src/model/sample';
import { TlogWriter } from './helpers/tlogwriter';

const DIR = new URL('../../testlogger/', import.meta.url);
const has = (f: string) => existsSync(new URL(f, DIR));
const load = (f: string) => new Uint8Array(readFileSync(new URL(f, DIR)));

const T0 = Date.UTC(2026, 5, 10, 8, 0, 0) * 1000; // µs
const PLANE = 1;
const ARMED = 128;

/** A short plane flight: disarmed 2 s, armed 10 s (FBWA→RTL), disarmed 2 s, at 5 Hz */
function synthFlight(v2: boolean, raw = false) {
  // raw: vehicle booted 60 s before T0
  const w = new TlogWriter(v2, raw ? { bootUs: T0 - 60e6 } : null);
  const gcs = (t: number) => w.add(t, 'HEARTBEAT', { type: 6, autopilot: 8 }, 255, 190);
  w.add(T0, 'STATUSTEXT', { severity: 6, text: 'ArduPlane V4.6.3 (3fc7011a)' });
  w.add(T0, 'HOME_POSITION', { latitude: 611832796, longitude: 114641167, altitude: 271770 });
  for (let k = 0; k <= 70; k++) {
    const s = k / 5;
    const t = T0 + s * 1e6;
    const armed = s >= 2 && s < 12;
    if (k % 5 === 0) {
      // raw logs often start before the vehicle has GPS time
      if (raw) w.add(t, 'SYSTEM_TIME', { time_unix_usec: s < 1 ? 0 : t });
      w.add(t, 'HEARTBEAT', { type: PLANE, autopilot: 3, base_mode: armed ? ARMED : 0, custom_mode: s >= 8 ? 11 : 5 });
      gcs(t);
    }
    // Fake GCS-side position: must be ignored
    w.add(t, 'GLOBAL_POSITION_INT', { lat: 0, lon: 0 }, 255, 190);
    w.add(t, 'ATTITUDE', { roll: 0.1, pitch: -0.05, yaw: -Math.PI / 2 });
    w.add(t, 'GPS_RAW_INT', { fix_type: 3, satellites_visible: 14 });
    const north = armed ? (s - 2) * 20 : 0; // 20 m/s north while armed
    w.add(t, 'GLOBAL_POSITION_INT', {
      lat: Math.round(611832796 + (north / 111_320) * 1e7),
      lon: 114641167,
      alt: 271770 + (armed ? Math.round((s - 2) * 10_000) : 0),
      relative_alt: 0,
      vx: armed ? 2000 : 0,
      vy: 0,
    });
    w.add(t, 'VFR_HUD', { throttle: armed ? 60 : 0, groundspeed: armed ? 20 : 0 });
    w.add(t, 'BATTERY_STATUS', { id: 0, voltages: [24800 - k * 10, 65535, 65535, 65535, 65535, 65535, 65535, 65535, 65535, 65535], current_battery: 1500, current_consumed: k * 3 });
    w.add(t, 'RC_CHANNELS', { chan1_raw: 1500, chan2_raw: 1500, chan3_raw: 1700, chan4_raw: 1500, rssi: 200 });
    w.add(t, 'SERVO_OUTPUT_RAW', { servo1_raw: 1500, servo3_raw: armed ? 1600 : 1000 });
  }
  return w.bytes();
}

describe('tlog: syntetisk', () => {
  for (const v2 of [false, true]) {
    test(`MAVLink ${v2 ? 'v2' : 'v1'}: gjenkjenning og flytur`, () => {
      const data = synthFlight(v2);
      expect(isTlog(data)).toBe(true);
      expect(isDataflash(data)).toBe(false);

      const log = decodeTlog(data);
      expect(log.stats.corruptBytes).toBe(0);
      expect(log.messages.ATT.num.Yaw[0]).toBeCloseTo(270, 3);
      expect(log.messages.ATT.num.Roll[0]).toBeCloseTo(5.7296, 3);
      expect(log.messages.GPS.count).toBe(71); // GCS positions ignored
      expect(log.messages.EV.num.Id[0]).toBe(10);

      const d = createDispatcher();
      const { entries, kind } = d.open(v2 ? 'syntetisk-v2.tlog' : 'syntetisk.tlog', data);
      expect(kind).toBe('ardupilot');
      expect(entries.length).toBe(1);
      const f = d.parse(0);
      expect(f.craftKind).toBe('plane');
      expect(f.firmwareVersion).toBe('4.6.3');
      expect(f.startDatetime?.startsWith('2026-06-10T08:00')).toBe(true);
      expect(f.home?.lat).toBeCloseTo(61.1832796, 6);
      expect(f.home?.altMsl).toBeCloseTo(271.77, 2);
      expect(f.gps!.count).toBeGreaterThan(50);
      expect(f.summary.maxAltRel).toBeCloseTo(100, -1);
      expect(f.summary.maxDistHome).toBeGreaterThan(190);
      expect(findSeries(f, 'throttle')!.values.some((v) => v === 60)).toBe(true); // plane: already percent
      expect(findSeries(f, 'vbat')!.values[0]).toBeGreaterThan(24);
      expect(f.summary.mAhUsed).toBeGreaterThan(0);
      expect(findSeries(f, 'rssi')!.values[0]).toBeCloseTo(78.7, 0);
      const labels = f.events.map((e) => e.label);
      expect(labels).toContain('Arm');
      expect(labels).toContain('Disarm');
      expect(labels).toContain('FBWA');
      expect(f.events.find((e) => e.label === 'RTL')?.kind).toBe('rescue');
    });
  }

  test('ødelagt CRC og søppel hoppes over, avkuttet hale', () => {
    const w = new TlogWriter();
    w.add(T0, 'ATTITUDE', { roll: 0 });
    w.add(T0 + 1e5, 'ATTITUDE', { roll: 1 }, 1, 1, { badCrc: true });
    w.add(T0 + 2e5, 'ATTITUDE', { roll: 0.5 });
    const good = w.bytes();
    const junk = new Uint8Array(good.length + 20);
    junk.set(good);
    junk.set([1, 2, 3, 0xfe, 9, 9, 9, 9, 0xfd, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], good.length);
    let n = 0;
    const st = readTlog(junk, (p) => {
      n++;
      expect(p.name).toBe('ATTITUDE');
    });
    expect(n).toBe(2);
    expect(st.corruptBytes).toBeGreaterThan(0);
    const cut = readTlog(good.slice(0, good.length - 5), () => {});
    expect(cut.truncated).toBe(true);
  });

  for (const v2 of [false, true]) {
    test(`rå MAVLink ${v2 ? 'v2' : 'v1'} uten tidsprefiks (.rlog / .bin fra bakkestasjon)`, () => {
      const data = synthFlight(v2, true);
      expect(isTlog(data)).toBe(false);
      expect(isDataflash(data)).toBe(false);
      expect(isRawMavlink(data)).toBe(true);

      const d = createDispatcher();
      const { entries, kind } = d.open(v2 ? 'telemetri.bin' : 'telemetri.rlog', data);
      expect(kind).toBe('ardupilot');
      expect(entries.length).toBe(1);
      const f = d.parse(0);
      expect(f.craftKind).toBe('plane');
      // wall clock from SYSTEM_TIME, flight time from the vehicle clock (time_boot_ms)
      expect(f.startDatetime?.startsWith('2026-06-10T08:00')).toBe(true);
      const ref = createDispatcher();
      ref.open('ref.tlog', synthFlight(v2));
      expect(f.duration).toBeCloseTo(ref.parse(0).duration, 1);
      expect(f.gps!.count).toBeGreaterThan(40);
      expect(f.summary.maxDistHome).toBeGreaterThan(190);
      expect(f.events.map((e) => e.label)).toContain('Disarm');
    });
  }

  test('rå MAVLink uten SYSTEM_TIME-klokke: flytur uten dato', () => {
    const w = new TlogWriter(true, { bootUs: 0 });
    for (let k = 0; k < 50; k++) {
      const t = 5e6 + k * 2e5;
      if (k % 5 === 0) w.add(t, 'HEARTBEAT', { type: PLANE, autopilot: 3, base_mode: k > 5 && k < 45 ? ARMED : 0 });
      w.add(t, 'ATTITUDE', { roll: 0 });
      w.add(t, 'GLOBAL_POSITION_INT', { lat: 611832796 + k * 100, lon: 114641167, alt: 271770 });
    }
    const d = createDispatcher();
    const { entries } = d.open('rå.bin', w.bytes());
    expect(entries.length).toBe(1);
    const f = d.parse(0);
    expect(f.startDatetime).toBeNull();
    expect(f.duration).toBeGreaterThan(7);
  });

  test('blackbox-tekst og tom fil er ikke tlog', () => {
    expect(isRawMavlink(new TextEncoder().encode('H Product:Blackbox flight data recorder by Nicholas Sherlock\n'))).toBe(false);
    expect(isRawMavlink(new Uint8Array(0))).toBe(false);
    expect(isTlog(new TextEncoder().encode('H Product:Blackbox flight data recorder by Nicholas Sherlock\n'))).toBe(false);
    expect(isTlog(new Uint8Array(0))).toBe(false);
  });
});

const REAL = 'ardupilot-plane-4.6.3.tlog';
withLogs(has(REAL), 'tlog: ekte ArduPlane 4.6.3 (Mission Planner)', () => {
  const d = createDispatcher();
  const entries = has(REAL) ? d.open(REAL, load(REAL)).entries : [];
  test('tre flyturer etter arm/disarm', () => {
    expect(entries.length).toBe(3);
  });
  test('lengste flytur har GPS-rute, hjem og fornuftige tall', () => {
    const f = d.parse(1);
    expect(f.craftKind).toBe('plane');
    expect(f.firmwareVersion).toBe('4.6.3');
    expect(f.gps).not.toBeNull();
    expect(f.gps!.count).toBeGreaterThan(900);
    expect(f.home!.lat).toBeCloseTo(61.18, 1);
    expect(f.home!.lon).toBeCloseTo(11.46, 1);
    expect(f.summary.maxAltRel).toBeGreaterThan(50);
    expect(f.summary.maxAltRel).toBeLessThan(320);
    expect(f.summary.maxSpeed).toBeLessThan(40);
    expect(f.duration).toBeGreaterThan(500);
    expect(f.summary.mAhUsed).toBeGreaterThan(600);
    expect(f.summary.mAhUsed).toBeLessThan(850);
    expect(f.events.some((e) => e.kind === 'arm')).toBe(true);
    expect(f.startDatetime?.startsWith('2026-06-10')).toBe(true);
  });
});

withLogs(has(REAL), 'fly: rorutslag fra servoutganger', () => {
  const corr = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    const n = Math.min(a.length, b.length);
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return sab / Math.sqrt(saa * sbb);
  };
  test('følger SERVOn_FUNCTION/REVERSED og har fysisk riktig fortegn', () => {
    const d = createDispatcher();
    d.open(REAL, load(REAL));
    const f = d.parse(1);
    const ail = findSeries(f, 'ctrlAileron')!.values;
    const ele = findSeries(f, 'ctrlElevator')!.values;
    const rud = findSeries(f, 'ctrlRudder')!.values;
    // Roll/pitch rate, compared ~0.3 s after the command
    const n = f.time.length;
    const k = Math.round(0.3 / (f.duration / n));
    const rate = (x: Float32Array) => Float32Array.from(x, (v, i) => (i ? (v - x[i - 1]) / (f.time[i] - f.time[i - 1] || 1) : 0)).slice(k);
    expect(corr(ail, rate(f.attitude.roll))).toBeGreaterThan(0.25); // + = roll right
    expect(corr(ele, rate(f.attitude.pitch))).toBeGreaterThan(0.15); // + = pitch up
    expect(corr(rud, ail)).toBeGreaterThan(0.05); // KFF_RDDRMIX: rudder follows aileron
    for (const v of [ail, ele, rud]) expect(Math.max(...v.map(Math.abs))).toBeLessThanOrEqual(100);
  });
});

// Same flying session as REAL, saved as a raw MAVLink stream (no time prefix) with a .bin name
const RAW = 'ardupilot-plane-4.6.3-raa-mavlink.bin';
withLogs(has(RAW) && has(REAL), 'rå MAVLink: ekte ArduPlane 4.6.3 (samme økt som tlog)', () => {
  const d = createDispatcher();
  const ready = has(RAW) && has(REAL);
  const { entries, kind } = ready ? d.open(RAW, load(RAW)) : { entries: [], kind: null };
  const t = createDispatcher();
  if (ready) t.open(REAL, load(REAL));
  test('gjenkjennes og deles i de samme tre flyturene', () => {
    expect(kind).toBe('ardupilot');
    expect(entries.length).toBe(3);
  });
  test('lengste flytur stemmer med tlog-en', () => {
    const f = d.parse(1);
    const ref = t.parse(1);
    expect(f.craftKind).toBe('plane');
    expect(f.firmwareVersion).toBe('4.6.3');
    expect(f.gps!.count).toBeGreaterThan(900);
    expect(f.duration).toBeCloseTo(ref.duration, -1); // vehicle clock vs receive time: within ~5 s
    expect(f.summary.distance).toBeGreaterThan(ref.summary.distance! * 0.97);
    expect(f.summary.distance).toBeLessThan(ref.summary.distance! * 1.03);
    expect(f.summary.maxAltRel).toBeCloseTo(ref.summary.maxAltRel!, 0);
    expect(f.summary.mAhUsed).toBeCloseTo(ref.summary.mAhUsed!, -1);
    expect(f.home!.lat).toBeCloseTo(ref.home!.lat, 4);
    // wall clock from SYSTEM_TIME: within a few seconds of the tlog's receive time
    expect(Math.abs(Date.parse(f.startDatetime!) - Date.parse(ref.startDatetime!))).toBeLessThan(5000);
  });
});
