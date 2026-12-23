import { useRef, useState } from 'react';
import type { Flight } from '../model/flight';
import { getSettings } from '../state/settings';
import type { VideoOptions, VideoProgress } from '../video/videoExport';
import { playback } from '../state/playback';
import { fmtTime } from './format';

const webCodecsAvailable = () => 'VideoEncoder' in window && 'VideoFrame' in window;

const RESOLUTIONS = {
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '1440p': [2560, 1440],
  '4K': [3840, 2160],
} as const;

export function VideoExport({ flight }: { flight: Flight }) {
  const [res, setRes] = useState<keyof typeof RESOLUTIONS>('1080p');
  const [fps, setFps] = useState(30);
  const [camera, setCamera] = useState<VideoOptions['camera']>('follow');
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(Math.floor(flight.duration * 10) / 10);
  const [stats, setStats] = useState(true);
  const [minimap, setMinimap] = useState(true);
  const [time, setTime] = useState(true);
  const [quality, setQuality] = useState(1500);
  const [progress, setProgress] = useState<VideoProgress | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const startedRef = useRef(0);

  if (!flight.gps) return <p className="muted">Video krever GPS-data.</p>;
  if (!webCodecsAvailable()) return <p className="muted">Nettleseren støtter ikke WebCodecs. Bruk Chrome, Edge eller Safari 17+.</p>;

  const frames = Math.max(0, Math.floor((end - start) * fps));
  const now = () => Math.round(playback.t * 10) / 10;
  const run = async () => {
    const [w, h] = RESOLUTIONS[res];
    const ac = new AbortController();
    abortRef.current = ac;
    setMsg(null);
    startedRef.current = performance.now();
    playback.pause();
    try {
      // Loaded on demand: it brings in all of Cesium
      const { exportVideo } = await import('../video/videoExport');
      const out = await exportVideo(
        flight,
        getSettings(),
        { width: w, height: h, fps, start, end, camera, overlays: { stats, minimap, time }, tileWaitMs: quality },
        setProgress,
        ac.signal,
      );
      if (out.blob) {
        const url = URL.createObjectURL(out.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(flight.craftName || 'flytur').replace(/[^\p{L}\p{N}_-]+/gu, '_')}_${res}.mp4`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
      setMsg(`Ferdig! ${frames} bilder på ${((performance.now() - startedRef.current) / 1000).toFixed(0)} s.${out.savedToFile ? ' Lagret til valgt fil.' : ''}`);
    } catch (e) {
      setMsg(`Video stoppet: ${(e as Error).message}`);
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
  };

  const busy = progress != null;
  const eta =
    progress && progress.frame > 5
      ? ((performance.now() - startedRef.current) / progress.frame) * (progress.frames - progress.frame) / 1000
      : null;
  return (
    <div className="video-export">
      <div className="grid2">
        <label>
          Oppløsning
          <select value={res} onChange={(e) => setRes(e.target.value as keyof typeof RESOLUTIONS)} disabled={busy}>
            {Object.keys(RESOLUTIONS).map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label>
          Bilder/s
          <select value={fps} onChange={(e) => setFps(Number(e.target.value))} disabled={busy}>
            {[24, 25, 30, 50, 60].map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          Kamera
          <select value={camera} onChange={(e) => setCamera(e.target.value as VideoOptions['camera'])} disabled={busy}>
            <option value="follow">Følgekamera</option>
            <option value="top">Ovenfra</option>
            <option value="fpv">FPV</option>
          </select>
        </label>
        <label>
          Kartkvalitet
          <select value={quality} onChange={(e) => setQuality(Number(e.target.value))} disabled={busy}>
            <option value={300}>Rask</option>
            <option value={1500}>Normal</option>
            <option value={5000}>Høy (venter på alle tiles)</option>
          </select>
        </label>
        <label>
          Fra (s)
          <input type="number" min={0} max={end} step={0.1} value={start} onChange={(e) => setStart(Math.max(0, Number(e.target.value)))} disabled={busy} />
        </label>
        <label>
          Til (s)
          <input type="number" min={start} max={flight.duration} step={0.1} value={end} onChange={(e) => setEnd(Math.min(flight.duration, Number(e.target.value)))} disabled={busy} />
        </label>
      </div>
      <div className="btn-row">
        <button className="small" disabled={busy} onClick={() => setStart(Math.min(end, now()))} title="Sett starten til tidspunktet på tidslinjen">
          Start her
        </button>
        <button className="small" disabled={busy} onClick={() => setEnd(Math.max(start, now()))} title="Sett slutten til tidspunktet på tidslinjen">
          Slutt her
        </button>
        <button className="small ghost" disabled={busy} onClick={() => (setStart(0), setEnd(Math.floor(flight.duration * 10) / 10))}>
          Hele flyturen
        </button>
      </div>
      <div className="row wrap">
        <label>
          <input type="checkbox" checked={stats} onChange={(e) => setStats(e.target.checked)} disabled={busy} /> Fart/høyde/avstand/batteri
        </label>
        <label>
          <input type="checkbox" checked={minimap} onChange={(e) => setMinimap(e.target.checked)} disabled={busy} /> Minikart
        </label>
        <label>
          <input type="checkbox" checked={time} onChange={(e) => setTime(e.target.checked)} disabled={busy} /> Navn og tid
        </label>
      </div>
      <p className="muted small">
        {frames} bilder ({fmtTime(end - start)}). Hvert bilde rendres ferdig før det kodes, så videoen blir jevn uansett maskin, men det tar
        tid. Kartlag og terreng følger innstillingene for kartet.
      </p>
      {!busy ? (
        <button className="primary" onClick={run} disabled={frames === 0}>
          Lag video
        </button>
      ) : (
        <div>
          <progress value={progress.frame} max={progress.frames} />
          <div className="small">
            {progress.phase === 'renderer'
              ? `Bilde ${progress.frame} av ${progress.frames}${eta != null ? ` · ca. ${fmtTime(eta)} igjen` : ''}`
              : progress.phase === 'forbereder'
                ? 'Forbereder kart …'
                : 'Fullfører fil …'}
          </div>
          <button className="ghost" onClick={() => abortRef.current?.abort()}>
            Avbryt
          </button>
        </div>
      )}
      {msg && <div className="small">{msg}</div>}
    </div>
  );
}
