import { describe, expect, test } from 'vitest';
import { fmtDist, fmtNum, fmtTime } from '../src/ui/format';
import { craftKey, resolveCraftKind } from '../src/model/craftKind';
import type { Flight } from '../src/model/flight';

describe('formatering', () => {
  test('tid runder riktig over minuttgrensa', () => {
    expect(fmtTime(59.96)).toBe('1:00,0');
    expect(fmtTime(5.04)).toBe('0:05,0');
    expect(fmtTime(-0.01)).toBe('0:00,0');
    expect(fmtTime(-65.5)).toBe('-1:05,5');
    expect(fmtTime(125, 0)).toBe('2:05');
  });
  test('desimalkomma og enheter', () => {
    expect(fmtNum(16.456, 2, 'V')).toBe('16,46 V');
    expect(fmtNum(-0.2, 0, 'm')).toBe('0 m');
    expect(fmtNum(null)).toBe('–');
    expect(fmtDist(999.7)).toBe('1,00 km');
    expect(fmtDist(12.3)).toBe('12 m');
  });
});

describe('fartøyvalg', () => {
  const base = { craftKind: 'plane', firmwareRevision: '', headers: {} };
  test('huskes per fartøy og overstyrer gjetningen', () => {
    const a = { ...base, firmwareType: 'inav', craftName: 'Vinge' } as unknown as Flight;
    const b = { ...a, craftName: 'Annen' };
    expect(craftKey(a)).toBe('inav|Vinge');
    expect(resolveCraftKind(a, { 'inav|Vinge': 'quad' })).toBe('quad');
    expect(resolveCraftKind(b, { 'inav|Vinge': 'quad' })).toBe('plane');
  });
  test('ArduPilot skilles på system-id', () => {
    const f = { ...base, firmwareType: 'ardupilot', firmwareRevision: 'ArduPlane V4.6.3 (abc)', craftName: '', headers: { SYSID_THISMAV: '3' } } as unknown as Flight;
    expect(craftKey(f)).toBe('ardupilot|ArduPlane|3');
  });
});
