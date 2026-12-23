import { useEffect, useMemo, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Flight, Series, SeriesGroup } from '../model/flight';
import { playback } from '../state/playback';
import { updateSettings, useSettings } from '../state/settings';
import { interpAt } from '../model/math';

export const GROUP_LABELS: Record<SeriesGroup, string> = {
  altitude: 'Høyde',
  speed: 'Fart',
  throttle: 'Gass',
  battery: 'Spenning / strøm',
  link: 'RSSI / link',
  gps: 'GPS',
  gyro: 'Gyro',
  setpoint: 'Setpoint',
  pid: 'PID',
  motors: 'Motorer',
  rpm: 'Motor-RPM',
  rc: 'RC-kommandoer',
  attitude: 'Attitude',
  other: 'Annet',
};

const GROUP_ORDER: SeriesGroup[] = ['altitude', 'speed', 'throttle', 'battery', 'link', 'gps', 'attitude', 'gyro', 'setpoint', 'pid', 'motors', 'rpm', 'rc'];

const AXIS_FONT = '11px "JetBrains Mono", ui-monospace, monospace';
const AXIS_LABEL_FONT = '500 12px Barlow, system-ui, sans-serif';
const PALETTE = ['#ffbb00', '#38bdf8', '#a3e635', '#f472b6', '#2dd4bf', '#c084fc', '#f87171', '#94a3b8', '#fb923c', '#60a5fa', '#4ade80', '#e2e8f0'];

const MAX_POINTS = 6000;

/** Series in a group that are worth plotting by default (PID has many) */
function seriesForGroup(f: Flight, g: SeriesGroup): Series[] {
  let list = f.series.filter((s) => s.group === g);
  if (g === 'battery') list = list.filter((s) => s.key !== 'mah');
  if (g === 'gps') list = list.filter((s) => s.key === 'gpsSats' || s.key === 'gpsDist');
  if (g === 'altitude') list = list.filter((s) => s.key !== 'gpsAltMsl');
  return list;
}

/** Build uPlot data: min/max envelope for single-base groups, interpolated grid for mixed bases */
function buildData(f: Flight, list: Series[]): uPlot.AlignedData {
  const allMain = list.every((s) => s.base === 'main');
  const allGps = list.every((s) => s.base === 'gps');
  if (allGps && f.gps) {
    return [Array.from(f.gps.t), ...list.map((s) => Array.from(s.values))] as uPlot.AlignedData;
  }
  if (allMain) {
    const n = f.time.length;
    if (n <= MAX_POINTS) return [Array.from(f.time), ...list.map((s) => Array.from(s.values))] as uPlot.AlignedData;
    const buckets = Math.floor(MAX_POINTS / 2);
    const size = n / buckets;
    const xs: number[] = [];
    const ys: number[][] = list.map(() => []);
    for (let b = 0; b < buckets; b++) {
      const i0 = Math.floor(b * size);
      const i1 = Math.min(n, Math.floor((b + 1) * size));
      if (i1 <= i0) continue;
      xs.push(f.time[i0], f.time[Math.floor((i0 + i1) / 2)]);
      list.forEach((s, k) => {
        let mn = Infinity;
        let mx = -Infinity;
        let imn = i0;
        let imx = i0;
        for (let i = i0; i < i1; i++) {
          const v = s.values[i];
          if (v < mn) {
            mn = v;
            imn = i;
          }
          if (v > mx) {
            mx = v;
            imx = i;
          }
        }
        if (imn <= imx) ys[k].push(mn, mx);
        else ys[k].push(mx, mn);
      });
    }
    return [xs, ...ys] as uPlot.AlignedData;
  }
  // Mixed: uniform grid
  const N = Math.min(MAX_POINTS, Math.max(200, Math.round(f.duration * 20)));
  const xs = Array.from({ length: N }, (_, i) => (i / (N - 1)) * f.duration);
  const cols = list.map((s) => {
    const t = s.base === 'gps' && f.gps ? f.gps.t : f.time;
    return xs.map((x) => interpAt(t, s.values, x));
  });
  return [xs, ...cols] as uPlot.AlignedData;
}

