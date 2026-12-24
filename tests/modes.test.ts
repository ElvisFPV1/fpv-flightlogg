import { describe, expect, test } from 'vitest';
import { withLogs } from './helpers/logs';
import { existsSync, readFileSync } from 'node:fs';
import { bfBoxes, inavCraftKind, inavModeField, modeAt, modeEvents, modeLabel, modeTrack, withoutLateLaunch } from '../src/model/modes';
import { BF_FAILSAFE_PHASES, INAV_ACTIVE_MODES, INAV_BOXES } from '../src/model/names';
import { buildFlight } from '../src/model/flight';
import { EVENT, indexLogs, parseLog, type LogIndexEntry, type ParsedLog } from '../src/parser/parser';
import { GrowableFrames } from '../src/parser/frames';

const on = (names: string[], ...modes: string[]) => modes.reduce((f, m) => f | (1 << names.indexOf(m)), 0) >>> 0;

describe('bittabeller mot boxId_e i firmware', () => {
  test('Betaflight 4.0–4.5: GPSRESCUE er bit 7, FAILSAFE bit 6', () => {
    for (const v of ['4.0.6', '4.2.9', '4.4.3', '4.5.1']) {
      expect(bfBoxes(v)[7]).toBe('GPSRESCUE');
      expect(bfBoxes(v)[6]).toBe('FAILSAFE');
      expect(bfBoxes(v)[20]).toBe('AIRMODE');
      expect(bfBoxes(v)[27]).toBe('FLIPOVERAFTERCRASH');
      expect(bfBoxes(v).length).toBe(32);
    }
  });
  test('Betaflight 2025.12 og 2026.6 har egne plasser', () => {
    expect(bfBoxes('2025.12.1').slice(4, 12)).toEqual(['ALTHOLD', 'HEADFREE', 'CHIRP', 'PASSTHRU', 'FAILSAFE', 'POSHOLD', 'GPSRESCUE', 'ANTIGRAVITY']);
    expect(bfBoxes('2025.12.1')[23]).toBe('AIRMODE');
    expect(bfBoxes('2025.12.1')[31]).toBe('PREARM');
    expect(bfBoxes('2026.6.2')[11]).toBe('AUTOPILOT');
    expect(bfBoxes('2026.6.2')[12]).toBe('ANTIGRAVITY');
    expect(bfBoxes('2026.6.2')[24]).toBe('AIRMODE');
    expect(bfBoxes('2026.6.2')[31]).toBe('FLIPOVERAFTERCRASH');
  });
  test('Betaflight failsafe-fase 5 er signal tilbake, 6 er GPS rescue', () => {
    expect(BF_FAILSAFE_PHASES[5]).toBe('RX_LOSS_RECOVERED');
    expect(BF_FAILSAFE_PHASES[6]).toBe('GPS_RESCUE');
  });
  test('INAV: brytere før 8.0, aktive moduser fra 8.0', () => {
    expect(INAV_BOXES[8]).toBe('NAV RTH');
    expect(INAV_BOXES[18]).toBe('FAILSAFE');
    expect(INAV_BOXES.length).toBe(32);
    expect(INAV_ACTIVE_MODES[4]).toBe('NAV RTH');
    expect(INAV_ACTIVE_MODES[9]).toBe('FAILSAFE');
    expect(inavModeField(['flightModeFlags']).names).toBe(INAV_BOXES);
    expect(inavModeField(['flightModeFlags', 'activeFlightModeFlags'])).toEqual({ field: 'activeFlightModeFlags', names: INAV_ACTIVE_MODES });
    expect(inavCraftKind(1 << 17)).toBe('plane');
    expect(inavCraftKind(1 << 18)).toBe('quad');
    expect(inavCraftKind(0)).toBeNull();
  });
});

describe('modus over tid', () => {
  test('viktigste modus vinner, ACRO når ingen er på', () => {
    const b = bfBoxes('4.5.1');
    expect(modeLabel(on(b, 'ARM', 'AIRMODE'), b)).toBe('ACRO');
    expect(modeLabel(on(b, 'ARM', 'ANGLE', 'GPSRESCUE'), b)).toBe('RESCUE');
    expect(modeLabel(on(b, 'ANGLE', 'GPSRESCUE', 'FAILSAFE'), b)).toBe('FAILSAFE');
  });
  test('modeTrack slår sammen like, modeAt slår opp', () => {
    const m = modeTrack([{ t: 0, flags: 1 }, { t: 3, flags: 1 }, { t: 5, flags: on(INAV_BOXES, 'NAV RTH') }], INAV_BOXES);
    expect(m).toEqual([{ t: 0, label: 'ACRO' }, { t: 5, label: 'RTH' }]);
    expect(modeAt(m, 4.9)).toBe('ACRO');
    expect(modeAt(m, 5)).toBe('RTH');
    expect(modeAt([], 5)).toBeNull();
  });
  test('launch-bryter i lufta regnes ikke som modus', () => {
    const l = on(INAV_BOXES, 'NAV LAUNCH');
    const m = modeTrack(withoutLateLaunch([{ t: 0, flags: l }, { t: 10, flags: 0 }, { t: 50, flags: l }]), INAV_BOXES);
    expect(m.map((x) => x.label)).toEqual(['LAUNCH', 'ACRO']);
  });
  test('hendelser: rescue og failsafe får egen type, uinteressante brytere utelates', () => {
    const b = bfBoxes('2026.6.2');
    const e = modeEvents(1, on(b, 'ARM', 'GPSRESCUE', 'BEEPER', 'FAILSAFE'), 12, b);
    expect(e.map((x) => [x.kind, x.label])).toEqual([['failsafe', 'FAILSAFE på'], ['rescue', 'GPSRESCUE på']]);
  });
});

