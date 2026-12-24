/** Figures and remarks worked out from a whole flight. Pure functions, no UI. */
import type { Flight } from '../model/flight';
import { interpAt, lowerIndex } from '../model/math';
import { findSeries } from '../model/sample';
import { fmtDist, fmtNum } from '../ui/format';

/* ---- Records ---- */

/** Times (s) of the figures in the summary, so they can be jumped to */
export interface RecordTimes {
  maxSpeed?: number;
  maxAlt?: number;
  maxDist?: number;
  minVoltage?: number;
  maxCurrent?: number;
}

export function argBest(values: ArrayLike<number>, better: (a: number, b: number) => boolean, ok: (v: number) => boolean = () => true): number {
  let best = -1;
  for (let i = 0; i < values.length; i++) if (ok(values[i]) && (best < 0 || better(values[i], values[best]))) best = i;
  return best;
}
const gt = (a: number, b: number) => a > b;
const lt = (a: number, b: number) => a < b;

export function recordTimes(f: Flight): RecordTimes {
  const out: RecordTimes = {};
  const g = f.gps;
  if (g) {
    out.maxSpeed = g.t[argBest(g.speed, gt)];
    out.maxAlt = g.t[argBest(g.altRel, gt)];
    out.maxDist = g.t[argBest(g.distHome, gt)];
  }
  const v = findSeries(f, 'vbat')?.values;
  if (v) {
    const i = argBest(v, lt, (x) => x > 1);
    if (i >= 0) out.minVoltage = f.time[i];
  }
  const a = findSeries(f, 'current')?.values;
  if (a) out.maxCurrent = f.time[argBest(a, gt)];
  return out;
}

/* ---- Motor balance ---- */

export interface MotorBalance {
  /** Mean output per motor (%), in log order */
  mean: number[];
  /** Share of the time (%) each motor was at full output */
  maxed: number[];
  /** Position of each motor for a quad X: [right?, front?]; null when the layout is unknown */
  layout: [boolean, boolean][] | null;
  /** Percentage points: rear minus front, right minus left, and one diagonal minus the other */
  rear: number;
  right: number;
  diagonal: number;
}

// [right, front]
const QUADX_BF: [boolean, boolean][] = [[true, false], [true, true], [false, false], [false, true]];
const QUADX_AP: [boolean, boolean][] = [[true, true], [false, false], [false, true], [true, false]];

export function motorBalance(f: Flight): MotorBalance | null {
  if (f.craftKind !== 'quad') return null;
  const motors = f.series.filter((s) => s.group === 'motors' && /^motor\d$/.test(s.key)).map((s) => s.values);
  if (motors.length < 3) return null;
  const thr = findSeries(f, 'throttle')?.values;
  const sum = motors.map(() => 0);
  const maxed = motors.map(() => 0);
  let n = 0;
  for (let i = 0; i < f.time.length; i++) {
    // Idle and full throttle say nothing about balance
    if (thr && (thr[i] < 10 || thr[i] > 85)) continue;
    n++;
    motors.forEach((m, k) => (sum[k] += m[i]));
  }
  if (n < 50) return null;
  motors.forEach((m, k) => {
    let c = 0;
    for (const v of m) if (v >= 99) c++;
    maxed[k] = (c / m.length) * 100;
  });
  const mean = sum.map((s) => s / n);
  const layout = motors.length === 4 ? (f.firmwareType === 'ardupilot' ? QUADX_AP : QUADX_BF) : null;
  const part = (pick: (right: boolean, front: boolean) => boolean) => {
    const m = mean.filter((_, k) => pick(...layout![k]));
    return m.reduce((a, b) => a + b, 0) / m.length;
  };
  return {
    mean,
    maxed,
    layout,
    rear: layout ? part((_, fr) => !fr) - part((_, fr) => fr) : 0,
    right: layout ? part((r) => r) - part((r) => !r) : 0,
    diagonal: layout ? part((r, fr) => r === fr) - part((r, fr) => r !== fr) : 0,
  };
}

/* ---- Consumption by speed ---- */

export interface SpeedBin {
  /** km/h, lower edge; bins are STEP wide */
  from: number;
  seconds: number;
  mAhPerKm: number;
  amps: number;
}
export const SPEED_STEP = 10;

/** mAh/km in level flight for each 10 km/h of ground speed; bins with less than 5 s are left out */
export function consumptionBySpeed(f: Flight): SpeedBin[] {
  const g = f.gps;
  const mah = findSeries(f, 'mah')?.values;
  if (!g || !mah) return [];
  const bins = new Map<number, { s: number; mah: number; m: number }>();
  for (let k = 0; k + 1 < g.count; k++) {
    const dt = g.t[k + 1] - g.t[k];
    if (!(dt > 0) || dt > 2) continue;
    const v = (g.speed[k] + g.speed[k + 1]) / 2;
    if (v * 3.6 < SPEED_STEP) continue; // hovering has no meaningful consumption per km
    // Climb rate over ±2 s: altitude is too coarse for less
    const a = Math.max(g.t[0], g.t[k] - 2);
    const b = Math.min(g.t[g.count - 1], g.t[k] + 2);
    if (Math.abs(interpAt(g.t, g.altRel, b) - interpAt(g.t, g.altRel, a)) / (b - a) > 1.5) continue;
    const from = Math.floor((v * 3.6) / SPEED_STEP) * SPEED_STEP;
    const bin = bins.get(from) ?? { s: 0, mah: 0, m: 0 };
    bin.s += dt;
    bin.m += v * dt;
    bin.mah += interpAt(f.time, mah, g.t[k + 1]) - interpAt(f.time, mah, g.t[k]);
    bins.set(from, bin);
  }
  return [...bins]
    .filter(([, b]) => b.s >= 5 && b.mah > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([from, b]) => ({ from, seconds: b.s, mAhPerKm: b.mah / (b.m / 1000), amps: (b.mah * 3.6) / b.s }));
}

