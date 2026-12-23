/** Which 3D model/camera rules a craft uses: the log's own answer, or the user's choice remembered per craft. */
import type { Flight } from './flight';

export type CraftKind = Flight['craftKind'];

/**
 * Identifies the aircraft across logs: firmware + craft name, or vehicle type + system id for ArduPilot.
 * All unnamed Betaflight/INAV crafts share one key.
 */
export function craftKey(f: Pick<Flight, 'firmwareType' | 'firmwareRevision' | 'craftName' | 'headers'>): string {
  if (f.firmwareType === 'ardupilot') {
    const vehicle = /Ardu\w+/.exec(f.firmwareRevision)?.[0] ?? f.craftName;
    return `ardupilot|${vehicle}|${f.headers.SYSID_THISMAV ?? f.headers.MAV_SYSID ?? ''}`;
  }
  return `${f.firmwareType}|${f.craftName}`;
}

export function resolveCraftKind(f: Flight, overrides: Record<string, CraftKind>): CraftKind {
  return overrides[craftKey(f)] ?? f.craftKind;
}