/** Minimal decoded log, enough for buildFlight */
function fakeLog(over: Partial<ParsedLog>): ParsedLog {
  const main = new GrowableFrames(['loopIteration', 'time', 'eRPM[0]', 'vbatLatest', 'amperageLatest'], 1);
  for (let i = 0; i <= 100; i++) main.push([i, 1_000_000 + i * 100_000, 700, 1600, 1000]);
  const gps = new GrowableFrames(['time', 'GPS_numSat', 'GPS_coord[0]', 'GPS_coord[1]', 'GPS_altitude', 'GPS_speed', 'GPS_ground_course'], 0);
  for (let i = 0; i <= 100; i++) gps.push([1_000_000 + i * 100_000, 15, 600000000 + i * 500, 100000000, 1500 + i, 2000, 0]);
  const def = (names: string[]) => ({ names, signed: [], predictor: [], encoding: [], count: names.length, index: {} });
  return {
    headers: { motor_poles: '14' }, firmwareType: 'betaflight', firmwareVersion: '2026.6.2', firmwareRevision: 'Betaflight 2026.6.2', craftName: '', logStartDatetime: null,
    dataVersion: 2, frameDefs: { G: def(gps.names) }, main, gps, homes: [{ time: 0, lat: 600000000, lon: 100000000, alt: 1200 }], slow: null, events: [],
    stats: { corruptFrames: 0, validMainFrames: 101, desyncFrames: 0, totalBytes: 0, truncated: false, corruptAt: [] }, ...over,
  };
}
const entry = { index: 0 } as LogIndexEntry;

describe('Betaflight 2026.6', () => {
  test('hjemhøyde, RPM, forbruk per km og modus', () => {
    const b = bfBoxes('2026.6.2');
    const f = buildFlight(fakeLog({ events: [{ time: 5_000_000, type: EVENT.FLIGHT_MODE, data: { lastFlags: 1, newFlags: on(b, 'ARM', 'GPSRESCUE') } }] }), entry, 'x.bbl');
    expect(f.home!.altMsl).toBeCloseTo(120, 5); // logged home, not the first fix (150 m)
    expect(f.gps!.altRel[0]).toBeCloseTo(30, 3);
    expect(f.series.find((s) => s.key === 'rpm0')!.values[0]).toBeCloseTo(10000, 0); // 70 000 eRPM / 7 pole pairs
    expect(f.modes).toEqual([{ t: 0, label: 'ACRO' }, { t: 4, label: 'RESCUE' }]);
    expect(f.events.some((e) => e.kind === 'rescue' && e.t === 4)).toBe(true);
    // 10 A for 10 s = 27.8 mAh over 556 m, at 16 V
    expect(f.summary.mAhPerKm).toBeCloseTo(50, 0);
    expect(f.summary.energyWh).toBeCloseTo(0.444, 2);
    expect(f.summary.avgCurrent).toBeCloseTo(10, 1);
  });
});

describe('blackbox_high_resolution', () => {
  test('gyro, setpoint og gass i tideler skaleres ned', () => {
    const names = ['loopIteration', 'time', 'rcCommand[3]', 'gyroADC[0]', 'gyroUnfilt[0]', 'setpoint[0]'];
    const main = new GrowableFrames(names, 1);
    for (let i = 0; i < 10; i++) main.push([i, 1_000_000 + i * 1000, 15000, 1234, 1300, 2000]);
    const get = (hr: string) => {
      const f = buildFlight(fakeLog({ main, headers: { blackbox_high_resolution: hr } }), entry, 'x');
      return ['throttle', 'gyro0', 'gyroUnfilt0', 'setpoint0'].map((k) => Math.round(f.series.find((s) => s.key === k)!.values[0] * 10) / 10);
    };
    expect(get('1')).toEqual([50, 123.4, 130, 200]);
    expect(get('0')).toEqual([1400, 1234, 1300, 2000]);
  });
});

const berlin = new URL('../../testlogger/inav-3.0.1_gps_berlin_LOG00004.TXT', import.meta.url);
withLogs(existsSync(berlin), 'INAV 3.0.1: ekte flytur', () => {
  test('RTH, MANUAL og fly gjenkjennes riktig', () => {
    const data = new Uint8Array(readFileSync(berlin));
    const e = indexLogs(data)[0];
    const f = buildFlight(parseLog(data, e), e, 'b');
    expect(f.craftKind).toBe('plane');
    expect(f.modes[0].label).toBe('LAUNCH');
    expect(modeAt(f.modes, 66)).toBe('MANUAL');
    expect(modeAt(f.modes, 130)).toBe('RTH');
    expect(modeAt(f.modes, 320)).toBe('ANGLE'); // the launch switch is on, but not a mode in the air
    expect(f.events.filter((x) => x.kind === 'rescue').map((x) => Math.round(x.t))).toEqual([130]);
    expect(f.warnings.join()).not.toContain('22749');
  });
});
