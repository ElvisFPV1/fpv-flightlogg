import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtNum } from '../ui/format';
import { THROTTLE_BINS, type NoiseAnalysis } from './spectrum';

/** One hue from the panel colour to pale yellow: more light = more noise */
const STOPS: [number, number, number][] = [
  [20, 23, 28],
  [66, 45, 8],
  [140, 92, 0],
  [222, 158, 8],
  [255, 232, 160],
];
function color(x: number): [number, number, number] {
  const p = Math.min(1, Math.max(0, x)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(p));
  return STOPS[i].map((a, c) => a + (STOPS[i + 1][c] - a) * (p - i)) as [number, number, number];
}

const FROM_HZ = 20;

/** Noise by throttle (up) and frequency (across). Lines that lean to the right with throttle come from the motors. */
export function NoiseHeatmap({ noise }: { noise: NoiseAnalysis }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const heat = noise.heat!;
  const top = noise.hz[noise.hz.length - 1];
  const first = noise.hz.findIndex((h) => h >= FROM_HZ);
  // Low frequencies are flying, not noise, so the scale only looks above them
  const [lo, hi] = useMemo(() => {
    const all: number[] = [];
    for (const row of heat) for (let k = first; k < row.length; k++) if (Number.isFinite(row[k])) all.push(row[k]);
    all.sort((a, b) => a - b);
    return [all[Math.floor(all.length * 0.1)], all[Math.floor(all.length * 0.995)]];
  }, [heat, first]);

  useEffect(() => {
    const c = ref.current!;
    const cols = noise.hz.length - first;
    c.width = cols;
    c.height = THROTTLE_BINS;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(cols, THROTTLE_BINS);
    for (let b = 0; b < THROTTLE_BINS; b++) {
      const row = heat[THROTTLE_BINS - 1 - b];
      for (let k = 0; k < cols; k++) {
        const v = row[first + k];
        const o = (b * cols + k) * 4;
        if (!Number.isFinite(v)) continue; // not flown: leave it see-through
        const [r, g, b2] = color((v - lo) / (hi - lo || 1));
        img.data.set([r, g, b2, 255], o);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [noise, heat, first, lo, hi]);

  const xOf = (hz: number) => ((hz - noise.hz[first]) / (top - noise.hz[first])) * 100;
  const step = top > 600 ? 200 : top > 250 ? 100 : 50;
  const ticks: number[] = [];
  for (let h = step; h < top; h += step) ticks.push(h);
  return (
    <div className="heat">
      <span className="heat-y">Gass</span>
      <div
        className="heat-plot"
        onPointerLeave={() => setTip(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const px = (e.clientX - r.left) / r.width;
          const py = (e.clientY - r.top) / r.height;
          const b = Math.min(THROTTLE_BINS - 1, Math.max(0, Math.floor((1 - py) * THROTTLE_BINS)));
          const k = Math.min(noise.hz.length - 1, Math.max(first, first + Math.floor(px * (noise.hz.length - first))));
          const v = heat[b][k];
          const w = 100 / THROTTLE_BINS;
          setTip({ x: px * 100, y: py * 100, text: `${fmtNum(noise.hz[k], 0, 'Hz')} · gass ${b * w}–${(b + 1) * w} % · ${Number.isFinite(v) ? fmtNum(v, 0, 'dB') : 'for lite flyging'}` });
        }}
      >
        <canvas ref={ref} role="img" aria-label="Gyrostøy etter gass og frekvens" />
        {noise.motorHz && (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polyline
              points={noise.motorHz.flatMap((h, b) => (h != null && h < top ? [`${xOf(h)},${100 - ((b + 0.5) / THROTTLE_BINS) * 100}`] : [])).join(' ')}
              fill="none"
              stroke="#3987e5"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        )}
        {[0, 50, 100].map((p) => (
          <span key={p} className="heat-ty" style={{ bottom: `${p}%` }}>
            {p} %
          </span>
        ))}
        {ticks.map((h) => (
          <span key={h} className="heat-tx" style={{ left: `${xOf(h)}%` }}>
            {h}
          </span>
        ))}
        {tip && (
          <span className={`heat-tip${tip.x > 55 ? ' l' : ''}`} style={{ left: `${tip.x}%`, top: `${tip.y}%` }}>
            {tip.text}
          </span>
        )}
      </div>
      <div className="heat-legend">
        <span>
          Frekvens (Hz){noise.motorHz && <span className="heat-rpm">motorturtall</span>}
        </span>
        <span className="heat-scale">
          {fmtNum(lo, 0)} <i /> {fmtNum(hi, 0, 'dB')}
        </span>
      </div>
    </div>
  );
}
