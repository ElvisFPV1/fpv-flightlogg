/**
 * Compact, growable storage for decoded frames.
 * Values are stored row-major as Int32 (matching firmware int32/uint32 semantics),
 * with a separate float64 time column so long logs (> 35 min uptime) don't overflow.
 */
export class GrowableFrames {
  names: string[];
  stride: number;
  count = 0;
  values: Int32Array;
  time: Float64Array;
  private timeIndex: number;

  constructor(names: string[], timeIndex: number, initialCapacity = 4096) {
    this.names = names;
    this.stride = Math.max(1, names.length);
    this.timeIndex = timeIndex;
    this.values = new Int32Array(initialCapacity * this.stride);
    this.time = new Float64Array(initialCapacity);
  }

  push(frame: number[], timeOverride?: number) {
    if (this.count >= this.time.length) this.grow();
    const base = this.count * this.stride;
    for (let i = 0; i < this.stride; i++) this.values[base + i] = frame[i] | 0;
    this.time[this.count] = this.timeIndex >= 0 ? frame[this.timeIndex] : (timeOverride ?? 0);
    this.count++;
  }

  private grow() {
    const cap = this.time.length * 2;
    const v = new Int32Array(cap * this.stride);
    v.set(this.values);
    this.values = v;
    const t = new Float64Array(cap);
    t.set(this.time);
    this.time = t;
  }

  /** Trim buffers to exact size (before transferring to another thread). */
  compact(): FramesData {
    return {
      names: this.names,
      stride: this.stride,
      count: this.count,
      values: this.values.slice(0, this.count * this.stride),
      time: this.time.slice(0, this.count),
    };
  }
}

/** Plain, transferable version of GrowableFrames */
export interface FramesData {
  names: string[];
  stride: number;
  count: number;
  values: Int32Array;
  time: Float64Array;
}

export function column(frames: FramesData, name: string): Float64Array | null {
  const idx = frames.names.indexOf(name);
  if (idx < 0) return null;
  const out = new Float64Array(frames.count);
  for (let i = 0, p = idx; i < frames.count; i++, p += frames.stride) out[i] = frames.values[p];
  return out;
}
