import { useEffect, useMemo, useRef, useState } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Flight, Series, SeriesGroup } from '../model/flight';
import { playback } from '../state/playback';
import { updateSettings, useSettings } from '../state/settings';
import { fixed, fmtTime } from '../ui/format';
import { chartData } from './data';
import { chartView, same, useZoomed, type Range } from './view';

export const GROUP_LABELS: Record<SeriesGroup, string> = {
  altitude: 'Høyde',
  speed: 'Fart',
  throttle: 'Gass',
  battery: 'Spenning / strøm',
  link: 'RSSI / link',
  gps: 'GPS',
  gyro: 'Gyro',
  gyroUnfilt: 'Gyro ufiltrert',
  setpoint: 'Setpoint',
  pid: 'PID',
  motors: 'Motorer',
  rpm: 'Motor-RPM',
  rc: 'RC-kommandoer',
  attitude: 'Attitude',
  other: 'Annet',
};

const GROUP_ORDER: SeriesGroup[] = ['altitude', 'speed', 'throttle', 'battery', 'link', 'gps', 'attitude', 'gyro', 'gyroUnfilt', 'setpoint', 'pid', 'motors', 'rpm', 'rc'];

const AXIS_FONT = '11px "JetBrains Mono", ui-monospace, monospace';
const AXIS_LABEL_FONT = '500 12px Barlow, system-ui, sans-serif';
const PALETTE = ['#ffbb00', '#38bdf8', '#f472b6', '#a3e635', '#2dd4bf', '#c084fc', '#f87171', '#94a3b8', '#fb923c', '#60a5fa', '#4ade80', '#e2e8f0'];

/** Series in a group that are worth plotting by default (PID has many) */
function seriesForGroup(f: Flight, g: SeriesGroup): Series[] {
  let list = f.series.filter((s) => s.group === g);
  if (g === 'battery') list = list.filter((s) => s.key !== 'mah');
  if (g === 'gps') list = list.filter((s) => s.key === 'gpsSats' || s.key === 'gpsDist');
  if (g === 'altitude') list = list.filter((s) => s.key !== 'gpsAltMsl');
  return list;
}

export function Charts({ flight }: { flight: Flight }) {
  const settings = useSettings();
  const zoomed = useZoomed();
  // Runs before the charts are created, so they start on the new flight's full range
  useState(() => chartView.reset(flight.duration));
  useEffect(
    () =>
      playback.subscribe((t) => {
        if (chartView.zoomed()) chartView.reveal(t);
      }),
    [],
  );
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
          <button key={g} className={`chip ${selected.includes(g) ? 'on' : ''}`} aria-pressed={selected.includes(g)} onClick={() => toggle(g)}>
            {GROUP_LABELS[g]}
          </button>
        ))}
        {zoomed ? (
          <button className="small hint" onClick={() => chartView.reset()}>
            Vis hele flyturen
          </button>
        ) : (
          <span className="hint">Klikk i en graf for å hoppe dit, dra for å zoome</span>
        )}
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
const AXIS_NUMBER = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 3 });
const HEIGHT = 150;
/** Tick steps (s) that read well as minutes and seconds */
const TIME_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

function Chart({ flight, group }: { flight: Flight; group: SeriesGroup }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const list = seriesForGroup(flight, group);
    const units = [...new Set(list.map((s) => s.unit))];
    const line = document.createElement('div');
    line.className = 'play-line';
    const axis = { stroke: '#a3adba', font: AXIS_FONT, grid: { stroke: '#262b33' }, ticks: { stroke: '#262b33' } };
    const start = chartView.get();
    /** Range the loaded points were made for */
    let loaded: Range = start;
    let draggedAt = -Infinity;

    const placeLine = (u: uPlot, t: number) => {
      const x = u.valToPos(t, 'x');
      const visible = Number.isFinite(x) && x >= 0 && x <= u.over.clientWidth;
      line.style.display = visible ? 'block' : 'none';
      if (visible) line.style.transform = `translateX(${x}px)`;
    };
    /** Show the shared range, with points fetched for exactly that range */
    const show = (u: uPlot) => {
      const r = chartView.get();
      if (!same(r, loaded)) {
        loaded = r;
        u.setData(chartData(flight, list, r.min, r.max), false);
      }
      u.setScale('x', r);
    };

    const opts: uPlot.Options = {
      width: el.clientWidth || 600,
      height: HEIGHT,
      title: GROUP_LABELS[group],
      cursor: {
        sync: { key: syncKey.key, setSeries: false },
        drag: { x: true, y: false, setScale: false },
        bind: {
          dblclick: () => () => {
            chartView.reset();
            return null;
          },
        },
      },
      scales: { x: { time: false } },
      legend: { live: true },
      axes: [
        { ...axis, incrs: TIME_STEPS, values: (_u, v, _i, _s, step) => v.map((x) => fmtTime(x, step < 0.1 ? 2 : step < 1 ? 1 : 0)) },
        { ...axis, labelFont: AXIS_LABEL_FONT, label: units.filter(Boolean).join(' / '), size: 56, values: (_u, v) => v.map((x) => AXIS_NUMBER.format(x)) },
      ],
      series: [
        { label: 'Tid', value: (_u, v) => (v == null ? '–' : fmtTime(v)) },
        ...list.map((s, i) => ({
          label: s.unit ? `${s.label} (${s.unit})` : s.label,
          stroke: PALETTE[i % PALETTE.length],
          width: 1.25,
          value: (_u: uPlot, v: number | null) => (v == null ? '–' : fixed(v, Math.abs(v) < 10 ? 2 : 1)),
        })),
      ],
      hooks: {
        ready: [
          (u) => {
            u.over.appendChild(line);
            u.over.addEventListener('click', () => {
              if (performance.now() - draggedAt < 50) return; // the click that ends a drag
              const left = u.cursor.left;
              if (left == null || left < 0) return;
              playback.seek(u.posToVal(left, 'x'));
            });
          },
        ],
        setScale: [(u) => placeLine(u, playback.t)],
        // End of a drag in this chart (or one synced to it): share the range with all charts
        setSelect: [
          (u) => {
            const { left, width } = u.select;
            if (width < 3) return;
            draggedAt = performance.now();
            const range = { min: u.posToVal(left, 'x'), max: u.posToVal(left + width, 'x') };
            u.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);
            chartView.set(range);
          },
        ],
      },
    };
    const u = new uPlot(opts, chartData(flight, list, start.min, start.max), el);
    show(u); // same time axis for every chart, also where GPS starts later than the log
    const unsub = playback.subscribe((t) => placeLine(u, t));
    const unsubView = chartView.subscribe(() => show(u));
    const ro = new ResizeObserver(() => {
      u.setSize({ width: el.clientWidth, height: HEIGHT });
      requestAnimationFrame(() => placeLine(u, playback.t)); // uPlot lays out in a microtask
    });
    ro.observe(el);
    return () => {
      unsub();
      unsubView();
      ro.disconnect();
      u.destroy();
    };
  }, [flight, group]);
  return <div className="chart" ref={ref} />;
}
