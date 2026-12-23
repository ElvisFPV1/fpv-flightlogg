import { useEffect, useRef } from 'react';
import type { Flight } from '../model/flight';
import { sampleFlight } from '../model/sample';
import { playback } from '../state/playback';
import { fmtDist, fmtNum } from './format';

/** Live values for the current playback time in OSD style, updated without React re-renders. */
export function HudOverlay({ flight }: { flight: Flight }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let last = 0;
    const render = (t: number) => {
      const now = performance.now();
      if (now - last < 50 && playback.playing) return;
      last = now;
      const el = ref.current;
      if (!el) return;
      const s = sampleFlight(flight, t);
      // Big OSD values first, the rest in a compact grid. Values that were not logged are left out.
      const main: [string, string][] = [
        ['Fart', s.speed != null ? fmtNum(s.speed * 3.6, 0, 'km/t') : '–'],
        ['Høyde', fmtNum(s.altRel ?? s.baroAlt, 0, 'm')],
        ['Avstand', fmtDist(s.distHome)],
      ];
      const cells = flight.summary.cells;
      const rest: [string, string][] = [
        ['Batteri', fmtNum(s.vbat, 2, 'V')],
        ['Per celle', cells && s.vbat != null ? fmtNum(s.vbat / cells, 2, 'V') : '–'],
        ['Strøm', fmtNum(s.current, 1, 'A')],
        ['Forbruk', fmtNum(s.mah, 0, 'mAh')],
        ['Gass', fmtNum(s.throttle, 0, '%')],
        ['RSSI', fmtNum(s.rssi, 0, '%')],
        ['Sat.', fmtNum(s.sats, 0)],
      ];
      const item = ([k, v]: [string, string]) => `<div class="osd-item"><span class="osd-v">${v}</span><span class="osd-k">${k}</span></div>`;
      const m = main.filter(([, v]) => v !== '–');
      const r = rest.filter(([, v]) => v !== '–');
      el.innerHTML =
        (s.mode ? `<div class="osd-mode">${s.mode}</div>` : '') +
        (m.length ? `<div class="osd-main">${m.map(item).join('')}</div>` : '') + (r.length ? `<div class="osd-grid">${r.map(item).join('')}</div>` : '');
    };
    render(playback.t);
    return playback.subscribe(render);
  }, [flight]);
  return <div className="hud osd" ref={ref} aria-label="Verdier ved tidspunktet på tidslinjen" />;
}
