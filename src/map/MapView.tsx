import { useEffect, useRef, useState } from 'react';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { Flight } from '../model/flight';
import { FlightScene, configureIon, createImagery, createTerrain } from './scene';
import { playback } from '../state/playback';
import { getSettings, updateSettings, useSettings } from '../state/settings';
import { HudOverlay } from '../ui/HudOverlay';
import { MapToolbar } from './MapToolbar';

export function MapView({ flight }: { flight: Flight }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const sceneRef = useRef<FlightScene | null>(null);
  const settings = useSettings();
  const [ready, setReady] = useState(false);
  const [legend, setLegend] = useState<FlightScene['colorRange']>(null);
  const [error, setError] = useState<string | null>(null);
  const layerKey = `${settings.baseLayer}|${settings.ionToken}`;
  const terrainKey = `${settings.useTerrain}|${settings.ionToken}`;

  // Create viewer once
  useEffect(() => {
    if (!containerRef.current) return;
    configureIon(settings.ionToken);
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
    configureIon(settings.ionToken);
    createImagery(settings.baseLayer, settings.ionToken)
      .then((provider) => {
        if (cancelled || viewer.isDestroyed()) return;
        viewer.imageryLayers.removeAll();
        viewer.imageryLayers.addImageryProvider(provider);
      })
      .catch((e) => setError(`Kartlag kunne ikke lastes: ${e?.message ?? e}`));
    return () => {
      cancelled = true;
    };
  }, [ready, layerKey]);

  // Terrain + scene (rebuild when flight or terrain changes)
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !ready) return;
    let cancelled = false;
    (async () => {
      configureIon(settings.ionToken);
      const terrain = await createTerrain(settings);
      if (cancelled || viewer.isDestroyed()) return;
      viewer.terrainProvider = terrain;
      viewer.scene.globe.depthTestAgainstTerrain = !(terrain instanceof Cesium.EllipsoidTerrainProvider);
      sceneRef.current?.clear();
      const scene = new FlightScene(viewer, flight, settings);
      sceneRef.current = scene;
      await scene.sampleHomeTerrain();
      if (cancelled) return;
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
  }, [settings.cameraMode, settings.followDistance, settings.fpvUptilt]);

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
        onAlignTerrain={() => alignToTerrain(sceneRef.current)}
      />
      {legend && <Legend range={legend} />}
      <HudOverlay flight={flight} />
      {error && (
        <div className="map-error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  );
}

/** Set the manual offset so the start of the route sits on the terrain at home. */
function alignToTerrain(scene: FlightScene | null) {
  if (!scene?.flight.gps) return;
  const s = getSettings();
  const g = scene.flight.gps;
  // gpsMsl uses raw GPS heights: offset = terrain - first GPS height. Relative modes start at terrain.
  const offset = s.altitudeSource === 'gpsMsl' ? scene.homeTerrainHeight - g.altMsl[0] : 0;
  updateSettings({ altitudeOffset: Math.round(offset * 10) / 10 });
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
