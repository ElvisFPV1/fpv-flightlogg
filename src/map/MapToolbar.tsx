import { useEffect, useRef, useState } from 'react';
import type { Flight } from '../model/flight';
import { hasBaro } from '../model/sample';
import { updateSettings, useSettings, type AltitudeSource, type CameraMode, type ColorBy } from '../state/settings';

const CAMERAS: { id: CameraMode; label: string }[] = [
  { id: 'free', label: 'Fritt' },
  { id: 'follow', label: 'Følg' },
  { id: 'top', label: 'Ovenfra' },
  { id: 'fpv', label: 'FPV' },
];

const COLORS: { id: ColorBy; label: string }[] = [
  { id: 'speed', label: 'Fart' },
  { id: 'altitude', label: 'Høyde' },
  { id: 'throttle', label: 'Gass' },
  { id: 'vbat', label: 'Batterispenning' },
  { id: 'rssi', label: 'RSSI / link' },
  { id: 'none', label: 'Ingen' },
];

/** Camera mode up front; route colouring and altitude settings behind one "Visning" menu. */
export function MapToolbar({ flight, onZoomRoute, onAlignTerrain }: { flight: Flight; onZoomRoute: () => void; onAlignTerrain: () => void }) {
  const s = useSettings();
  const baro = hasBaro(flight);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const colorLabel = COLORS.find((c) => c.id === s.colorBy)?.label ?? '';

  return (
    <div className="map-toolbar">
      <div className="seg" role="group" aria-label="Kamera">
        {CAMERAS.map((c) => (
          <button key={c.id} className={s.cameraMode === c.id ? 'active' : ''} aria-pressed={s.cameraMode === c.id} onClick={() => updateSettings({ cameraMode: c.id })}>
            {c.label}
          </button>
        ))}
      </div>
      {s.cameraMode === 'free' && (
        <button className="ghost" onClick={onZoomRoute} title="Vis hele ruta">
          Hele ruta
        </button>
      )}
      <div className="view-menu" ref={ref}>
        <button className={`ghost${open ? ' on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
          Visning <span className="muted">· farge: {colorLabel.toLowerCase()}</span>
        </button>
        {open && (
          <div className="view-pop" role="dialog" aria-label="Visning">
            <label className="vp-row">
              <span>Farge på ruta</span>
              <select value={s.colorBy} onChange={(e) => updateSettings({ colorBy: e.target.value as ColorBy })}>
                {COLORS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="vp-row">
              <span>Høydekilde</span>
              <select value={s.altitudeSource} onChange={(e) => updateSettings({ altitudeSource: e.target.value as AltitudeSource })}>
                <option value="gpsRel">GPS, over hjem</option>
                <option value="baro" disabled={!baro}>
                  Barometer{baro ? '' : ' (ikke logget)'}
                </option>
                <option value="gpsMsl">GPS, rå (moh.)</option>
              </select>
            </label>
            <div className="vp-row">
              <label htmlFor="alt-offset">Høydejustering</label>
              <span className="vp-inline">
                <input
                  id="alt-offset"
                  type="number"
                  step={1}
                  value={s.altitudeOffset}
                  onChange={(e) => updateSettings({ altitudeOffset: Number(e.target.value) || 0 })}
                  style={{ width: 72 }}
                />
                m
              </span>
            </div>
            <button onClick={onAlignTerrain} title="Sett justering slik at starten ligger på bakken">
              Legg starten på terrenget
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
