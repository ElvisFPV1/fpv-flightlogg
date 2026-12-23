/**
 * Frame-by-frame MP4 export. A dedicated, off-screen Cesium viewer renders each frame at the
 * exact output resolution; we wait for tiles to load before capturing, so the video is smooth
 * regardless of machine speed. Frames are encoded with WebCodecs and muxed with mp4-muxer.
 */
import * as Cesium from 'cesium';
import { ArrayBufferTarget, FileSystemWritableFileStreamTarget, Muxer } from 'mp4-muxer';
import type { Flight } from '../model/flight';
import { ionTokenOf, type Settings } from '../state/settings';
import { FlightScene, addBuildings, applyImagery, configureIon, createTerrain } from '../map/scene';
import type { FlightSample } from '../model/sample';
import { fmtDist, fmtNum, fmtTime } from '../ui/format';

export interface VideoOptions {
  width: number;
  height: number;
  fps: number;
  start: number; // s
  end: number; // s
  camera: 'follow' | 'top' | 'fpv';
  overlays: { stats: boolean; minimap: boolean; time: boolean };
  /** Max time spent waiting for map tiles per frame (ms) */
  tileWaitMs: number;
}

export interface VideoProgress {
  frame: number;
  frames: number;
  phase: 'forbereder' | 'renderer' | 'fullfører';
}

export function webCodecsAvailable() {
  return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window;
}

