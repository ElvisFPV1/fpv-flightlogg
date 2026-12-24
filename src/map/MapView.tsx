import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Flight } from '../model/flight';
import { fixed, fmtTime } from '../ui/format';
import { creditText, drawOverlays, prepareMinimap } from '../video/overlays';
import { FlightScene, addBuildings, applyImagery, configureIon, createTerrain } from './scene';
import { playback } from '../state/playback';
import { getSettings, ionTokenOf, updateSettings, useSettings } from '../state/settings';
import { HudOverlay } from '../ui/HudOverlay';
import { MapToolbar } from './MapToolbar';
import { LayerPicker, MapControls } from './MapControls';
import { CoordBox } from '../ui/CoordBox';

/** `craftKind` may be the user's choice; `flight` stays the log's own object so switching model doesn't rebuild the map. */
export default function MapView({ flight, craftKind }: { flight: Flight; craftKind: Flight['craftKind'] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const sceneRef = useRef<FlightScene | null>(null);
  const settings = useSettings();
  const [ready, setReady] = useState(false);
  const [legend, setLegend] = useState<FlightScene['colorRange']>(null);
  const [error, setError] = useState<string | null>(null);
  const craftRef = useRef(craftKind);
  craftRef.current = craftKind;
  const layerKey = `${settings.baseLayer}|${settings.showLabels}|${ionTokenOf(settings)}`;
  const terrainKey = `${settings.useTerrain}|${settings.buildings !== 'off'}|${ionTokenOf(settings)}`;
  const buildingsKey = `${settings.buildings}|${ionTokenOf(settings)}`;

  // Create viewer once
  useEffect(() => {
    if (!containerRef.current) return;
    configureIon(ionTokenOf(settings));
    const viewer = new Cesium.Viewer(containerRef.current, {
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      baseLayer: false,
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    });
    viewer.scene.globe.depthTestAgainstTerrain = false;
    viewer.scene.globe.enableLighting = false;
    viewer.scene.fog.enabled = true;
    if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
    viewerRef.current = viewer;
    setReady(true);
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((e: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const t = sceneRef.current?.pickTime(e.position);
      if (t != null) playback.seek(t);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    return () => {
      handler.destroy();
      viewer.destroy();
      viewerRef.current = null;
      sceneRef.current = null;
      setReady(false);
    };
  }, []);

  // Imagery
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    let cancelled = false;
    configureIon(ionTokenOf(settings));
    applyImagery(viewer, settings).catch((e) => {
      if (!cancelled) setError(`Kartlag kunne ikke lastes: ${e?.message ?? e}`);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, layerKey]);

  // 3D buildings
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    let tileset: Cesium.Cesium3DTileset | null = null;
    let cancelled = false;
    configureIon(ionTokenOf(settings));
    addBuildings(viewer, settings)
      .then((ts) => {
        if (cancelled && ts && !viewer.isDestroyed()) viewer.scene.primitives.remove(ts);
        else {
          tileset = ts;
          // The visible ground changed: put the route start back on it
          const scene = sceneRef.current;
          if (ts && scene) scene.groundOffset(getSettings().altitudeSource).then((offset) => !cancelled && updateSettings({ altitudeOffset: offset }));
        }
      })
      .catch((e) => {
        if (!cancelled) setError(`3D-bygg kunne ikke lastes: ${e?.message ?? e}`);
      });
    return () => {
      cancelled = true;
      if (tileset && !viewer.isDestroyed()) viewer.scene.primitives.remove(tileset);
      if (!viewer.isDestroyed()) viewer.scene.globe.show = true;
    };
  }, [ready, buildingsKey]);

  // Terrain + scene (rebuild when flight or terrain changes)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    let cancelled = false;
    (async () => {
      configureIon(ionTokenOf(settings));
      const terrain = await createTerrain(settings);
      if (cancelled || viewer.isDestroyed()) return;
      viewer.terrainProvider = terrain;
      viewer.scene.globe.depthTestAgainstTerrain = !(terrain instanceof Cesium.EllipsoidTerrainProvider);
      sceneRef.current?.clear();
      const scene = new FlightScene(viewer, flight, settings);
      sceneRef.current = scene;
      await scene.sampleHomeTerrain();
      if (cancelled) return;
      // Start every flight (and every terrain change) with the route's first point on the ground
      const offset = await scene.groundOffset(getSettings().altitudeSource);
      if (cancelled) return;
      scene.settings = { ...getSettings(), altitudeOffset: offset };
      scene.craftKind = craftRef.current;
      if (offset !== getSettings().altitudeOffset) updateSettings({ altitudeOffset: offset });
      scene.build();
      setLegend(scene.colorRange);
      scene.setCameraMode(settings.cameraMode);
      scene.update(playback.t);
      if (settings.cameraMode === 'free') scene.zoomToRoute(0.8);
    })().catch((e) => setError(`Kartet kunne ikke bygges: ${e?.message ?? e}`));
    return () => {
      cancelled = true;
    };
  }, [ready, flight, terrainKey]);

  // Route-affecting settings
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.settings = settings;
    scene.craftKind = craftKind;
    scene.build();
    setLegend(scene.colorRange);
  }, [settings.altitudeSource, settings.altitudeOffset, settings.colorBy, settings.showGroundTrack, settings.showCurtain, craftKind]);

  // Camera settings
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.settings = settings;
    scene.setCameraMode(settings.cameraMode);
  }, [settings.cameraMode, settings.fpvUptilt]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.settings = settings;
    scene.resetView();
    scene.update(playback.t);
  }, [settings.followDistance]);

  // Keys 1-4 pick the camera
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && (el as HTMLInputElement).type !== 'range')) return;
      const mode = ({ '1': 'free', '2': 'follow', '3': 'top', '4': 'fpv' } as const)[e.key as '1' | '2' | '3' | '4'];
      if (mode) updateSettings({ cameraMode: mode });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** Save the map as it looks now, at screen resolution, with the figures drawn on */
  const snapshot = async () => {
    const viewer = viewerRef.current;
    const scene = sceneRef.current;
    if (!viewer || !scene) return;
    const canvas = document.createElement('canvas');
    canvas.width = viewer.canvas.width;
    canvas.height = viewer.canvas.height;
    const ctx = canvas.getContext('2d')!;
    const sample = scene.update(playback.t);
    // The WebGL picture is only there until the browser has shown it, so copy it at once
    viewer.render();
    ctx.drawImage(viewer.canvas, 0, 0);
    const s = getSettings();
    drawOverlays(ctx, canvas.width, canvas.height, sample, flight, { stats: true, minimap: true, time: true }, prepareMinimap(flight), creditText(s, s.buildings !== 'off'));
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
    if (!blob) throw new Error('nettleseren laget ikke noe bilde');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(flight.craftName || 'flytur').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${fmtTime(playback.t, 0).replace(':', '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  // Playback
  useEffect(() => playback.subscribe((t) => sceneRef.current?.update(t)), []);

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="cesium-container" />
      <MapToolbar
        flight={flight}
        craftKind={craftKind}
        onSnapshot={() => snapshot().catch((e) => setError(`Bildet kunne ikke lagres: ${e?.message ?? e}`))}
        onZoomRoute={() => {
          if (settings.cameraMode !== 'free') return;
          sceneRef.current?.zoomToRoute();
        }}
        onGround={async (source) => {
          const scene = sceneRef.current;
          if (!scene) {
            updateSettings({ altitudeSource: source });
            return;
          }
          updateSettings({ altitudeSource: source, altitudeOffset: await scene.groundOffset(source) });
        }}
      />
      <LayerPicker />
      <MapControls viewer={ready ? viewerRef.current : null} scene={() => sceneRef.current} />
      {legend && <Legend range={legend} />}
      <div className="hud-stack">
        <CoordBox flight={flight} />
        <HudOverlay flight={flight} />
      </div>
      {error && (
        <button className="map-error" onClick={() => setError(null)} title="Lukk">
          {error}
        </button>
      )}
    </div>
  );
}

function Legend({ range }: { range: NonNullable<FlightScene['colorRange']> }) {
  // Voltage spans a few volts, so whole numbers would hide the range
  const digits = range.max - range.min < 10 ? 1 : 0;
  return (
    <div className="legend">
      <div className="legend-title">{range.label}</div>
      <div className="legend-bar" />
      <div className="legend-scale">
        <span>
          {fixed(range.min, digits)} {range.unit}
        </span>
        <span>
          {fixed(range.max, digits)} {range.unit}
        </span>
      </div>
    </div>
  );
}
