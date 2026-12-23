/**
 * Cesium scene for one flight: route, ground track, markers, drone model and cameras.
 * Used by both the interactive map and the video renderer.
 */
import * as Cesium from 'cesium';
import type { Flight } from '../model/flight';
import { EVENT_COLORS } from '../ui/eventColors';
import { mainAt, routeColorValues, routeHeights, ramp, robustRange, sampleFlight, type FlightSample } from '../model/sample';
import { getSettings, ionTokenOf, type Settings, type BaseLayer, type CameraMode, type AltitudeSource } from '../state/settings';
import { controlNodes, droneModelUri, DISC_NODES, PROP_NODES } from './droneModel';
import { interpAt, lowerIndex } from '../model/math';
import { smoothTrack } from './smoothTrack';

export async function createImagery(layer: BaseLayer, ionToken: string): Promise<Cesium.ImageryProvider> {
  switch (layer) {
    case 'ion':
      if (ionToken) return Cesium.createWorldImageryAsync();
      break;
    case 'osm':
      return new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/', maximumLevel: 19 });
    case 'kartverket':
      return new Cesium.UrlTemplateImageryProvider({
        url: 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png',
        credit: new Cesium.Credit('© Kartverket'),
        maximumLevel: 18,
      });
  }
  // Esri via the MapServer API: Cesium then discards Esri's "Map data not yet available"
  // placeholder tiles and keeps showing the sharpest real tile, so the map no longer
  // disappears when zooming in close.
  try {
    return await Cesium.ArcGisMapServerImageryProvider.fromUrl(ESRI_IMAGERY, {
      credit: new Cesium.Credit('Flyfoto: Esri, Maxar, Earthstar Geographics, GIS User Community'),
    });
  } catch (e) {
    console.warn('Esri MapServer utilgjengelig, bruker flisadresse direkte', e);
    return new Cesium.UrlTemplateImageryProvider({
      url: `${ESRI_IMAGERY}/tile/{z}/{y}/{x}`,
      credit: new Cesium.Credit('Flyfoto: Esri, Maxar, Earthstar Geographics, GIS User Community'),
      maximumLevel: 19,
    });
  }
}

const ESRI_IMAGERY = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';

/** Transparent overlays with roads, place names and boundaries (for aerial imagery). */
export function createLabelOverlays(): Cesium.ImageryProvider[] {
  const ref = (name: string) =>
    new Cesium.UrlTemplateImageryProvider({
      url: `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/${name}/MapServer/tile/{z}/{y}/{x}`,
      credit: new Cesium.Credit('Navn og veier: Esri'),
      maximumLevel: 19,
    });
  return [ref('World_Transportation'), ref('World_Boundaries_and_Places')];
}

/** Base imagery plus optional label overlays, replacing whatever the viewer shows. */
export async function applyImagery(viewer: Cesium.Viewer, settings: Settings) {
  const base = await createImagery(settings.baseLayer, ionTokenOf(settings));
  if (viewer.isDestroyed()) return;
  viewer.imageryLayers.removeAll();
  viewer.imageryLayers.addImageryProvider(base);
  if (settings.showLabels) for (const p of createLabelOverlays()) viewer.imageryLayers.addImageryProvider(p);
}

export async function createTerrain(settings: Settings): Promise<Cesium.TerrainProvider> {
  // 3D buildings sit on real ground heights, so they always need the world terrain.
  if ((settings.useTerrain || settings.buildings !== 'off') && ionTokenOf(settings)) {
    try {
      return await Cesium.createWorldTerrainAsync();
    } catch (e) {
      console.warn('Terreng kunne ikke lastes', e);
    }
  }
  return new Cesium.EllipsoidTerrainProvider();
}

/** Add 3D buildings (Cesium OSM Buildings or Google Photorealistic 3D Tiles). */
export async function addBuildings(viewer: Cesium.Viewer, settings: Settings): Promise<Cesium.Cesium3DTileset | null> {
  viewer.scene.globe.show = true;
  if (settings.buildings === 'off' || !ionTokenOf(settings)) return null;
  const tileset =
    settings.buildings === 'google'
      ? await Cesium.createGooglePhotorealistic3DTileset()
      : await Cesium.createOsmBuildingsAsync();
  if (viewer.isDestroyed()) return null;
  viewer.scene.primitives.add(tileset);
  // Google's mesh carries its own ground and imagery; the globe would only poke through.
  if (settings.buildings === 'google') viewer.scene.globe.show = false;
  return tileset;
}

export function configureIon(token: string) {
  if (token) Cesium.Ion.defaultAccessToken = token;
}