async function pickCodec(width: number, height: number, fps: number, bitrate: number) {
  const candidates: { codec: string; mux: 'avc' | 'vp9' | 'av1' }[] = [
    { codec: width * height > 1920 * 1080 ? 'avc1.640033' : 'avc1.640028', mux: 'avc' },
    { codec: 'avc1.4d0033', mux: 'avc' },
    { codec: 'vp09.00.51.08', mux: 'vp9' },
    { codec: 'av01.0.12M.08', mux: 'av1' },
  ];
  for (const c of candidates) {
    const config: VideoEncoderConfig = { codec: c.codec, width, height, bitrate, framerate: fps };
    if (c.mux === 'avc') config.avc = { format: 'avc' };
    try {
      const r = await VideoEncoder.isConfigSupported(config);
      if (r.supported) return { config, mux: c.mux };
    } catch {
      /* try next */
    }
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function exportVideo(
  flight: Flight,
  settings: Settings,
  opts: VideoOptions,
  onProgress: (p: VideoProgress) => void,
  signal: AbortSignal,
): Promise<{ blob: Blob | null; savedToFile: boolean }> {
  if (!webCodecsAvailable()) {
    throw new Error('Nettleseren støtter ikke WebCodecs. Bruk en nyere Chrome, Edge eller Safari.');
  }
  const { width, height, fps } = opts;
  const frames = Math.max(1, Math.floor((opts.end - opts.start) * fps));
  const bitrate = Math.round(((width * height) / (1920 * 1080)) * 14_000_000 * Math.max(1, fps / 30));
  const codec = await pickCodec(width, height, fps, bitrate);
  if (!codec) throw new Error(`Ingen videokodek støtter ${width}×${height} i denne nettleseren.`);

  // Stream straight to disk where possible (large 4K files), else keep in memory
  let fileStream: FileSystemWritableFileStream | null = null;
  const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: `${(flight.craftName || 'flytur').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${width}x${height}.mp4`,
        types: [{ description: 'MP4-video', accept: { 'video/mp4': ['.mp4'] } }],
      });
      fileStream = await handle.createWritable();
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') throw new Error('Avbrutt');
      fileStream = null;
    }
  }
  const target = fileStream ? new FileSystemWritableFileStreamTarget(fileStream) : new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: codec.mux, width, height, frameRate: fps },
    fastStart: fileStream ? false : 'in-memory',
  });
  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeError = e as Error;
    },
  });
  encoder.configure(codec.config);

  // Off-screen viewer at the exact output size
  onProgress({ frame: 0, frames, phase: 'forbereder' });
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'fixed', left: '-20000px', top: '0', width: `${width}px`, height: `${height}px`, pointerEvents: 'none' });
  document.body.appendChild(host);
  configureIon(ionTokenOf(settings));
  const viewer = new Cesium.Viewer(host, {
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
    useDefaultRenderLoop: false,
    useBrowserRecommendedResolution: false,
    contextOptions: { webgl: { preserveDrawingBuffer: true, alpha: false } },
    terrainProvider: await createTerrain(settings),
  });
  viewer.resolutionScale = 1;
  await applyImagery(viewer, settings);
  const buildings = await addBuildings(viewer, settings).catch(() => null);
  viewer.scene.globe.depthTestAgainstTerrain = !(viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider);
  viewer.scene.globe.tileCacheSize = 1000;
  (viewer as unknown as { _cesiumWidget: { _creditContainer: HTMLElement } })._cesiumWidget._creditContainer.style.display = 'none';

  const scene = new FlightScene(viewer, flight, { ...settings, cameraMode: opts.camera });
  await scene.sampleHomeTerrain();
  // Props spin with flight time, so every frame is the same however long it takes to render
  let frameTime = opts.start;
  scene.spinClock = () => frameTime;
  scene.build();
  scene.setCameraMode(opts.camera);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const baseCredit = settings.baseLayer === 'osm' ? '© OpenStreetMap' : settings.baseLayer === 'kartverket' ? '© Kartverket' : settings.baseLayer === 'ion' ? 'Cesium ion / Bing' : 'Esri, Maxar, Earthstar Geographics';
  const credit =
    buildings && settings.buildings === 'google' ? 'Google' : buildings && settings.buildings === 'osm' ? `${baseCredit} · bygg © OpenStreetMap` : baseCredit;
  const minimap = opts.overlays.minimap ? prepareMinimap(flight) : null;

  const renderUntilLoaded = async (maxMs: number) => {
    const t0 = performance.now();
    viewer.resize();
    viewer.render();
    while (!((viewer.scene.globe.show ? viewer.scene.globe.tilesLoaded : true) && (buildings ? buildings.tilesLoaded : true)) && performance.now() - t0 < maxMs) {
      if (signal.aborted) return;
      await sleep(16);
      viewer.render();
    }
    viewer.render();
  };

  try {
    for (let i = 0; i < frames; i++) {
      if (signal.aborted) throw new Error('Avbrutt');
      if (encodeError) throw encodeError;
      const t = opts.start + i / fps;
      frameTime = t;
      const sample = scene.update(t);
      await renderUntilLoaded(i === 0 ? Math.max(15000, opts.tileWaitMs) : opts.tileWaitMs);
      ctx.drawImage(viewer.canvas, 0, 0, width, height);
      drawOverlays(ctx, width, height, sample, flight, opts, minimap, credit);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 6) await sleep(5);
      if (i % 5 === 0) onProgress({ frame: i, frames, phase: 'renderer' });
    }
    onProgress({ frame: frames, frames, phase: 'fullfører' });
    await encoder.flush();
    muxer.finalize();
    if (fileStream) {
      await fileStream.close();
      return { blob: null, savedToFile: true };
    }
    return { blob: new Blob([(target as ArrayBufferTarget).buffer], { type: 'video/mp4' }), savedToFile: false };
  } catch (e) {
    try {
      await fileStream?.abort();
    } catch {
      /* ignore */
    }
    throw e;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
    viewer.destroy();
    host.remove();
  }
}

interface Minimap {
  xs: Float32Array;
  ys: Float32Array;
  project: (lat: number, lon: number) => [number, number];
}

