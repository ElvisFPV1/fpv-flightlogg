import { useEffect, useRef, useState } from 'react';
import { dvr, type Dvr } from '../state/dvr';
import { playback } from '../state/playback';
import { fixed, fmtTime } from './format';
import { CloseIcon } from './icons';

/** The pilot's own video next to the map. Once synced it follows the timeline in both play and scrubbing. */
export function DvrView({ video }: { video: Dvr }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(false);
  const [outside, setOutside] = useState(false);
  const { start } = video;
  const synced = start != null;

  useEffect(() => setError(false), [video.url]);

  useEffect(() => {
    const v = ref.current;
    if (!v || start == null) return;
    const follow = () => {
      if (!Number.isFinite(v.duration)) return;
      const want = playback.t - start;
      const off = want < 0 || want > v.duration;
      setOutside(off);
      if (off) {
        if (!v.paused) v.pause();
        return;
      }
      // Browsers refuse rates outside this range
      const rate = Math.min(16, Math.max(0.0625, playback.speed));
      if (v.playbackRate !== rate) v.playbackRate = rate;
      if (playback.playing) {
        if (v.paused) v.play().catch(() => {});
        // Small drift is invisible; a seek for every frame would make the video stutter
        if (!v.seeking && Math.abs(v.currentTime - want) > Math.max(0.12, 0.12 * rate)) v.currentTime = want;
      } else {
        if (!v.paused) v.pause();
        // While scrubbing, wait for the last seek; onseeked asks again
        if (!v.seeking && Math.abs(v.currentTime - want) > 0.01) v.currentTime = want;
      }
    };
    follow();
    const offs = [playback.subscribe(follow), playback.subscribeState(follow)];
    v.addEventListener('seeked', follow);
    v.addEventListener('loadedmetadata', follow);
    return () => {
      offs.forEach((o) => o());
      v.removeEventListener('seeked', follow);
      v.removeEventListener('loadedmetadata', follow);
      v.pause();
    };
  }, [start, video.url]);

  const nudge = (s: number) => start != null && dvr.setStart(start + s);
  return (
    <section className="dvr" aria-label="Video fra flyturen">
      <header>
        <span className="dvr-name">{video.name}</span>
        <button className="close" onClick={dvr.close} aria-label="Lukk videoen" title="Lukk videoen">
          <CloseIcon />
        </button>
      </header>
      <div className="dvr-frame">
        <video ref={ref} src={video.url} controls={!synced} playsInline preload="auto" onError={() => setError(true)} />
        {error && <p className="dvr-msg">Nettleseren kan ikke spille av denne fila. MP4 og MOV med H.264 virker alltid, HEVC (H.265) i Safari og Chrome på Mac.</p>}
        {!error && synced && outside && <p className="dvr-msg">Videoen dekker ikke dette tidspunktet.</p>}
      </div>
      <footer>
        {synced ? (
          <>
            <span>
              Finjuster <span className="num">{fixed(start, 1)} s</span>
            </span>
            <span className="seg small">
              {[-1, -0.1, 0.1, 1].map((d) => (
                <button key={d} onClick={() => nudge(-d)} title={d > 0 ? 'Videoen lenger fram' : 'Videoen lenger tilbake'}>
                  {d > 0 ? '+' : '−'}
                  {String(Math.abs(d)).replace('.', ',')}
                </button>
              ))}
            </span>
            <button className="small" onClick={() => dvr.setStart(null)}>
              Synk på nytt
            </button>
          </>
        ) : (
          <>
            <span>Finn samme øyeblikk i videoen og på tidslinja, for eksempel letting.</span>
            <button
              className="small primary"
              disabled={error}
              onClick={() => {
                const v = ref.current;
                if (!v) return;
                v.pause();
                dvr.setStart(playback.t - v.currentTime);
              }}
            >
              Synk her
            </button>
          </>
        )}
      </footer>
    </section>
  );
}

export const dvrStartText = (start: number) => (start < 0 ? `starter ${fmtTime(-start)} før loggen` : `starter ${fmtTime(start)} ut i loggen`);
