// Small tools of sound: filters, slow random walks, fades, Fourier transform. Arrays are Float32Array or Float64Array.
export const RATE = 44100;
const TAU = Math.PI * 2;

/** One second-order filter as five numbers. kinds: low, high, band, peak, lowshelf, highshelf. */
export function biquad(kind, frequency, rate, { q = Math.SQRT1_2, gain = 0 } = {}) {
  const w = TAU * Math.min(Math.max(frequency, 5), rate * 0.49) / rate, cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (gain / 40), root = 2 * Math.sqrt(A) * alpha;
  let b0, b1, b2, a0, a1, a2;
  if (kind === 'low') { b1 = 1 - cos; b0 = b2 = b1 / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
  else if (kind === 'high') { b1 = -(1 + cos); b0 = b2 = -b1 / 2; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
  else if (kind === 'band') { b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; }
  else if (kind === 'peak') { b0 = 1 + alpha * A; b1 = a1 = -2 * cos; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a2 = 1 - alpha / A; }
  else if (kind === 'lowshelf') {
    b0 = A * (A + 1 - (A - 1) * cos + root); b1 = 2 * A * (A - 1 - (A + 1) * cos); b2 = A * (A + 1 - (A - 1) * cos - root);
    a0 = A + 1 + (A - 1) * cos + root; a1 = -2 * (A - 1 + (A + 1) * cos); a2 = A + 1 + (A - 1) * cos - root;
  } else {
    b0 = A * (A + 1 + (A - 1) * cos + root); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - root);
    a0 = A + 1 - (A - 1) * cos + root; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - root;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
/** Runs a filter over a sound, in place. */
export function run([b0, b1, b2, a1, a2], x) {
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
  return x;
}
export const lowpass = (x, f, rate) => run(biquad('low', f, rate), x);
export const highpass = (x, f, rate) => run(biquad('high', f, rate), x);
/** Everything between two frequencies. */
export const between = (x, low, high, rate) => lowpass(highpass(x, Math.max(20, low), rate), Math.min(high, rate * 0.48), rate);

export function whiteNoise(n, luck) {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = luck.normal();
  return x;
}
/** A slow random walk around zero, `rate` turns a second: what hands and breath do. */
export function wander(n, perSecond, luck, rate) {
  const x = new Float32Array(n), stride = rate / perSecond;
  let from = luck.normal(), to = luck.normal(), start = 0;
  for (let i = 0; i < n; i++) {
    if (i - start >= stride) { start += stride; from = to; to = luck.normal(); }
    x[i] = from + (to - from) * (i - start) / stride;
  }
  return x;
}

export function peakOf(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; }
export function rmsOf(x, from = 0, to = x.length) { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, to - from)); }
export function scale(x, factor) { for (let i = 0; i < x.length; i++) x[i] *= factor; return x; }
export const normalise = (x, peak = 0.85) => scale(x, peak / (peakOf(x) + 1e-9));
/** Mixes `y` into `x`, `gain` loud, from sample `at` on. */
export function mixInto(x, y, gain = 1, at = 0) {
  const n = Math.min(y.length, x.length - at);
  for (let i = Math.max(0, -at); i < n; i++) x[at + i] += y[i] * gain;
  return x;
}
/** A soft end, so that nothing clicks. */
export function fadeOut(x, seconds, rate) {
  const n = Math.min(x.length, Math.round(seconds * rate));
  for (let i = 0; i < n; i++) x[x.length - n + i] *= Math.cos(Math.PI / 2 * i / n) ** 2;
  return x;
}
export function fadeIn(x, seconds, rate) {
  const n = Math.min(x.length, Math.round(seconds * rate));
  for (let i = 0; i < n; i++) x[i] *= i / n;
  return x;
}

/** Fourier transform of re + i·im, in place; the length must be a power of two. inverse: true turns back (without dividing). */
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const { cos, sin } = wheel(n), sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, stride = n / size;
    for (let from = 0; from < n; from += size) {
      for (let k = 0, w = 0; k < half; k++, w += stride) {
        const c = cos[w], s = sign * sin[w], a = from + k, b = a + half, x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
  }
}
const wheels = new Map();
function wheel(n) {
  if (!wheels.has(n)) {
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(TAU * i / n); sin[i] = Math.sin(TAU * i / n); }
    wheels.set(n, { cos, sin });
  }
  return wheels.get(n);
}

/** Loudness per band for drawing: `bars` values in dB (0 = loudest), evenly spaced on a logarithmic frequency scale. */
export function spectrum(x, rate, { from = 0, size = 8192, bars = 160, low = 40, high = 16000 } = {}) {
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = (x[from + i] || 0) * (0.5 - 0.5 * Math.cos(TAU * i / size));
  fft(re, im);
  const out = new Float32Array(bars);
  let top = 1e-12;
  for (let b = 0; b < bars; b++) {
    const a = low * (high / low) ** (b / bars) * size / rate, z = low * (high / low) ** ((b + 1) / bars) * size / rate;
    let m = 0;
    for (let k = Math.max(1, Math.floor(a)); k <= Math.max(Math.floor(a) + 1, z) && k < size / 2; k++) m = Math.max(m, re[k] * re[k] + im[k] * im[k]);
    out[b] = m;
    top = Math.max(top, m);
  }
  for (let b = 0; b < bars; b++) out[b] = Math.max(-90, 10 * Math.log10(out[b] / top + 1e-12));
  return out;
}
