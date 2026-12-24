/** What is drawn on top of the map in videos and still pictures. */
import type { Flight } from '../model/flight';
import type { FlightSample } from '../model/sample';
import type { Settings } from '../state/settings';
import { fmtDist, fmtNum, fmtTime } from '../ui/format';

export interface Overlays {
  stats: boolean;
  minimap: boolean;
  time: boolean;
}

/** Attribution the map providers require in pictures */
export function creditText(settings: Settings, buildings: boolean): string {
  const base =
    settings.baseLayer === 'osm' ? '© OpenStreetMap' : settings.baseLayer === 'kartverket' ? '© Kartverket' : settings.baseLayer === 'ion' ? 'Cesium ion / Bing' : 'Esri, Maxar, Earthstar Geographics';
  if (buildings && settings.buildings === 'google') return 'Google';
  return buildings && settings.buildings === 'osm' ? `${base} · bygg © OpenStreetMap` : base;
}

export interface Minimap {
  xs: Float32Array;
  ys: Float32Array;
  project: (lat: number, lon: number) => [number, number];
}

export function prepareMinimap(f: Flight): Minimap | null {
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

/** Figures, name and minimap drawn on top of a rendered map picture */
export function drawOverlays(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  s: FlightSample,
  f: Flight,
  overlays: Overlays,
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

  if (overlays.stats) {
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
  if (overlays.time) {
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