export class FlightScene {
  viewer: Cesium.Viewer;
  flight: Flight;
  settings: Settings;
  /** Model and FPV rules to use; may differ from the log's own guess */
  craftKind: Flight['craftKind'];
  private route: Cesium.Primitive | null = null;
  private curtain: Cesium.Primitive | null = null;
  private entities: Cesium.Entity[] = [];
  private drone: Cesium.Entity | null = null;
  /** Drawn route: the GPS points with a smooth curve filled in between, and the time of each point */
  private positions: Cesium.Cartesian3[] = [];
  private times: Float64Array = new Float64Array();
  private heights: Float32Array = new Float32Array();
  homeTerrainHeight = 0;
  colorRange: { min: number; max: number; unit: string; label: string } | null = null;
  private lastSample: FlightSample | null = null;
  private cameraMode: CameraMode = 'free';
  /** Follow/top view the user can change (mouse or buttons) while it tracks the drone */
  private view = { headingOffset: 0, pitch: -15, range: 40 };
  /** What applyCamera last set, to detect mouse changes between frames */
  private applied: { heading: number; pitch: number; range: number } | null = null;
  /** Arm/disarm times, sorted, for the propeller animation */
  private armChanges: { t: number; armed: boolean }[] = [];
  /** Propeller animation: accumulated angle (rad), rate (rev/s) at the current time, last clock reading */
  private spin = { angle: 0, rate: 0, last: NaN };
  /** Control surface commands (-1..1) at the current time: plane ailerons, elevator, rudder */
  private controls: Record<string, number> = { ctrlAileron: 0, ctrlElevator: 0, ctrlRudder: 0 };
  /**
   * Clock (s) that drives the propeller animation. The interactive map uses wall-clock time so the
   * props keep turning while paused on an armed moment; the video renderer sets it to flight time.
   */
  spinClock: () => number = () => performance.now() / 1000;

  constructor(viewer: Cesium.Viewer, flight: Flight, settings: Settings) {
    this.viewer = viewer;
    this.flight = flight;
    this.settings = settings;
    this.craftKind = flight.craftKind;
    this.armChanges = flight.events
      .filter((e) => e.kind === 'arm' || e.kind === 'disarm')
      .map((e) => ({ t: e.t, armed: e.kind === 'arm' }))
      .sort((a, b) => a.t - b.t);
  }

  /** Armed at time t (from arm/disarm events; logs start at arming) */
  armedAt(t: number) {
    let armed = false;
    for (const c of this.armChanges) {
      if (c.t > t) break;
      armed = c.armed;
    }
    return armed;
  }

  /** Advance the propeller angle to the current clock reading */
  private advanceSpin() {
    const now = this.spinClock();
    const dt = Number.isFinite(this.spin.last) ? Math.min(Math.max(now - this.spin.last, 0), 0.2) : 0;
    this.spin.last = now;
    this.spin.angle = (this.spin.angle + dt * this.spin.rate * Math.PI * 2) % (Math.PI * 2);
  }

