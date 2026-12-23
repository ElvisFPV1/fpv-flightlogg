/**
 * Flight modes from logged bit flags: which table a firmware version uses, the event list,
 * and one short OSD-style label for the mode the pilot was in at any time.
 */
import { versionAtLeast } from '../parser/parser';
import { BF_BOXES_2025_12, BF_BOXES_2026_6, BF_BOXES_3, BF_BOXES_4, IGNORED_BOXES, INAV_ACTIVE_MODES, INAV_BOXES } from './names';
import type { FlightEvent, FlightEventKind } from './flight';

/** The mode that applies from t (s) until the next entry */
export interface ModeChange {
  t: number;
  label: string;
}

export interface FlagSample {
  t: number;
  flags: number;
}

/** Switch names per bit for Betaflight's flightModeFlags / FLIGHT_MODE events */
export function bfBoxes(version: string): string[] {
  if (versionAtLeast(version, '2026.6.0')) return BF_BOXES_2026_6;
  if (versionAtLeast(version, '2025.12.0')) return BF_BOXES_2025_12;
  if (versionAtLeast(version, '4.0.0')) return BF_BOXES_4;
  return BF_BOXES_3;
}

/** Slow-frame field and bit names for INAV: 8.0+ logs the active modes, older versions only the switches */
export function inavModeField(slowNames: string[]): { field: string; names: string[] } {
  return slowNames.includes('activeFlightModeFlags')
    ? { field: 'activeFlightModeFlags', names: INAV_ACTIVE_MODES }
    : { field: 'flightModeFlags', names: INAV_BOXES };
}

// Highest priority first: what an OSD would show when several are on
const PRIORITY: [name: string, label: string][] = [
  ['FAILSAFE', 'FAILSAFE'],
  ['GPSRESCUE', 'RESCUE'],
  ['NAV RTH', 'RTH'],
  ['TURTLE', 'TURTLE'],
  ['FLIPOVERAFTERCRASH', 'TURTLE'],
  ['MANUAL', 'MANUAL'],
  ['PASSTHRU', 'PASSTHRU'],
  ['NAV LAUNCH', 'LAUNCH'],
  ['NAV FW AUTOLAND', 'AUTOLAND'],
  ['AUTOPILOT', 'AUTOPILOT'],
  ['NAV WP', 'WP'],
  ['NAV POSHOLD', 'POSHOLD'],
  ['POSHOLD', 'POSHOLD'],
  ['NAV COURSE HOLD', 'CRUISE'],
  ['NAV ALTHOLD', 'ALTHOLD'],
  ['ALTHOLD', 'ALTHOLD'],
  ['ANGLE', 'ANGLE'],
  ['ANGLEHOLD', 'ANGLEHOLD'],
  ['HORIZON', 'HORIZON'],
];

const bit = (flags: number, b: number) => ((flags >>> b) & 1) === 1;

/** One short label for a set of flags; ACRO when no other mode is on */
export function modeLabel(flags: number, names: string[]): string {
  for (const [name, label] of PRIORITY) {
    const b = names.indexOf(name);
    if (b >= 0 && b < 32 && bit(flags, b)) return label;
  }
  return 'ACRO';
}

/** Mode changes over time (consecutive equal labels merged) */
export function modeTrack(samples: FlagSample[], names: string[]): ModeChange[] {
  const out: ModeChange[] = [];
  for (const s of samples) {
    const label = modeLabel(s.flags, names);
    const last = out[out.length - 1];
    if (!last) out.push({ t: 0, label });
    else if (last.t === s.t) last.label = label;
    else if (last.label !== label) out.push({ t: s.t, label });
  }
  return out;
}

/**
 * INAV before 8.0 logs switches, not active modes. The launch switch is often left on or flipped in the air,
 * where it does nothing, so it only counts until it has been off once.
 */
export function withoutLateLaunch(samples: FlagSample[]): FlagSample[] {
  const launch = 1 << INAV_BOXES.indexOf('NAV LAUNCH');
  let used = false;
  return samples.map((s) => {
    if (!(s.flags & launch)) used = true;
    return used ? { ...s, flags: s.flags & ~launch } : s;
  });
}

/** "X på" / "X av" events for every interesting bit that changed between two samples */
export function modeEvents(prev: number, next: number, t: number, names: string[]): FlightEvent[] {
  const changed = (prev ^ next) >>> 0;
  const out: FlightEvent[] = [];
  for (let b = 0; b < Math.min(32, names.length); b++) {
    if (!bit(changed, b)) continue;
    const name = names[b];
    if (name === 'ARM' || IGNORED_BOXES.has(name)) continue;
    const on = bit(next, b);
    const kind: FlightEventKind = !on ? 'mode' : name === 'GPSRESCUE' || name === 'NAV RTH' ? 'rescue' : name === 'FAILSAFE' ? 'failsafe' : 'mode';
    out.push({ t, kind, label: `${name} ${on ? 'på' : 'av'}` });
  }
  return out;
}

/** Aircraft type INAV logs in stateFlags (same bits in 2.6–9.1), or null when unknown */
export function inavCraftKind(stateFlags: number): 'plane' | 'quad' | null {
  if (bit(stateFlags, 17)) return 'plane';
  if (bit(stateFlags, 18)) return 'quad';
  return null;
}

/** Label of the mode at time t, or null when the log has no mode information */
export function modeAt(modes: ModeChange[], t: number): string | null {
  let label: string | null = null;
  for (const m of modes) {
    if (m.t > t) break;
    label = m.label;
  }
  return label;
}

