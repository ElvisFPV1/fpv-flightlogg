/**
 * ArduPilot vehicle/firmware detection, flight-mode names and flight splitting.
 * Mode tables from UAV Log Viewer src/tools/parsers/modeMaps.js (GPL-3.0);
 * event and error codes from ArduPilot libraries/AP_Logger/AP_Logger.h.
 */
import type { DfLog } from './dataflash';
import type { LogIndexEntry } from '../parser';

export type ApVehicle = 'copter' | 'plane' | 'rover' | 'heli' | 'sub' | 'unknown';

export const EV = { ARMED: 10, DISARMED: 11, AUTO_ARMED: 15, LAND_COMPLETE: 18, SET_HOME: 25, NOT_LANDED: 28 } as const;

export const FAILSAFE_SUBSYS: Record<number, string> = {
  5: 'Radio',
  6: 'Batteri',
  7: 'GPS',
  8: 'GCS',
  9: 'Fence',
  17: 'EKF/INAV',
  20: 'ADSB',
  23: 'Terreng',
  26: 'Sensorer',
  27: 'Lekkasje',
  29: 'Vibrasjon',
  31: 'Dead reckoning',
};

const COPTER: Record<number, string> = {
  0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED', 5: 'LOITER', 6: 'RTL', 7: 'CIRCLE', 9: 'LAND', 11: 'DRIFT',
  13: 'SPORT', 14: 'FLIP', 15: 'AUTOTUNE', 16: 'POSHOLD', 17: 'BRAKE', 18: 'THROW', 19: 'AVOID_ADSB', 20: 'GUIDED_NOGPS',
  21: 'SMART_RTL', 22: 'FLOWHOLD', 23: 'FOLLOW', 24: 'ZIGZAG', 25: 'SYSTEMID', 26: 'AUTOROTATE', 27: 'AUTO_RTL', 28: 'TURTLE',
};
const PLANE: Record<number, string> = {
  0: 'MANUAL', 1: 'CIRCLE', 2: 'STABILIZE', 3: 'TRAINING', 4: 'ACRO', 5: 'FBWA', 6: 'FBWB', 7: 'CRUISE', 8: 'AUTOTUNE', 10: 'AUTO',
  11: 'RTL', 12: 'LOITER', 13: 'TAKEOFF', 14: 'AVOID_ADSB', 15: 'GUIDED', 16: 'INITIALISING', 17: 'QSTABILIZE', 18: 'QHOVER',
  19: 'QLOITER', 20: 'QLAND', 21: 'QRTL', 22: 'QAUTOTUNE', 23: 'QACRO', 24: 'THERMAL', 25: 'LOITER_ALT_QLAND', 26: 'AUTOLAND', 27: 'GLIDE',
};
const ROVER: Record<number, string> = {
  0: 'MANUAL', 1: 'ACRO', 3: 'STEERING', 4: 'HOLD', 5: 'LOITER', 6: 'FOLLOW', 7: 'SIMPLE', 8: 'DOCK', 9: 'CIRCLE', 10: 'AUTO',
  11: 'RTL', 12: 'SMART_RTL', 15: 'GUIDED', 16: 'INITIALISING',
};
const SUB: Record<number, string> = {
  0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED', 7: 'CIRCLE', 9: 'SURFACE', 16: 'POSHOLD', 19: 'MANUAL', 20: 'MOTOR_DETECT',
};

export function modeName(vehicle: ApVehicle, modeNum: number): string {
  const table = vehicle === 'plane' ? PLANE : vehicle === 'rover' ? ROVER : vehicle === 'sub' ? SUB : COPTER;
  return table[modeNum] ?? `Modus ${modeNum}`;
}

const VEHICLE: Record<string, ApVehicle> = { copter: 'copter', plane: 'plane', rover: 'rover', sub: 'sub', heli: 'heli' };

export function apFirmware(log: DfLog): { vehicle: ApVehicle; version: string; revision: string; frame: string | null } {
  const texts = log.messages.MSG?.str.Message ?? [];
  let vehicle: ApVehicle = 'unknown';
  let version = '0.0.0';
  let revision = '';
  let frame: string | null = null;
  for (const t of texts) {
    const m = /^(?:APM:|Ardu)(Copter|Plane|Rover|Sub|Heli)\S*\s+V(\d+)\.(\d+)(?:\.(\d+))?/i.exec(t);
    if (m && !revision) {
      vehicle = VEHICLE[m[1].toLowerCase()] ?? 'unknown';
      version = `${m[2]}.${m[3]}.${m[4] ?? '0'}`;
      revision = t;
      if (/heli/i.test(t)) vehicle = 'heli';
    }
    const f = /^Frame:\s*(.+)$/.exec(t);
    if (f && frame == null) frame = f[1].trim();
  }
  return { vehicle, version, revision, frame };
}

/** Main time base of a log: ATT if present, else all timestamped messages */
export function logTimeRange(log: DfLog): [number, number] {
  const att = log.messages.ATT;
  if (att && att.count > 0) return [att.timeUs[0], att.timeUs[att.count - 1]];
  let lo = Infinity;
  let hi = -Infinity;
  for (const m of Object.values(log.messages)) {
    for (let i = 0; i < m.count; i++) {
      const t = m.timeUs[i];
      if (t > 0 && t < lo) lo = t;
      if (t > hi) hi = t;
    }
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0];
}

const MARGIN_US = 2e6;

export function indexArdupilot(log: DfLog, totalBytes: number): LogIndexEntry[] {
  const fw = apFirmware(log);
  const [lo, hi] = logTimeRange(log);
  const ranges: [number, number][] = [];
  const ev = log.messages.EV;
  if (ev) {
    let armAt: number | null = null;
    for (let i = 0; i < ev.count; i++) {
      const id = ev.num.Id[i];
      const t = ev.timeUs[i];
      if (id === EV.ARMED && armAt == null) armAt = t;
      else if (id === EV.DISARMED && armAt != null) {
        ranges.push([armAt, t]);
        armAt = null;
      }
    }
    if (armAt != null) ranges.push([armAt, hi]);
  }
  const spans = ranges.length
    ? ranges.map(([a, d]) => [Math.max(lo, a - MARGIN_US), Math.min(hi, d + MARGIN_US)] as [number, number])
    : [[lo, hi] as [number, number]];
  const hasGps = (log.messages.GPS?.count ?? 0) > 0;
  return spans.map(([s, e], index) => ({
    index,
    start: 0,
    end: 0,
    bytes: totalBytes,
    firmwareRevision: fw.revision,
    firmwareType: 'ardupilot' as const,
    firmwareVersion: fw.version,
    craftName: fw.frame ?? '',
    logStartDatetime: null,
    hasGpsFields: hasGps,
    tStartUs: s,
    tEndUs: e,
    vehicle: fw.vehicle,
  }));
}
