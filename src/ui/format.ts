/** Norwegian number formatting (decimal comma). Coordinates and exported files keep the decimal point. */
export const fixed = (v: number, digits: number) => v.toFixed(digits).replace('.', ',').replace(/^-(0(,0*)?)$/, '$1');

export function fmtTime(s: number, digits = 1): string {
  if (!Number.isFinite(s)) return '–';
  const neg = s < 0;
  // Round first, so 59.96 s becomes 1:00,0 and not 0:60,0
  const k = 10 ** digits;
  const total = Math.round(Math.abs(s) * k) / k;
  const m = Math.floor(total / 60);
  return `${neg && total > 0 ? '-' : ''}${m}:${fixed(total - m * 60, digits).padStart(digits ? 3 + digits : 2, '0')}`;
}

export function fmtNum(v: number | null | undefined, digits = 0, unit = ''): string {
  if (v == null || !Number.isFinite(v)) return '–';
  return `${fixed(v, digits)}${unit ? ' ' + unit : ''}`;
}

export function fmtDist(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return '–';
  return m >= 999.5 ? `${fixed(m / 1000, 2)} km` : `${fixed(m, 0)} m`;
}

export function fmtBytes(b: number): string {
  if (b > 1e6) return `${fixed(b / 1e6, 1)} MB`;
  if (b > 1e3) return `${fixed(b / 1e3, 0)} kB`;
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
