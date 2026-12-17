export function fmtTime(s: number): string {
  if (!Number.isFinite(s)) return '–';
  const neg = s < 0;
  s = Math.abs(s);
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${neg ? '-' : ''}${m}:${sec.toFixed(1).padStart(4, '0')}`;
}

export function fmtNum(v: number | null | undefined, digits = 0, unit = ''): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${v.toFixed(digits)}${unit ? ' ' + unit : ''}`;
}

export function fmtDist(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return '–';
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(0)} m`;
}

export function fmtBytes(b: number): string {
  if (b > 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  if (b > 1e3) return `${(b / 1e3).toFixed(0)} kB`;
  return `${b} B`;
}

export function fmtDate(iso: string | null): string {
  if (!iso) return 'ukjent tidspunkt';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short' });
}

export const FW_NAMES: Record<string, string> = {
  betaflight: 'Betaflight',
  inav: 'INAV',
  emuflight: 'EmuFlight',
  rotorflight: 'Rotorflight',
  cleanflight: 'Cleanflight',
  ardupilot: 'ArduPilot',
  unknown: 'Ukjent',
};
