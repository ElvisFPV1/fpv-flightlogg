/** In-place radix-2 FFT for a fixed power-of-two size (tables are reused between calls). */
export class Fft {
  private cos: Float64Array;
  private sin: Float64Array;
  private rev: Uint32Array;

  constructor(readonly n: number) {
    if (n < 2 || (n & (n - 1)) !== 0) throw new Error('FFT-størrelsen må være en toerpotens');
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  forward(re: Float64Array, im: Float64Array) {
    const { n, cos, sin, rev } = this;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        const a = re[i];
        re[i] = re[j];
        re[j] = a;
        const b = im[i];
        im[i] = im[j];
        im[j] = b;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step];
          const s = sin[k * step];
          const p = i + k;
          const q = p + half;
          const xr = re[q] * c + im[q] * s;
          const xi = im[q] * c - re[q] * s;
          re[q] = re[p] - xr;
          im[q] = im[p] - xi;
          re[p] += xr;
          im[p] += xi;
        }
      }
    }
  }

  /** Inverse transform, including the 1/n factor */
  inverse(re: Float64Array, im: Float64Array) {
    this.forward(im, re); // swapping the parts conjugates in and out
    for (let i = 0; i < this.n; i++) {
      re[i] /= this.n;
      im[i] /= this.n;
    }
  }
}

export function hann(n: number): Float64Array {
  return Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
}

/** Logged samples per second: from the median interval, so gaps don't matter */
export function sampleRate(time: Float64Array): number {
  const n = Math.min(time.length - 1, 20001);
  if (n < 2) return 0;
  const step = Math.max(1, Math.floor((time.length - 1) / n));
  const d = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = time[i * step + 1] - time[i * step];
  d.sort();
  const med = d[n >> 1];
  if (!(med > 0)) return 0;
  // Timestamps jitter by a few µs; the mean of the intervals close to the median is more exact
  let sum = 0;
  let c = 0;
  for (const x of d) {
    if (x > med * 0.7 && x < med * 1.3) {
      sum += x;
      c++;
    }
  }
  return c / sum;
}

/** Start indices of windows without holes in the log, at most `max` of them, spread over the whole flight */
export function cleanWindows(time: Float64Array, fs: number, size: number, hop: number, max: number): number[] {
  const all: number[] = [];
  for (let i = 0; i + size <= time.length; i += hop) {
    const span = time[i + size - 1] - time[i];
    if (Math.abs(span * fs - (size - 1)) <= size * 0.01 + 1) all.push(i);
  }
  if (all.length <= max) return all;
  return Array.from({ length: max }, (_, k) => all[Math.floor((k * all.length) / max)]);
}
