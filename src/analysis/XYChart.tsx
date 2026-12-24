import { useEffect, useRef } from 'react';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

export interface XYSeries {
  label: string;
  color: string;
  values: ArrayLike<number>;
}

interface Props {
  x: ArrayLike<number>;
  series: XYSeries[];
  xLabel: string;
  yLabel: string;
  /** Formats values in the readout */
  fmtX: (v: number) => string;
  fmtY: (v: number) => string;
  yRange?: [number, number];
  /** Dashed horizontal reference line */
  reference?: number;
  height?: number;
}

const FONT = '11px "JetBrains Mono", ui-monospace, monospace';
const LABEL_FONT = '500 12px Barlow, system-ui, sans-serif';
const NUM = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 2 });

/** Line chart that isn't on the flight's time axis (spectrum, step response), with crosshair readout in the legend. */
export function XYChart({ x, series, xLabel, yLabel, fmtX, fmtY, yRange, reference, height = 220 }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const axis = { stroke: '#a3adba', font: FONT, labelFont: LABEL_FONT, grid: { stroke: '#262b33' }, ticks: { stroke: '#262b33' } };
    const values = (_u: uPlot, v: number[]) => v.map((n) => NUM.format(n));
    const u = new uPlot(
      {
        width: el.clientWidth || 400,
        height,
        scales: { x: { time: false }, y: yRange ? { range: () => yRange } : {} },
        cursor: { drag: { x: true, y: false } },
        axes: [
          { ...axis, label: xLabel, values, labelSize: 20, size: 32 },
          { ...axis, label: yLabel, values, size: 48, labelSize: 20 },
        ],
        series: [
          { label: xLabel, value: (_u, v) => (v == null ? '–' : fmtX(v)) },
          ...series.map((s) => ({ label: s.label, stroke: s.color, width: 2, points: { show: false }, value: (_u: uPlot, v: number | null) => (v == null ? '–' : fmtY(v)) })),
        ],
        hooks: {
          drawAxes: [
            (u) => {
              if (reference == null) return;
              const y = u.valToPos(reference, 'y', true);
              const { ctx, bbox } = u;
              ctx.save();
              ctx.strokeStyle = '#a3adba';
              ctx.setLineDash([6, 5]);
              ctx.beginPath();
              ctx.moveTo(bbox.left, y);
              ctx.lineTo(bbox.left + bbox.width, y);
              ctx.stroke();
              ctx.restore();
            },
          ],
        },
      },
      [Array.from(x), ...series.map((s) => Array.from(s.values))],
      el,
    );
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
    };
  }, [x, series, yRange, reference, height]);
  return <div className="xy" ref={ref} />;
}
