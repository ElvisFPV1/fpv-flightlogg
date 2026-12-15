/**
 * Cesium scene for one flight: route, ground track, markers, drone model and cameras.
 * Used by both the interactive map and the video renderer.
 */
import * as Cesium from 'cesium';
import type { Flight, FlightEventKind } from '../model/flight';
import { routeColorValues, routeHeights, ramp, robustRange, sampleFlight, type FlightSample } from '../model/sample';
import type { Settings, BaseLayer, CameraMode } from '../state/settings';
import { droneModelUri } from './droneModel';
import { lowerIndex } from '../model/math';

export const EVENT_COLORS: Record<FlightEventKind, string> = {
  arm: '#22c55e',
  disarm: '#ef4444',
  failsafe: '#f97316',
  'failsafe-end': '#fbbf24',
  mode: '#60a5fa',
  rescue: '#e879f9',
  resume: '#94a3b8',
  imu: '#f43f5e',
  end: '#ef4444',
};

export async function createImagery(layer: BaseLayer, ionToken: string): Promise<Cesium.ImageryProvider> {
  switch (layer) {
    case 'ion':
      if (ionToken) return Cesium.createWorldImageryAsync();
      break;
    case 'osm':
      return new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' });
    case 'kartverket':
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png',
        credit: new Cesium.Credit('© Kartverket'),
        maximumLevel: 18,
      });
  }
  return new Cesium.UrlTemplateImageryProvider({
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    credit: new Cesium.Credit('Flyfoto: Esri, Maxar, Earthstar Geographics, GIS User Community'),
    maximumLevel: 19,
  });
}

export async function createTerrain(settings: Settings): Promise<Cesium.TerrainProvider> {
  if (settings.useTerrain && settings.ionToken) {
    try {
      return await Cesium.createWorldTerrainAsync();
    } catch (e) {
      console.warn('Terreng kunne ikke lastes', e);
    }
  }
  return new Cesium.EllipsoidTerrainProvider();
}

export function configureIon(token: string) {
  if (token) Cesium.Ion.defaultAccessToken = token;
}

export class FlightScene {
  viewer: Cesium.Viewer;
  flight: Flight;
  settings: Settings;
  private route: Cesium.Primitive | null = null;
  private entities: Cesium.Entity[] = [];
  private drone: Cesium.Entity | null = null;
  private positions: Cesium.Cartesian3[] = [];
  private heights: Float32Array = new Float32Array();
  homeTerrainHeight = 0;
  colorRange: { min: number; max: number; unit: string; label: string } | null = null;
  private lastSample: FlightSample | null = null;
  private cameraMode: CameraMode = 'free';

  constructor(viewer: Cesium.Viewer, flight: Flight, settings: Settings) {
    this.viewer = viewer;
    this.flight = flight;
    this.settings = settings;
  }

  /** Sample terrain height at home (0 without terrain). */
  async sampleHomeTerrain() {
    const home = this.flight.home;
    this.homeTerrainHeight = 0;
    if (!home) return;
    const tp = this.viewer.terrainProvider;
    if (tp instanceof Cesium.EllipsoidTerrainProvider) return;
    try {
      const [c] = await Cesium.sampleTerrainMostDetailed(tp, [Cesium.Cartographic.fromDegrees(home.lon, home.lat)]);
      this.homeTerrainHeight = c.height ?? 0;
    } catch (e) {
      console.warn('Klarte ikke å hente terrenghøyde', e);
    }
  }

  /** Height (ellipsoidal) to add to route heights */
  baseHeight() {
    const s = this.settings;
    return (s.altitudeSource === 'gpsMsl' ? 0 : this.homeTerrainHeight) + s.altitudeOffset;
  }