export function Charts({ flight }: { flight: Flight }) {
  const settings = useSettings();
  const available = useMemo(() => GROUP_ORDER.filter((g) => seriesForGroup(flight, g).length > 0), [flight]);
  const selected = settings.chartGroups.filter((g) => available.includes(g as SeriesGroup)) as SeriesGroup[];
  const toggle = (g: SeriesGroup) => {
    const next = selected.includes(g) ? selected.filter((x) => x !== g) : [...selected, g];
    updateSettings({ chartGroups: GROUP_ORDER.filter((x) => next.includes(x)) });
  };
  return (
    <div className="charts">
      <div className="chips">
        {available.map((g) => (
          <button key={g} className={`chip ${selected.includes(g) ? 'on' : ''}`} onClick={() => toggle(g)}>
            {GROUP_LABELS[g]}
          </button>
        ))}
        <span className="hint">Klikk i en graf for å hoppe dit · dra for å zoome · dobbeltklikk for å nullstille</span>
      </div>
      <div className="chart-list">
        {selected.map((g) => (
          <Chart key={`${flight.id}-${g}`} flight={flight} group={g} />
        ))}
        {selected.length === 0 && <div className="empty">Velg en eller flere grafer over.</div>}
      </div>
    </div>
  );
}

const syncKey = uPlot.sync('flight');

function Chart({ flight, group }: { flight: Flight; group: SeriesGroup }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const list = seriesForGroup(flight, group);
    const data = buildData(flight, list);
    const units = [...new Set(list.map((s) => s.unit))];
    const line = document.createElement('div');
    line.className = 'play-line';
    let placeLine: (t: number) => void = () => {};
    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height: 150,
      title: GROUP_LABELS[group],
      cursor: { sync: { key: syncKey.key, setSeries: false }, drag: { x: true, y: false } },
      scales: { x: { time: false } },
      legend: { live: true },
      axes: [
        { stroke: '#a3adba', font: AXIS_FONT, grid: { stroke: '#262b33' }, ticks: { stroke: '#262b33' }, values: (_u, v) => v.map((x) => fmtAxisTime(x)) },
        { stroke: '#a3adba', font: AXIS_FONT, labelFont: AXIS_LABEL_FONT, grid: { stroke: '#262b33' }, ticks: { stroke: '#262b33' }, label: units.filter(Boolean).join(' / '), size: 56 },
      ],
      series: [
        { label: 'Tid', value: (_u, v) => (v == null ? '–' : fmtAxisTime(v)) },
        ...list.map((s, i) => ({
          label: s.unit ? `${s.label} (${s.unit})` : s.label,
          stroke: PALETTE[i % PALETTE.length],
          width: 1.25,
          value: (_u: uPlot, v: number | null) => (v == null ? '–' : v.toFixed(Math.abs(v) < 10 ? 2 : 1)),
        })),
      ],
      hooks: {
        ready: [
          (u) => {
            u.over.appendChild(line);
            u.over.addEventListener('click', () => {
              if (u.select.width > 2) return;
              const left = u.cursor.left;
              if (left == null || left < 0) return;
              playback.seek(u.posToVal(left, 'x'));
            });
          },
        ],
        setScale: [() => placeLine(playback.t)],
      },
    };
    const u = new uPlot(opts, data, el);
    placeLine = (t: number) => {
      const x = u.valToPos(t, 'x');
      if (!Number.isFinite(x) || x < 0 || x > u.over.clientWidth) line.style.display = 'none';
      else {
        line.style.display = 'block';
        line.style.left = `${x}px`;
      }
    };
    placeLine(playback.t);
    const unsub = playback.subscribe(placeLine);
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height: 150 }));
    ro.observe(el);
    return () => {
      unsub();
      ro.disconnect();
      u.destroy();
    };
  }, [flight, group]);
  return <div className="chart" ref={ref} />;
}

function fmtAxisTime(s: number) {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec.toFixed(sec % 1 ? 1 : 0).padStart(2, '0')}`;
}