function prepareMinimap(f: Flight): Minimap | null {
  const g = f.gps;
  if (!g) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (let k = 0; k < g.count; k++) {
    minLat = Math.min(minLat, g.lat[k]);
    maxLat = Math.max(maxLat, g.lat[k]);
    minLon = Math.min(minLon, g.lon[k]);
    maxLon = Math.max(maxLon, g.lon[k]);
  }
  const kx = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const w = Math.max((maxLon - minLon) * kx, 1e-6);
  const h = Math.max(maxLat - minLat, 1e-6);
  const s = 1 / Math.max(w, h);
  const project = (lat: number, lon: number): [number, number] => [
    ((lon - minLon) * kx - w / 2) * s,
    (-(lat - minLat) + h / 2) * s,
  ];
  const xs = new Float32Array(g.count);
  const ys = new Float32Array(g.count);
  for (let k = 0; k < g.count; k++) [xs[k], ys[k]] = project(g.lat[k], g.lon[k]);
  return { xs, ys, project };
}

function drawOverlays(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  s: FlightSample,
  f: Flight,
  opts: VideoOptions,
  minimap: Minimap | null,
  credit: string,
) {
  const u = H / 1080; // scale unit
  ctx.save();
  ctx.font = `${Math.round(16 * u)}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.textAlign = 'right';
  ctx.fillText(credit, W - 16 * u, H - 14 * u);
  ctx.restore();

  if (opts.overlays.stats) {
    const items: [string, string][] = [];
    if (s.speed != null) items.push(['FART', `${(s.speed * 3.6).toFixed(0)} km/t`]);
    const alt = s.altRel ?? s.baroAlt;
    if (alt != null) items.push(['HØYDE', fmtNum(alt, 0, 'm')]);
    if (s.distHome != null) items.push(['AVSTAND', fmtDist(s.distHome)]);
    if (s.vbat != null) items.push(['BATTERI', fmtNum(s.vbat, 1, 'V')]);
    if (s.current != null && s.current > 0) items.push(['STRØM', `${s.current.toFixed(0)} A`]);
    const boxW = 230 * u;
    const rowH = 58 * u;
    const x0 = 36 * u;
    const y0 = H - 36 * u - items.length * rowH;
    ctx.save();
    ctx.fillStyle = 'rgba(10,12,16,0.55)';
    roundRect(ctx, x0 - 16 * u, y0 - 14 * u, boxW, items.length * rowH + 18 * u, 14 * u);
    ctx.fill();
    items.forEach(([k, v], i) => {
      const y = y0 + i * rowH;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = `600 ${Math.round(15 * u)}px system-ui, sans-serif`;
      ctx.fillText(k, x0, y + 14 * u);
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${Math.round(30 * u)}px system-ui, sans-serif`;
      ctx.fillText(v, x0, y + 46 * u);
    });
    ctx.restore();
  }
  if (opts.overlays.time) {
    ctx.save();
    ctx.font = `600 ${Math.round(22 * u)}px system-ui, sans-serif`;
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 6 * u;
    ctx.fillText(`${f.craftName || 'FPV'}  ${fmtTime(s.t)}${s.mode ? `  ${s.mode}` : ''}`, 36 * u, 50 * u);
    ctx.restore();
  }
  if (minimap && s.lat != null && s.lon != null) {
    const size = 300 * u;
    const pad = 18 * u;
    const cx = W - 36 * u - size / 2;
    const cy = 36 * u + size / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(10,12,16,0.6)';
    roundRect(ctx, cx - size / 2, cy - size / 2, size, size, 16 * u);
    ctx.fill();
    const sc = size - 2 * pad;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2.5 * u;
    ctx.beginPath();
    for (let k = 0; k < minimap.xs.length; k++) {
      const x = cx + minimap.xs[k] * sc;
      const y = cy + minimap.ys[k] * sc;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (f.home) {
      const [hx, hy] = minimap.project(f.home.lat, f.home.lon);
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(cx + hx * sc, cy + hy * sc, 7 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    const [px, py] = minimap.project(s.lat, s.lon);
    ctx.fillStyle = '#ffbb00';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.arc(cx + px * sc, cy + py * sc, 9 * u, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