  /** (Re)build route and markers from current settings. */
  build() {
    this.clear();
    const f = this.flight;
    const g = f.gps;
    if (!g || g.count < 2) return;
    const s = this.settings;
    this.heights = routeHeights(f, s.altitudeSource);
    const base = this.baseHeight();
    this.positions = new Array(g.count);
    for (let k = 0; k < g.count; k++) {
      this.positions[k] = Cesium.Cartesian3.fromDegrees(g.lon[k], g.lat[k], base + this.heights[k]);
    }
    // Colours
    const cv = routeColorValues(f, s.colorBy);
    const colors: Cesium.Color[] = new Array(g.count);
    if (cv) {
      const [mn, mx] = robustRange(cv.values);
      this.colorRange = { min: mn, max: mx, unit: cv.unit, label: cv.label };
      for (let k = 0; k < g.count; k++) {
        const [r, gg, b] = ramp((cv.values[k] - mn) / (mx - mn));
        colors[k] = new Cesium.Color(r, gg, b, 1);
      }
    } else {
      this.colorRange = null;
      for (let k = 0; k < g.count; k++) colors[k] = Cesium.Color.fromCssColorString('#ff6a1a');
    }
    this.route = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry: new Cesium.PolylineGeometry({
            positions: this.positions,
            colors,
            colorsPerVertex: true,
            width: 4,
            arcType: Cesium.ArcType.NONE,
          }),
        }),
        appearance: new Cesium.PolylineColorAppearance({ translucent: false }),
        asynchronous: false,
      }),
    );
    // Ground track (shadow)
    if (s.showGroundTrack) {
      const flat = this.positions.map((_, k) => Cesium.Cartesian3.fromDegrees(g.lon[k], g.lat[k], this.homeTerrainHeight));
      const hasTerrain = !(this.viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider);
      this.addEntity({
        polyline: {
          positions: flat,
          width: 2,
          material: Cesium.Color.BLACK.withAlpha(0.45),
          clampToGround: hasTerrain,
        },
      });
    }
    // Home
    if (f.home) {
      this.addEntity({
        position: Cesium.Cartesian3.fromDegrees(f.home.lon, f.home.lat, this.homeTerrainHeight + (s.altitudeSource === 'gpsMsl' ? f.home.altMsl : 0) + s.altitudeOffset),
        point: { pixelSize: 12, color: Cesium.Color.fromCssColorString('#22c55e'), outlineColor: Cesium.Color.WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: {
          text: 'H',
          font: 'bold 14px sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -18),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
    // Events
    for (const e of f.events) {
      if (e.kind === 'mode' || e.kind === 'resume') continue;
      const p = this.positionAt(e.t);
      if (!p) continue;
      this.addEntity({
        position: p,
        point: {
          pixelSize: 10,
          color: Cesium.Color.fromCssColorString(EVENT_COLORS[e.kind]),
          outlineColor: Cesium.Color.WHITE,
          outlineWidth: 1.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: e.label,
          font: '12px sans-serif',
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          pixelOffset: new Cesium.Cartesian2(0, -16),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 3000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
    // Drone
    this.drone = this.addEntity({
      position: this.positions[0],
      model: {
        uri: droneModelUri(f.craftKind),
        minimumPixelSize: 56,
        maximumScale: 400,
        scale: f.craftKind === 'plane' ? 1.2 : 0.8,
      },
    });
    if (this.lastSample) this.update(this.lastSample.t);
  }

  private addEntity(opts: Cesium.Entity.ConstructorOptions) {
    const e = this.viewer.entities.add(opts);
    this.entities.push(e);
    return e;
  }

  clear() {
    if (this.route) {
      this.viewer.scene.primitives.remove(this.route);
      this.route = null;
    }
    for (const e of this.entities) this.viewer.entities.remove(e);
    this.entities = [];
    this.drone = null;
  }

  /** Interpolated route position at time t */
  positionAt(t: number): Cesium.Cartesian3 | null {
    const g = this.flight.gps;
    if (!g || this.positions.length === 0) return null;
    const k = lowerIndex(g.t, t);
    if (k >= g.count - 1 || t <= g.t[0]) return this.positions[Math.min(k, g.count - 1)];
    const f = (t - g.t[k]) / (g.t[k + 1] - g.t[k] || 1);
    return Cesium.Cartesian3.lerp(this.positions[k], this.positions[k + 1], f, new Cesium.Cartesian3());
  }

  /** Move drone + camera to time t. Returns the sample used. */
  update(t: number): FlightSample {
    const s = sampleFlight(this.flight, t);
    this.lastSample = s;
    const pos = this.positionAt(t);
    if (!pos || !this.drone) return s;
    const hpr = new Cesium.HeadingPitchRoll(
      Cesium.Math.toRadians(s.heading - 90),
      Cesium.Math.toRadians(s.pitch),
      Cesium.Math.toRadians(s.roll),
    );
    this.drone.position = new Cesium.ConstantPositionProperty(pos);
    this.drone.orientation = new Cesium.ConstantProperty(Cesium.Transforms.headingPitchRollQuaternion(pos, hpr));
    this.drone.show = this.cameraMode !== 'fpv';
    this.applyCamera(pos, s);
    return s;
  }

  setCameraMode(mode: CameraMode) {
    const prev = this.cameraMode;
    this.cameraMode = mode;
    const ctrl = this.viewer.scene.screenSpaceCameraController;
    if (mode === 'free') {
      this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      ctrl.enableInputs = true;
      if (prev === 'fpv' && this.drone) this.drone.show = true;
    } else {
      ctrl.enableInputs = mode !== 'fpv';
    }
    if (this.lastSample) this.update(this.lastSample.t);
  }

  private applyCamera(pos: Cesium.Cartesian3, s: FlightSample) {
    const cam = this.viewer.camera;
    const st = this.settings;
    switch (this.cameraMode) {
      case 'follow': {
        const heading = s.speed != null && s.speed > 3 && s.course != null && this.flight.attitude.source === 'gps' ? s.course : s.heading;
        cam.lookAt(pos, new Cesium.HeadingPitchRange(Cesium.Math.toRadians(heading), Cesium.Math.toRadians(-15), st.followDistance));
        break;
      }
      case 'top':
        cam.lookAt(pos, new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-89.9), Math.max(150, st.followDistance * 5)));
        break;
      case 'fpv':
        cam.lookAtTransform(Cesium.Matrix4.IDENTITY);
        cam.setView({
          destination: pos,
          orientation: {
            heading: Cesium.Math.toRadians(s.heading),
            pitch: Cesium.Math.toRadians(s.pitch + (this.flight.craftKind === 'quad' ? st.fpvUptilt : 0)),
            roll: Cesium.Math.toRadians(s.roll),
          },
        });
        break;
    }
  }

  /** Fly the free camera to show the whole route */
  async zoomToRoute(duration = 1.5) {
    if (this.positions.length === 0) return;
    const bs = Cesium.BoundingSphere.fromPoints(this.positions);
    this.viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    this.viewer.camera.flyToBoundingSphere(bs, {
      duration,
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-35), Math.max(bs.radius * 2.6, 120)),
    });
  }

  /** Nearest GPS sample time to a screen position (within maxPx), for click-to-seek */
  pickTime(screen: Cesium.Cartesian2, maxPx = 18): number | null {
    const g = this.flight.gps;
    if (!g) return null;
    let best = -1;
    let bestD = maxPx * maxPx;
    const tmp = new Cesium.Cartesian2();
    for (let k = 0; k < this.positions.length; k++) {
      const w = Cesium.SceneTransforms.worldToWindowCoordinates(this.viewer.scene, this.positions[k], tmp);
      if (!w) continue;
      const d = (w.x - screen.x) ** 2 + (w.y - screen.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best >= 0 ? g.t[best] : null;
  }
}
