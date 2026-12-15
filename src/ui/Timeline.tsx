import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Flight } from '../model/flight';
import { EVENT_COLORS } from '../map/scene';
import { playback } from '../state/playback';
import { fmtTime } from './format';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

function usePlaybackState() {
  return useSyncExternalStore(
    (l) => playback.subscribeState(l),
    () => `${playback.playing}|${playback.speed}`,
  );
}

export function Timeline({ flight }: { flight: Flight }) {
  usePlaybackState();
  const sliderRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const [dragging, setDragging] = useState(false);
  const dur = flight.duration;

  useEffect(() => {
    const update = (t: number) => {
      if (sliderRef.current && !dragging) sliderRef.current.value = String(t);
      if (timeRef.current) timeRef.current.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;
    };
    update(playback.t);
    return playback.subscribe(update);
  }, [dur, dragging]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        playback.toggle();
      } else if (e.code === 'ArrowRight') playback.seek(playback.t + (e.shiftKey ? 10 : 1));
      else if (e.code === 'ArrowLeft') playback.seek(playback.t - (e.shiftKey ? 10 : 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const markers = flight.events.filter((e) => e.kind !== 'resume');
  return (
    <div className="timeline">
      <button className="play primary" onClick={() => playback.toggle()} title="Spill av / pause (mellomrom)">
        {playback.playing ? '❚❚' : '▶'}
      </button>
      <select value={playback.speed} onChange={(e) => playback.setSpeed(Number(e.target.value))} title="Avspillingshastighet">
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
      <div className="track">
        <input
          ref={sliderRef}
          type="range"
          min={0}
          max={dur}
          step={0.01}
          defaultValue={0}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onInput={(e) => playback.seek(Number((e.target as HTMLInputElement).value))}
          aria-label="Tidslinje"
        />
        <div className="ticks">
          {markers.map((e, i) => (
            <button
              key={i}
              className="tick"
              style={{ left: `${(e.t / Math.max(dur, 0.001)) * 100}%`, background: EVENT_COLORS[e.kind] }}
              title={`${fmtTime(e.t)} ${e.label}`}
              onClick={() => playback.seek(e.t)}
            />
          ))}
        </div>
      </div>
      <span className="time" ref={timeRef} />
    </div>
  );
}