/* ---- Remarks ---- */

export interface Finding {
  level: 'warn' | 'info';
  text: string;
  /** Why it matters or what to check */
  hint: string;
  t?: number;
}

/** First time the value stays past the limit for `hold` seconds, with the extreme value in that stretch */
export function firstStretch(time: ArrayLike<number>, v: ArrayLike<number>, bad: (x: number) => boolean, hold: number): { t: number; worst: number } | null {
  let start = -1;
  for (let i = 0; i < v.length; i++) {
    if (!bad(v[i])) {
      start = -1;
      continue;
    }
    if (start < 0) start = i;
    if (time[i] - time[start] >= hold) {
      let worst = v[start];
      for (let j = start; j < v.length && bad(v[j]); j++) worst = Math.min(worst, v[j]);
      return { t: time[start], worst };
    }
  }
  return null;
}

export function findings(f: Flight): Finding[] {
  const out: Finding[] = [];
  const g = f.gps;
  const cells = f.summary.cells;

  const fs = f.events.find((e) => e.kind === 'failsafe');
  if (fs) out.push({ level: 'warn', text: 'Failsafe under flyturen', hint: 'Se på RSSI/link og avstand like før.', t: Math.max(0, fs.t - 2) });
  const imu = f.events.find((e) => e.kind === 'imu');
  if (imu) out.push({ level: 'warn', text: 'IMU-feil logget', hint: 'Gyro/akselerometer sluttet å svare et øyeblikk.', t: imu.t });

  const vbat = findSeries(f, 'vbat')?.values;
  if (vbat && cells) {
    const low = firstStretch(f.time, vbat, (v) => v > 1 && v / cells < 3.3, 1);
    if (low) {
      out.push({
        level: 'warn',
        text: `Batteriet lå under 3,3 V per celle (ned til ${fmtNum(low.worst / cells, 2, 'V')})`,
        hint: 'Lavt for LiPo. Greit for Li-ion, som tåler ned mot 2,8 V under last.',
        t: low.t,
      });
    }
  }

  const rssi = findSeries(f, 'rssi')?.values;
  // Some setups never log RSSI, or log a constant
  if (rssi && rssi.some((v) => v > 50)) {
    const weak = firstStretch(f.time, rssi, (v) => v < 30, 0.5);
    if (weak) out.push({ level: 'warn', text: `Svak link: RSSI nede i ${fmtNum(weak.worst, 0, '%')}`, hint: 'Sjekk antenneretning og hva som var mellom deg og fartøyet.', t: weak.t });
  }

  if (g) {
    const few = firstStretch(g.t, g.numSat, (v) => v < 8, 2);
    if (few) {
      const atStart = few.t < 5;
      out.push({
        level: atStart ? 'warn' : 'info',
        text: atStart ? `Få satellitter ved start (${fmtNum(few.worst, 0)})` : `Få satellitter underveis (${fmtNum(few.worst, 0)})`,
        hint: atStart ? 'Hjemposisjonen kan bli unøyaktig, og det betyr noe for GPS Rescue/RTH.' : 'Posisjon og høyde er mindre nøyaktige her.',
        t: few.t,
      });
    }
    const end = g.count - 1;
    const landed = f.events.some((e) => e.kind === 'disarm');
    if (!landed && (g.altRel[end] > 10 || g.speed[end] > 5)) {
      out.push({
        level: 'warn',
        text: `Loggen slutter i lufta (${fmtNum(g.altRel[end], 0, 'm')} over hjem, ${fmtNum(g.speed[end] * 3.6, 0, 'km/t')})`,
        hint: `Krasj, strømbrudd eller full loggflash. Siste posisjon er ${fmtDist(g.distHome[end])} fra hjem. Kopier koordinatene hvis du leter etter fartøyet.`,
        t: g.t[end],
      });
    }
  }

  const mb = motorBalance(f);
  if (mb) {
    const worst = argBest(mb.maxed, gt);
    if (mb.maxed[worst] > 1) {
      const m = findSeries(f, `motor${worst}`)!.values;
      out.push({
        level: 'info',
        text: `Motor ${worst + 1} sto på maks ${fmtNum(mb.maxed[worst], 1)} % av tida`,
        hint: 'Da har ikke fartøyet mer å gå på i den retningen. Vanlig ved full gass, verdt å se på ellers.',
        t: f.time[m.findIndex((v) => v >= 99)],
      });
    }
    if (mb.layout) {
      const say = (d: number, plus: string, minus: string, hint: string) =>
        Math.abs(d) >= 5 && out.push({ level: 'info', text: `${d > 0 ? plus : minus} jobber ${fmtNum(Math.abs(d), 0)} prosentpoeng mer`, hint });
      say(mb.rear, 'Bakmotorene', 'Frontmotorene', 'Tyngdepunktet ligger trolig den veien. Flytt batteriet litt. Mye flyging framover gir også noe utslag.');
      say(mb.right, 'Høyre side', 'Venstre side', 'Tyngdepunktet ligger trolig den veien.');
      say(mb.diagonal, 'Den ene diagonalen', 'Den andre diagonalen', 'Tyder på at en eller flere motorer står skjevt, så gir må holdes igjen.');
    }
  }
  return out;
}

/** Position on the log clock where the craft was first clearly moving; helps when syncing a video */
export function takeoffTime(f: Flight): number | null {
  const thr = findSeries(f, 'throttle')?.values;
  if (!thr) return null;
  const s = firstStretch(f.time, thr, (v) => v > 15, 0.3);
  return s ? f.time[lowerIndex(f.time, s.t)] : null;
}
