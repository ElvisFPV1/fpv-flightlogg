import { useEffect, useMemo, useRef, useState } from 'react';
import type { Flight } from '../model/flight';
import { craftKey } from '../model/craftKind';
import { hasBaro, routeColorValues } from '../model/sample';
import { fixed } from '../ui/format';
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
  { id: 'current', label: 'Strøm' },
  { id: 'rssi', label: 'RSSI / link' },
  { id: 'sats', label: 'Satellitter' },
  { id: 'none', label: 'Ingen' },
];

const SLIDER_SPAN = 100; // m each way from 0, widened when the value goes beyond it

interface Props {
  flight: Flight;
  craftKind: Flight['craftKind'];
  onSnapshot: () => void;
  onZoomRoute: () => void;
  /** Switch altitude source (or re-apply the current one) and put the route start on the ground */
  onGround: (source: AltitudeSource) => void;
}

/** Camera mode, altitude source + height slider up front; route colouring behind "Visning". */
export function MapToolbar({ flight, craftKind, onSnapshot, onZoomRoute, onGround }: Props) {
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

  const colors = useMemo(() => COLORS.filter((c) => c.id === 'none' || routeColorValues(flight, c.id)), [flight]);
  const key = craftKey(flight);
  const override = s.craftOverrides[key];
  const setCraft = (kind: string) => {
    const { [key]: _old, ...rest } = s.craftOverrides;
    updateSettings({ craftOverrides: kind === 'auto' ? rest : { ...rest, [key]: kind as Flight['craftKind'] } });
  };
  const colorLabel = colors.find((c) => c.id === s.colorBy)?.label ?? 'Ingen';
  // Without a barometer the route falls back to GPS height, so show GPS as active
  const usingBaro = s.altitudeSource === 'baro' && baro;
  const gpsSource: AltitudeSource = s.altitudeSource === 'gpsMsl' ? 'gpsMsl' : 'gpsRel';

  return (
    <div className="map-toolbar">
      <div className="seg" role="group" aria-label="Kamera">
        {CAMERAS.map((c, i) => (
          <button key={c.id} className={s.cameraMode === c.id ? 'active' : ''} aria-pressed={s.cameraMode === c.id} title={`Tast ${i + 1}`} onClick={() => updateSettings({ cameraMode: c.id })}>
            {c.label}
          </button>
        ))}
      </div>
      {s.cameraMode === 'free' && (
        <button className="ghost" onClick={onZoomRoute} title="Vis hele ruta">
          Hele ruta
        </button>
      )}

      <div className="alt-group" role="group" aria-label="Høyde på ruta">
        <span className="alt-title">Høyde</span>
        <div className="seg small" role="group" aria-label="Høydekilde">
          <button className={!usingBaro ? 'active' : ''} aria-pressed={!usingBaro} onClick={() => onGround(gpsSource)} title="Ruta tegnes etter GPS-høyde">
            GPS
          </button>
          <button
            className={usingBaro ? 'active' : ''}
            aria-pressed={usingBaro}
            disabled={!baro}
            onClick={() => onGround('baro')}
            title={baro ? 'Ruta tegnes etter barometerhøyde' : 'Barometerhøyde er ikke logget i denne flyturen'}
          >
            Baro
          </button>
        </div>
        <HeightSlider value={s.altitudeOffset} />
        <button className="ghost small" onClick={() => onGround(usingBaro ? 'baro' : gpsSource)} title="Flytt ruta slik at starten ligger på bakken">
          På bakken
        </button>
      </div>

      <button className="ghost snap" onClick={onSnapshot} title="Lagre kartet som bilde (PNG)">
        Ta bilde
      </button>
      <div className="view-menu" ref={ref}>
        <button className={`ghost${open ? ' on' : ''}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
          Visning <span className="muted">· farge: {colorLabel.toLowerCase()}</span>
        </button>
        {open && (
          <div className="view-pop" role="dialog" aria-label="Visning">
            <label className="vp-row">
              <span>Farge på ruta</span>
              <select value={colors.some((c) => c.id === s.colorBy) ? s.colorBy : 'none'} onChange={(e) => updateSettings({ colorBy: e.target.value as ColorBy })}>
                {colors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="vp-check">
              <input type="checkbox" checked={s.showCurtain} onChange={(e) => updateSettings({ showCurtain: e.target.checked })} />
              <span>Vegg fra ruta ned til bakken</span>
            </label>
            <div className="vp-row">
              <span id="craft-label">Fartøy</span>
              <div className="seg small" role="group" aria-labelledby="craft-label">
                {(
                  [
                    ['auto', `Auto (${flight.craftKind === 'plane' ? 'fly' : 'drone'})`],
                    ['quad', 'Drone'],
                    ['plane', 'Fly'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} className={(override ?? 'auto') === id ? 'active' : ''} aria-pressed={(override ?? 'auto') === id} onClick={() => setCraft(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {override && <span>Vises som {craftKind === 'plane' ? 'fly' : 'drone'}. Huskes for {flight.craftName ? `«${flight.craftName}»` : 'fartøy uten navn'}.</span>}
            </div>
            {!usingBaro && (
              <label className="vp-row">
                <span>GPS-høyde</span>
                <select value={gpsSource} onChange={(e) => onGround(e.target.value as AltitudeSource)}>
                  <option value="gpsRel">Over hjemposisjonen</option>
                  <option value="gpsMsl">Rå, over havet</option>
                </select>
              </label>
            )}
            <div className="vp-row">
              <label htmlFor="alt-offset">Høydejustering, nøyaktig</label>
              <span className="vp-inline">
                <input
                  id="alt-offset"
                  type="number"
                  step={0.5}
                  value={s.altitudeOffset}
                  onChange={(e) => updateSettings({ altitudeOffset: Number(e.target.value) || 0 })}
                  style={{ width: 80 }}
                />
                m
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Drag the route up or down. Updates are batched to one per animation frame. */
function HeightSlider({ value }: { value: number }) {
  const [local, setLocal] = useState(value);
  const frame = useRef(0);
  const pending = useRef(value);
  useEffect(() => setLocal(value), [value]);

  const set = (v: number) => {
    setLocal(v);
    pending.current = v;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      updateSettings({ altitudeOffset: pending.current });
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const min = Math.min(-SLIDER_SPAN, Math.floor(local / 50) * 50 - 50);
  const max = Math.max(SLIDER_SPAN, Math.ceil(local / 50) * 50 + 50);
  const label = `${local > 0 ? '+' : ''}${fixed(local, 1)} m`;
  return (
    <span className="alt-slider" title="Flytt ruta opp eller ned. Dobbeltklikk for å nullstille.">
      <input
        type="range"
        min={min}
        max={max}
        step={0.5}
        value={local}
        aria-label="Flytt ruta opp eller ned"
        aria-valuetext={label}
        onChange={(e) => set(Number(e.target.value))}
        onDoubleClick={() => set(0)}
      />
      <span className="alt-val">{label}</span>
    </span>
  );
}
