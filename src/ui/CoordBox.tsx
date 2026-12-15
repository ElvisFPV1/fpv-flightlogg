import { useEffect, useRef, useState } from 'react';
import type { Flight } from '../model/flight';
import { sampleFlight } from '../model/sample';
import { playback } from '../state/playback';

/** "59.912345, 10.746789" – the format Google Maps, Norgeskart and most tools accept */
export function fmtLatLon(lat: number, lon: number) {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}

/** The whole GPS track as CSV with headers most map tools recognise */
export function trackAsText(flight: Flight): string {
  const g = flight.gps;
  if (!g) return '';
  const lines = ['latitude,longitude,altitude_m,time_s'];
  for (let k = 0; k < g.count; k++) {
    lines.push(`${g.lat[k].toFixed(7)},${g.lon[k].toFixed(7)},${g.altMsl[k].toFixed(1)},${g.t[k].toFixed(2)}`);
  }
  return lines.join('\n');
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers/contexts without the async clipboard API
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    Object.assign(ta.style, { position: 'fixed', left: '-9999px' });
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** Current GPS position in plain text, with copy buttons. */
export function CoordBox({ flight }: { flight: Flight }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    let last = 0;
    const render = (t: number) => {
      const now = performance.now();
      if (now - last < 80 && playback.playing) return;
      last = now;
      const s = sampleFlight(flight, t);
      if (textRef.current) textRef.current.textContent = s.lat != null && s.lon != null ? fmtLatLon(s.lat, s.lon) : '–';
    };
    render(playback.t);
    return playback.subscribe(render);
  }, [flight]);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 1600);
    return () => window.clearTimeout(id);
  }, [flash]);

  if (!flight.gps) return null;

  const copyPoint = async () => {
    const s = sampleFlight(flight, playback.t);
    if (s.lat == null || s.lon == null) return;
    setFlash((await copyText(fmtLatLon(s.lat, s.lon))) ? 'Posisjon kopiert' : 'Kunne ikke kopiere');
  };
  const copyTrack = async () => {
    const n = flight.gps!.count;
    setFlash((await copyText(trackAsText(flight))) ? `${n} punkter kopiert` : 'Kunne ikke kopiere');
  };

  return (
    <div className="coord-box">
      <div className="coord-top">
        <span className="coord-label">Posisjon</span>
        <span className="coord-val" ref={textRef} />
      </div>
      <div className="coord-actions">
        <button className="ghost small" onClick={copyPoint} title="Kopier posisjonen ved tidspunktet på tidslinjen">
          Kopier
        </button>
        <button className="ghost small" onClick={copyTrack} title="Kopier hele GPS-sporet som CSV (breddegrad, lengdegrad, høyde, tid)">
          Kopier hele sporet
        </button>
        <span className="coord-flash" aria-live="polite">
          {flash}
        </span>
      </div>
    </div>
  );
}
