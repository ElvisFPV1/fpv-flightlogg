import type { FlightEventKind } from '../model/flight';

/** Event colours shared by map, timeline and event list */
export const EVENT_COLORS: Record<FlightEventKind, string> = {
  arm: '#22c55e',
  disarm: '#ef4444',
  failsafe: '#f97316',
  'failsafe-end': '#fbbf24',
  mode: '#60a5fa',
  rescue: '#e879f9',
  resume: '#94a3b8',
  imu: '#f43f5e',
  end: '#ef4444',
};
