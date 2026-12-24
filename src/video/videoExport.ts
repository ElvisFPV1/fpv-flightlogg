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
import { creditText, drawOverlays, prepareMinimap, type Overlays } from './overlays';

export interface VideoOptions {
  width: number;
  height: number;
  fps: number;
  start: number; // s
  end: number; // s
  camera: 'follow' | 'top' | 'fpv';
  overlays: Overlays;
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
  const credit = creditText(settings, !!buildings);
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
      drawOverlays(ctx, width, height, sample, flight, opts.overlays, minimap, credit);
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
