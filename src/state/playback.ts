/**
 * Playback clock shared by map, charts and timeline. Updated every animation frame,
 * so subscribers update imperatively instead of through React state.
 */
type Listener = (t: number) => void;

class Playback {
  t = 0;
  duration = 0;
  playing = false;
  speed = 1;
  private listeners = new Set<Listener>();
  private stateListeners = new Set<() => void>();
  private raf = 0;
  private last = 0;

  reset(duration: number) {
    this.pause();
    this.duration = duration;
    this.seek(0);
  }

  seek(t: number) {
    this.t = Math.max(0, Math.min(this.duration, t));
    this.listeners.forEach((l) => l(this.t));
  }

  play() {
    if (this.playing) return;
    if (this.t >= this.duration) this.seek(0);
    this.playing = true;
    this.last = performance.now();
    const step = (now: number) => {
      if (!this.playing) return;
      const dt = (now - this.last) / 1000;
      this.last = now;
      const next = this.t + dt * this.speed;
      if (next >= this.duration) {
        this.seek(this.duration);
        this.pause();
        return;
      }
      this.seek(next);
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
    this.emitState();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.emitState();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  setSpeed(s: number) {
    this.speed = s;
    this.emitState();
  }

  /** Called on every time change */
  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  }

  /** Called when play/pause/speed changes */
  subscribeState(l: () => void) {
    this.stateListeners.add(l);
    return () => {
      this.stateListeners.delete(l);
    };
  }

  private emitState() {
    this.stateListeners.forEach((l) => l());
  }
}

export const playback = new Playback();
