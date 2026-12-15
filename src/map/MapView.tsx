import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Flight } from '../model/flight';
import { FlightScene, addBuildings, applyImagery, configureIon, createTerrain } from './scene';
import { playback } from '../state/playback';
import { getSettings, ionTokenOf, updateSettings, useSettings } from '../state/settings';
import { HudOverlay } from '../ui/HudOverlay';
import { MapToolbar } from './MapToolbar';
import { LayerPicker, MapControls } from './MapControls';
import { CoordBox } from '../ui/CoordBox';

export function MapView({ flight }: { flight: Flight }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const sceneRef = useRef<FlightScene | null>(null);
  const settings = useSettings();
  const [ready, setReady] = useState(false);
  const [legend, setLegend] = useState<FlightScene['colorRange']>(null);
  const [error, setError] = useState<string | null>(null);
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
    scene.build();
    setLegend(scene.colorRange);
  }, [settings.altitudeSource, settings.altitudeOffset, settings.colorBy, settings.showGroundTrack]);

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

  // Playback
  useEffect(() => playback.subscribe((t) => sceneRef.current?.update(t)), []);

  return (
    <div className="map-wrap">
      <div ref={containerRef} className="cesium-container" />
      <MapToolbar
        flight={flight}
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
        <div className="map-error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  );
}

function Legend({ range }: { range: NonNullable<FlightScene['colorRange']> }) {
  return (
    <div className="legend">
      <div className="legend-title">{range.label}</div>
      <div className="legend-bar" />
      <div className="legend-scale">
        <span>
          {range.min.toFixed(0)} {range.unit}
        </span>
        <span>
          {range.max.toFixed(0)} {range.unit}
        </span>
      </div>
    </div>
  );
}
