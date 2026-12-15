import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import type { FlightScene } from './scene';
import { ionTokenOf, updateSettings, useSettings, type BaseLayer, type Buildings } from '../state/settings';

/** Zoom / rotate / tilt buttons and a compass, bottom right of the map. */
export function MapControls({ viewer, scene }: { viewer: Cesium.Viewer | null; scene: () => FlightScene | null }) {
  const needle = useRef<HTMLSpanElement>(null);
  const s = useSettings();

  // Rotate the compass needle with the camera
  useEffect(() => {
    if (!viewer) return;
    let last = NaN;
    const off = viewer.scene.postRender.addEventListener(() => {
      const h = Cesium.Math.toDegrees(viewer.camera.heading);
      if (Math.abs(h - last) < 0.5 || !needle.current) return;
      last = h;
      needle.current.style.transform = `rotate(${-h}deg)`;
    });
    return () => off();
  }, [viewer]);

  // Holding a button repeats the action
  const hold = (fn: () => void) => {
    let timer: number | undefined;
    const stop = () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerup', stop);
    };
    return {
      onPointerDown: (e: React.PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault(); // don't take focus, so Space keeps meaning play/pause
        fn();
        window.clearInterval(timer);
        timer = window.setInterval(fn, 90);
        window.addEventListener('pointerup', stop);
      },
      onPointerLeave: stop,
      // keyboard users (Tab + Enter/Space) get one step per press
      onClick: (e: React.MouseEvent) => {
        if (e.detail === 0) fn();
      },
    };
  };

  const fpv = s.cameraMode === 'fpv';
  const compassTitle = s.cameraMode === 'free' ? 'Nord opp' : 'Tilbake til standard vinkel';

  return (
    <div className="map-controls" aria-label="Kartkontroller">
      <button className="mc" title={compassTitle} aria-label={compassTitle} disabled={fpv} onPointerDown={(e) => e.preventDefault()} onClick={() => scene()?.resetNorth()}>
        <span className="needle" ref={needle}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M12 2 L16 12 L12 10.5 L8 12 Z" fill="#ef4444" />
            <path d="M12 22 L8 12 L12 13.5 L16 12 Z" fill="#cbd5e1" />
          </svg>
        </span>
      </button>
      <div className="mc-group">
        <button className="mc" title="Zoom inn" aria-label="Zoom inn" disabled={fpv} {...hold(() => scene()?.zoom(0.8))}>
          <Icon d="M12 5v14M5 12h14" />
        </button>
        <button className="mc" title="Zoom ut" aria-label="Zoom ut" disabled={fpv} {...hold(() => scene()?.zoom(1.25))}>
          <Icon d="M5 12h14" />
        </button>
      </div>
      <div className="mc-pad" aria-label="Roter og vipp">
        <button className="mc up" title="Se mer ovenfra" aria-label="Se mer ovenfra" disabled={fpv} {...hold(() => scene()?.tilt(5))}>
          <Icon d="M6 15l6-6 6 6" />
        </button>
        <button className="mc left" title="Roter mot venstre" aria-label="Roter mot venstre" disabled={fpv} {...hold(() => scene()?.orbit(-6))}>
          <Icon d="M15 6l-6 6 6 6" />
        </button>
        <button className="mc right" title="Roter mot høyre" aria-label="Roter mot høyre" disabled={fpv} {...hold(() => scene()?.orbit(6))}>
          <Icon d="M9 6l6 6-6 6" />
        </button>
        <button className="mc down" title="Se mer fra siden" aria-label="Se mer fra siden" disabled={fpv} {...hold(() => scene()?.tilt(-5))}>
          <Icon d="M6 9l6 6 6-6" />
        </button>
      </div>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const BASES: { id: BaseLayer; label: string; note?: string; ion?: boolean }[] = [
  { id: 'esri', label: 'Flyfoto (Esri)' },
  { id: 'ion', label: 'Flyfoto (Bing)', note: 'krever token', ion: true },
  { id: 'kartverket', label: 'Topo (Kartverket)', note: 'stedsnavn' },
  { id: 'osm', label: 'OpenStreetMap', note: 'gater og husnummer' },
];

const BUILDINGS: { id: Buildings; label: string }[] = [
  { id: 'off', label: 'Av' },
  { id: 'osm', label: 'Enkle bygg (OSM)' },
  { id: 'google', label: 'Fotorealistisk 3D (Google)' },
];

/** Layer button top right of the map with base maps and overlays. */
export function LayerPicker() {
  const s = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const hasToken = !!ionTokenOf(s);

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

  return (
    <div className="layer-picker" ref={ref}>
      <button className={`mc layer-btn${open ? ' on' : ''}`} title="Kartlag" aria-label="Kartlag" aria-expanded={open} onPointerDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3 2 8l10 5 10-5-10-5Z" />
          <path d="m2 13 10 5 10-5" />
          <path d="m2 17.5 10 5 10-5" opacity=".55" />
        </svg>
      </button>
      {open && (
        <div className="layer-menu" role="dialog" aria-label="Kartlag">
          <div className="lm-title">Bakgrunn</div>
          {BASES.map((b) => {
            const disabled = b.ion && !hasToken;
            return (
              <label key={b.id} className={`lm-row${disabled ? ' disabled' : ''}`}>
                <input type="radio" name="base" checked={s.baseLayer === b.id} disabled={disabled} onChange={() => updateSettings({ baseLayer: b.id })} />
                <span>{b.label}</span>
                {b.note && <em>{b.note}</em>}
              </label>
            );
          })}
          <div className="lm-title">Lag oppå</div>
          <label className="lm-row">
            <input type="checkbox" checked={s.showLabels} onChange={(e) => updateSettings({ showLabels: e.target.checked })} />
            <span>Stedsnavn og veier</span>
          </label>
          <label className={`lm-row${hasToken ? '' : ' disabled'}`}>
            <input type="checkbox" checked={s.useTerrain} disabled={!hasToken} onChange={(e) => updateSettings({ useTerrain: e.target.checked })} />
            <span>3D-terreng</span>
          </label>
          <div className="lm-title">3D-bygg</div>
          {BUILDINGS.map((b) => {
            const disabled = b.id !== 'off' && !hasToken;
            return (
              <label key={b.id} className={`lm-row${disabled ? ' disabled' : ''}`}>
                <input type="radio" name="buildings" checked={s.buildings === b.id} disabled={disabled} onChange={() => updateSettings({ buildings: b.id })} />
                <span>{b.label}</span>
              </label>
            );
          })}
          {!hasToken && <p className="lm-note">Bing, terreng og 3D-bygg krever et gratis Cesium ion-token under Innstillinger.</p>}
          {s.buildings === 'google' && hasToken && <p className="lm-note">Google 3D finnes mest i større byer. Bakgrunnskartet skjules mens det er på.</p>}
        </div>
      )}
    </div>
  );
}
