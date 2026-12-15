import { useEffect, useRef } from 'react';
import type { Flight } from '../model/flight';
import { sampleFlight } from '../model/sample';
import { playback } from '../state/playback';
import { fmtDist, fmtNum, fmtTime } from './format';

/** Live values for the current playback time, updated without React re-renders. */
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
      const rows: [string, string][] = [
        ['Tid', fmtTime(t)],
        ['Fart', s.speed != null ? fmtNum(s.speed * 3.6, 0, 'km/t') : '–'],
        ['Høyde', fmtNum(s.altRel ?? s.baroAlt, 0, 'm')],
        ['Avstand', fmtDist(s.distHome)],
        ['Gass', fmtNum(s.throttle, 0, '%')],
        ['Batteri', fmtNum(s.vbat, 2, 'V')],
        ['Strøm', fmtNum(s.current, 1, 'A')],
        ['Forbruk', fmtNum(s.mah, 0, 'mAh')],
        ['RSSI', fmtNum(s.rssi, 0, '%')],
        ['Sat.', fmtNum(s.sats, 0)],
      ];
      el.innerHTML = rows
        .filter(([, v]) => v !== '–')
        .map(([k, v]) => `<div class="hud-row"><span>${k}</span><b>${v}</b></div>`)
        .join('');
    };
    render(playback.t);
    return playback.subscribe(render);
  }, [flight]);
  return <div className="hud" ref={ref} />;
}