  /** Node transformations that spin the props (alternating direction) and show the blur discs while spinning */
  private propTransforms(kind: 'quad' | 'plane') {
    const axis = kind === 'plane' ? Cesium.Cartesian3.UNIT_Z : Cesium.Cartesian3.UNIT_Y;
    const out: Record<string, Cesium.NodeTransformationProperty> = {};
    PROP_NODES[kind].forEach((name, i) => {
      const dir = kind === 'plane' || i % 2 === 0 ? 1 : -1;
      const q = new Cesium.Quaternion();
      out[name] = new Cesium.NodeTransformationProperty({
        rotation: new Cesium.CallbackProperty(() => {
          this.advanceSpin();
          return Cesium.Quaternion.fromAxisAngle(axis, dir * this.spin.angle, q);
        }, false),
      });
    });
    // Control surfaces turn about their hinge line by the logged command
    for (const c of controlNodes(kind)) {
      const axis = new Cesium.Cartesian3(...c.axis);
      const q = new Cesium.Quaternion();
      const k = (c.sign * c.maxDeg * Math.PI) / 180;
      out[c.name] = new Cesium.NodeTransformationProperty({
        rotation: new Cesium.CallbackProperty(() => Cesium.Quaternion.fromAxisAngle(axis, k * (this.controls[c.key] ?? 0), q), false),
      });
    }
    const shown = new Cesium.Cartesian3(1, 1, 1);
    const hidden = new Cesium.Cartesian3(0.001, 0.001, 0.001);
    for (const name of DISC_NODES[kind]) {
      out[name] = new Cesium.NodeTransformationProperty({
        scale: new Cesium.CallbackProperty(() => (this.spin.rate > 0 ? shown : hidden), false),
      });
    }
    return out;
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

  /**
   * Offset (m) that puts the first route point on the terrain under it, for the given altitude source.
   * Without terrain the ground is the ellipsoid (height 0).
   */
  async groundOffset(source: AltitudeSource): Promise<number> {
    const g = this.flight.gps;
    if (!g || g.count === 0) return 0;
    const heights = routeHeights(this.flight, source);
    let ground: number | null = null;
    // With Google photorealistic 3D the visible ground is the 3D tiles, not the terrain model
    if (getSettings().buildings === 'google') {
      try {
        const exclude = [...(this.route ? [this.route] : []), ...(this.curtain ? [this.curtain] : []), ...this.entities];
        const [c] = await this.viewer.scene.sampleHeightMostDetailed([Cesium.Cartographic.fromDegrees(g.lon[0], g.lat[0])], exclude);
        if (c?.height != null && Number.isFinite(c.height)) ground = c.height;
      } catch (e) {
        console.warn('Klarte ikke å måle høyden på 3D-flisene', e);
      }
    }
    const tp = this.viewer.terrainProvider;
    if (ground == null && tp instanceof Cesium.EllipsoidTerrainProvider) ground = 0;
    if (ground == null) {
      try {
        const [c] = await Cesium.sampleTerrainMostDetailed(tp, [Cesium.Cartographic.fromDegrees(g.lon[0], g.lat[0])]);
        ground = c.height ?? 0;
      } catch (e) {
        console.warn('Klarte ikke å hente terrenghøyde ved start', e);
        ground = this.homeTerrainHeight;
      }
    }
    const base = source === 'gpsMsl' ? 0 : this.homeTerrainHeight;
    return Math.round((ground - base - heights[0]) * 2) / 2;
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
    const points: Cesium.Cartesian3[] = new Array(g.count);
    for (let k = 0; k < g.count; k++) {
      points[k] = Cesium.Cartesian3.fromDegrees(g.lon[k], g.lat[k], base + this.heights[k]);
    }
    ({ t: this.times, p: this.positions } = smoothTrack(g.t, points, (x, y, z) => new Cesium.Cartesian3(x, y, z)));
    const count = this.positions.length;
    // Colours
    const cv = routeColorValues(f, s.colorBy);
    const colors: Cesium.Color[] = new Array(count);
    if (cv) {
      const [mn, mx] = robustRange(cv.values);
      this.colorRange = { min: mn, max: mx, unit: cv.unit, label: cv.label };
      for (let k = 0; k < count; k++) {
        const [r, gg, b] = ramp((interpAt(g.t, cv.values, this.times[k]) - mn) / (mx - mn));
        colors[k] = new Cesium.Color(r, gg, b, 1);
      }
    } else {
      this.colorRange = null;
      for (let k = 0; k < count; k++) colors[k] = Cesium.Color.fromCssColorString('#ffbb00');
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
    if (s.showCurtain) this.addCurtain();
    // Ground track (shadow)
    if (s.showGroundTrack) {
      const flat = Array.from(g.lon, (lon, k) => Cesium.Cartesian3.fromDegrees(lon, g.lat[k], this.homeTerrainHeight));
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
          // Arm usually sits on top of the home marker, whose label is above it
          pixelOffset: new Cesium.Cartesian2(0, e.kind === 'arm' ? 20 : -16),
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 3000),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
    // Drone
    this.drone = this.addEntity({
      position: this.positions[0],
      model: {
        uri: droneModelUri(this.craftKind),
        minimumPixelSize: 56,
        maximumScale: 400,
        scale: this.craftKind === 'plane' ? 1.3 : 0.8,
        nodeTransformations: new Cesium.PropertyBag(this.propTransforms(this.craftKind)),
      },
    });
    if (this.lastSample) this.update(this.lastSample.t);
  }

  /** See-through wall from the route to the ground, which makes height readable from any angle */
  private addCurtain() {
    const ground = this.homeTerrainHeight;
    const top: Cesium.Cartesian3[] = [];
    let prev: Cesium.Cartesian3 | null = null;
    for (const p of this.positions) {
      // Points closer than 1 m add nothing but vertices
      if (prev && Cesium.Cartesian3.distanceSquared(prev, p) < 1) continue;
      top.push(p);
      prev = p;
    }
    if (top.length < 2) return;
    const carto = new Cesium.Cartographic();
    const heights = top.map((p) => Cesium.Cartographic.fromCartesian(p, undefined, carto).height);
    const geometry = Cesium.WallGeometry.createGeometry(
      new Cesium.WallGeometry({ positions: top, minimumHeights: heights.map((h) => Math.min(h, ground)), vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT }),
    );
    if (!geometry) return; // hovering on one spot gives no wall
    this.curtain = this.viewer.scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry,
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString('#ffbb00').withAlpha(0.16)) },
        }),
        appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
        asynchronous: false,
        allowPicking: false,
      }),
    );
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
    if (this.curtain) {
      this.viewer.scene.primitives.remove(this.curtain);
      this.curtain = null;
    }
    for (const e of this.entities) this.viewer.entities.remove(e);
    this.entities = [];
    this.drone = null;
  }

  /** Interpolated route position at time t */
  positionAt(t: number): Cesium.Cartesian3 | null {
    const g = this.flight.gps;
    if (!g || this.positions.length === 0) return null;
    const { times } = this;
    const k = lowerIndex(times, t);
    if (k >= times.length - 1 || t <= times[0]) return this.positions[k];
    const f = (t - times[k]) / (times[k + 1] - times[k] || 1);
    return Cesium.Cartesian3.lerp(this.positions[k], this.positions[k + 1], f, new Cesium.Cartesian3());
  }

  /** Move drone + camera to time t. Returns the sample used. */
  update(t: number): FlightSample {
    const s = sampleFlight(this.flight, t);
    this.lastSample = s;
    // Idle spin when armed, faster with throttle (a readable 1.5-7.5 rev/s, not real RPM)
    const thr = s.throttle != null ? Math.min(Math.max(s.throttle, 0), 100) : 30;
    this.spin.rate = this.armedAt(t) ? 1.5 + thr * 0.06 : 0;
    for (const key of Object.keys(this.controls)) {
      const v = mainAt(this.flight, key, t);
      this.controls[key] = v != null && Number.isFinite(v) ? Math.min(Math.max(v / 100, -1), 1) : 0;
    }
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
    if (mode !== prev || !this.applied) this.resetView();
    if (this.lastSample) this.update(this.lastSample.t);
  }

  get mode() {
    return this.cameraMode;
  }

  /** Default distance/angle for follow and top view */
  resetView() {
    const st = this.settings;
    this.view =
      this.cameraMode === 'top'
        ? { headingOffset: 0, pitch: -89.9, range: Math.max(150, st.followDistance * 5) }
        : { headingOffset: 0, pitch: -15, range: st.followDistance };
    this.applied = null;
  }

  /** Read back mouse orbit/zoom done since the last frame (camera is in the drone's ENU frame). */
  private syncViewFromCamera() {
    const cam = this.viewer.camera;
    const a = this.applied;
    if (!a || Cesium.Matrix4.equals(cam.transform, Cesium.Matrix4.IDENTITY)) return;
    const o = cam.position;
    const r = Cesium.Cartesian3.magnitude(o);
    if (!(r > 0.1)) return;
    const pitch = -Cesium.Math.toDegrees(Math.asin(Cesium.Math.clamp(o.z / r, -1, 1)));
    const heading = Cesium.Math.toDegrees(Math.atan2(-o.x, -o.y));
    const dh = ((heading - a.heading + 540) % 360) - 180;
    if (Math.abs(dh) < 0.05 && Math.abs(pitch - a.pitch) < 0.05 && Math.abs(r - a.range) < a.range * 0.002) return;
    this.view.headingOffset += dh;
    this.view.pitch = pitch;
    this.view.range = r;
  }

  private followHeading(s: FlightSample) {
    if (s.speed != null && s.speed > 3 && s.course != null && this.flight.attitude.source === 'gps') return s.course;
    // Average over ±0.6 s so the camera doesn't jerk with every stick movement or flip. It is a pure function
    // of time, so scrubbing and video export give the same picture as playback.
    const { yaw } = this.flight.attitude;
    let x = 0;
    let y = 0;
    for (let k = -6; k <= 6; k++) {
      const a = Cesium.Math.toRadians(yaw[lowerIndex(this.flight.time, s.t + k * 0.1)] ?? 0);
      const w = 7 - Math.abs(k);
      x += w * Math.cos(a);
      y += w * Math.sin(a);
    }
    return Math.hypot(x, y) > 1 ? Cesium.Math.toDegrees(Math.atan2(y, x)) : s.heading;
  }

  private applyCamera(pos: Cesium.Cartesian3, s: FlightSample) {
    const cam = this.viewer.camera;
    const st = this.settings;
    switch (this.cameraMode) {
      case 'follow':
      case 'top': {
        this.syncViewFromCamera();
        const base = this.cameraMode === 'follow' ? this.followHeading(s) : 0;
        const heading = base + this.view.headingOffset;
        const pitch = Cesium.Math.clamp(this.view.pitch, -89.9, 60);
        const range = Cesium.Math.clamp(this.view.range, 2, 50000);
        cam.lookAt(pos, new Cesium.HeadingPitchRange(Cesium.Math.toRadians(heading), Cesium.Math.toRadians(pitch), range));
        this.applied = { heading, pitch, range };
        break;
      }
      case 'fpv':
        cam.lookAtTransform(Cesium.Matrix4.IDENTITY);
        cam.setView({
          destination: pos,
          orientation: {
            heading: Cesium.Math.toRadians(s.heading),
            pitch: Cesium.Math.toRadians(s.pitch + (this.craftKind === 'quad' ? st.fpvUptilt : 0)),
            roll: Cesium.Math.toRadians(s.roll),
          },
        });
        break;
    }
  }

  private refresh() {
    if (this.lastSample) this.update(this.lastSample.t);
  }

  /** Point on the ground in the middle of the screen (free camera pivot) */
  private screenCenterPivot(): Cesium.Cartesian3 | null {
    const scene = this.viewer.scene;
    const c = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
    const ray = this.viewer.camera.getPickRay(c);
    if (ray) {
      const hit = scene.globe.show ? scene.globe.pick(ray, scene) : undefined;
      if (hit) return hit;
    }
    const p = scene.pickPositionSupported ? scene.pickPosition(c) : undefined;
    return p ?? null;
  }

  /** factor < 1 = closer */
  zoom(factor: number) {
    if (this.cameraMode === 'fpv') return;
    if (this.cameraMode !== 'free') {
      this.syncViewFromCamera();
      this.view.range *= factor;
      this.refresh();
      return;
    }
    const cam = this.viewer.camera;
    const pivot = this.screenCenterPivot();
    const dist = pivot ? Cesium.Cartesian3.distance(cam.positionWC, pivot) : cam.positionCartographic.height;
    const amount = dist * (1 - factor);
    if (amount > 0) cam.zoomIn(amount);
    else cam.zoomOut(-amount);
  }

  /** Rotate around the target (deg, positive = camera moves clockwise seen from above) */
  orbit(deg: number) {
    if (this.cameraMode === 'fpv') return;
    if (this.cameraMode !== 'free') {
      this.syncViewFromCamera();
      this.view.headingOffset += deg;
      this.refresh();
      return;
    }
    this.aroundPivot((cam) => cam.rotateLeft(Cesium.Math.toRadians(deg)));
  }

  /** Change the viewing angle (deg, positive = look more from above) */
  tilt(deg: number) {
    if (this.cameraMode === 'fpv') return;
    if (this.cameraMode !== 'free') {
      this.syncViewFromCamera();
      this.view.pitch = Cesium.Math.clamp(this.view.pitch - deg, -89.9, 60);
      this.refresh();
      return;
    }
    this.aroundPivot((cam) => {
      const before = cam.pitch;
      cam.rotateUp(Cesium.Math.toRadians(-deg));
      // keep the camera above the horizon and not past straight down
      if (cam.pitch > Cesium.Math.toRadians(-2) || cam.pitch < Cesium.Math.toRadians(-89.9)) cam.rotateUp(cam.pitch - before);
    });
  }

  private aroundPivot(fn: (cam: Cesium.Camera) => void) {
    const cam = this.viewer.camera;
    const pivot = this.screenCenterPivot();
    if (!pivot) return;
    cam.lookAtTransform(Cesium.Transforms.eastNorthUpToFixedFrame(pivot));
    fn(cam);
    cam.lookAtTransform(Cesium.Matrix4.IDENTITY);
  }

  /** Compass button: north up (free) or back to the default follow/top view */
  resetNorth() {
    if (this.cameraMode === 'free') {
      const cam = this.viewer.camera;
      const pivot = this.screenCenterPivot();
      if (!pivot) {
        cam.setView({ orientation: { heading: 0, pitch: cam.pitch, roll: 0 } });
        return;
      }
      const range = Cesium.Cartesian3.distance(cam.positionWC, pivot);
      cam.flyToBoundingSphere(new Cesium.BoundingSphere(pivot, 0), {
        duration: 0.6,
        offset: new Cesium.HeadingPitchRange(0, cam.pitch, range),
        complete: () => cam.lookAtTransform(Cesium.Matrix4.IDENTITY),
      });
      return;
    }
    this.resetView();
    this.refresh();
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
    return best >= 0 ? this.times[best] : null;
  }
}
