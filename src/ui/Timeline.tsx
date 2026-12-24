import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Flight, FlightEvent, FlightEventKind } from '../model/flight';
import { EVENT_COLORS } from './eventColors';
import { playback } from '../state/playback';
import { dvr, useDvr } from '../state/dvr';
import { fmtTime } from './format';

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8, 16, 32];

/** Short labels for the events that matter when scrubbing. Other events get an unlabelled tick. */
const STRIP_LABELS: Partial<Record<FlightEventKind, string>> = {
  arm: 'Arm',
  disarm: 'Disarm',
  failsafe: 'Failsafe',
  rescue: 'Rescue/RTH',
  imu: 'IMU',
  end: 'Slutt',
};

/** Pick which ticks get a text label, skipping ones that would collide with the previous label. */
function labelled(events: FlightEvent[], dur: number): Set<FlightEvent> {
  const out = new Set<FlightEvent>();
  let last = -Infinity;
  for (const e of events) {
    const label = STRIP_LABELS[e.kind];
    if (!label) continue;
    const p = e.t / Math.max(dur, 0.001);
    if (p - last < 0.07) continue;
    out.add(e);
    last = p;
  }
  return out;
}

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
  const video = useDvr();
  const videoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const update = (t: number) => {
      const el = sliderRef.current;
      if (el) {
        if (!dragging) el.value = String(t);
        el.style.setProperty('--p', `${(Number(el.value) / Math.max(dur, 0.001)) * 100}%`);
      }
      if (timeRef.current) timeRef.current.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;
    };
    update(playback.t);
    return playback.subscribe(update);
  }, [dur, dragging]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const slider = el?.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range';
      if (e.metaKey || e.ctrlKey || e.altKey || (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !slider)) return;
      // Arrow keys belong to a focused slider, except the timeline itself, which would only move 0.01 s
      if (slider && el !== sliderRef.current && e.code !== 'Space') return;
      if (e.code === 'Space') {
        e.preventDefault();
        playback.toggle();
      } else if (e.code === 'ArrowRight' || e.code === 'ArrowLeft') {
        e.preventDefault();
        playback.seek(playback.t + (e.code === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1));
      } else if (slider) {
        return;
      } else if (e.code === 'Home' || e.code === 'End') {
        e.preventDefault();
        playback.seek(e.code === 'Home' ? 0 : playback.duration);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const markers = flight.events.filter((e) => e.kind !== 'resume');
  const withLabel = labelled(markers, dur);
  return (
    <div className="timeline">
      <button className="play primary" onClick={() => playback.toggle()} title="Spill av / pause (mellomrom)" aria-label={playback.playing ? 'Pause' : 'Spill av'}>
        {playback.playing ? '❚❚' : '▶'}
      </button>
      <select value={playback.speed} onChange={(e) => playback.setSpeed(Number(e.target.value))} title="Avspillingshastighet">
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {String(s).replace('.', ',')}×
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
          onPointerCancel={() => setDragging(false)}
          onInput={(e) => playback.seek(Number((e.target as HTMLInputElement).value))}
          aria-label="Tidslinje"
        />
        <div className="ticks">
          {markers.map((e, i) => (
            <button
              key={i}
              className={`tick${withLabel.has(e) ? ' labelled' : ''}${e.t / Math.max(dur, 0.001) > 0.92 ? ' r' : ''}`}
              style={{ left: `${(e.t / Math.max(dur, 0.001)) * 100}%`, ['--c' as string]: EVENT_COLORS[e.kind] }}
              title={`${fmtTime(e.t)} ${e.label}`}
              aria-label={`Hopp til ${e.label}, ${fmtTime(e.t)}`}
              onClick={() => playback.seek(e.t)}
            >
              {withLabel.has(e) && <span>{STRIP_LABELS[e.kind]}</span>}
            </button>
          ))}
        </div>
      </div>
      <span className="time" ref={timeRef} />
      {!video && (
        <button className="small add-video" onClick={() => videoRef.current?.click()} title="Vis DVR- eller GoPro-opptaket ved siden av, i takt med loggen">
          Legg til video
        </button>
      )}
      <input
        ref={videoRef}
        type="file"
        accept="video/*,.mkv,.ts"
        hidden
        aria-label="Video fra flyturen"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) dvr.open(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
