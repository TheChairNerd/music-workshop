// A song as sound, without a browser: the same band, room and limiter as in the game, calculated sample by sample.
import { perform, voice } from './perform.js';
import { layersOf, mixOf, resolve } from './layers.js';
import { biquad, run, fft, peakOf, rmsOf, RATE } from './dsp.js';
import { dice } from './random.js';

/** Tone of the room and strength of its echo; the live player builds the same from audio nodes. */
export const ROOM = {
  shelves: [['lowshelf', 170, { gain: 3 }], ['peak', 950, { q: 0.6, gain: -3.5 }], ['highshelf', 3800, { gain: -1.5 }]],
  seconds: 2.3, quiet: 0.012, echo: 0.9, knob: 0.72,
  limiter: { threshold: -14, knee: 14, ratio: 4, attack: 0.006, release: 0.22, top: 0.92 },
};

/** The echo of the stone room: noise that darkens as it dies. Two ears, always the same room. */
export function roomEcho(rate) {
  const n = Math.floor(rate * ROOM.seconds), luck = dice('room');
  return [0, 1].map(() => {
    const d = new Float32Array(n);
    let y = 0;
    for (let i = 0; i < n; i++) { const u = i / n; y += (luck.next() * 2 - 1 - y) * (0.55 - 0.48 * u); d[i] = i < rate * ROOM.quiet ? 0 : y * (1 - u) ** 2.6; }
    return d;
  });
}
/** Browsers scale an echo to a common loudness before they use it; this is the same rule. */
export function echoScale([l, r], rate) {
  let power = 0;
  for (const d of [l, r]) for (let i = 0; i < d.length; i++) power += d[i] * d[i];
  return 0.00125 * (RATE / rate) / Math.max(0.000125, Math.sqrt(power / (2 * l.length)));
}

/** Folds a sound with the two ears of the room. Returns [left, right], as long as `length`. */
export function reverberate([sendL, sendR], [echoL, echoR], length, gain, rest = () => {}) {
  const size = 2 ** Math.ceil(Math.log2(echoL.length * 2)), hop = size - echoL.length, out = [new Float32Array(length), new Float32Array(length)];
  const eRe = new Float64Array(size), eIm = new Float64Array(size), fRe = new Float64Array(size), fIm = new Float64Array(size);
  // left ear in the real, right ear in the imaginary half: the send of each side meets its own echo
  const spectrumOf = (d) => { const re = new Float64Array(size), im = new Float64Array(size); re.set(d); fft(re, im); return [re, im]; };
  const [lRe, lIm] = spectrumOf(echoL), [rRe, rIm] = spectrumOf(echoR);
  for (let from = 0; from < length; from += hop) {
    fRe.fill(0); fIm.fill(0);
    for (let i = 0; i < hop && from + i < sendL.length; i++) { fRe[i] = sendL[from + i]; fIm[i] = sendR[from + i]; }
    fft(fRe, fIm);
    for (let k = 0; k < size; k++) {
      const j = (size - k) % size, aRe = (fRe[k] + fRe[j]) / 2, aIm = (fIm[k] - fIm[j]) / 2, bRe = (fIm[k] + fIm[j]) / 2, bIm = (fRe[j] - fRe[k]) / 2;
      const xRe = aRe * lRe[k] - aIm * lIm[k], xIm = aRe * lIm[k] + aIm * lRe[k], yRe = bRe * rRe[k] - bIm * rIm[k], yIm = bRe * rIm[k] + bIm * rRe[k];
      eRe[k] = xRe - yIm; eIm[k] = xIm + yRe;
    }
    fft(eRe, eIm, true);
    const g = gain / size;
    for (let i = 0; i < size && from + i < length; i++) { out[0][from + i] += eRe[i] * g; out[1][from + i] += eIm[i] * g; }
    rest(Math.min(1, (from + hop) / length));
  }
  return out;
}

/** Adds one note to a channel. */
function addNote(out, rate, t, v) {
  const { data, rate: own, loop } = v.zone, step = v.rate * own / rate, first = Math.round(t * rate), n = Math.min(out.length - first, Math.floor(v.stop * rate));
  const releaseFrom = Math.max(0.01, v.stop - v.release) * rate, releaseLength = v.stop * rate - releaseFrom, last = data.length - 2;
  const loopFrom = v.looped ? loop[0] * own : 0, loopTo = v.looped ? loop[1] * own : 0, soft = rate * 0.001;
  let p = 0;
  for (let i = 0; i < n; i++, p += step) {
    if (v.looped) { while (p >= loopTo) p -= loopTo - loopFrom; } else if (p >= last) break;
    const k = p | 0, u = p - k, a = data[k - 1] ?? 0, b = data[k], c = data[k + 1] ?? 0, d = data[k + 2] ?? 0;
    const x = b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
    let g = v.gain;
    if (v.fades && i > releaseFrom) g *= Math.max(0, 1 - (i - releaseFrom) / releaseLength);
    if (n - i < soft) g *= (n - i) / soft;
    if (first + i >= 0) out[first + i] += x * g;
  }
}

/** Holds back what is too loud, like the limiter of the game, and never lets a peak through. */
export function limit([l, r], rate) {
  const { threshold, knee, ratio, attack, release, top } = ROOM.limiter, rise = Math.exp(-1 / (attack * rate)), fall = Math.exp(-1 / (release * rate));
  const reduce = (level) => { const over = level - threshold; return over <= 0 ? 0 : over < knee ? (1 / ratio - 1) * over * over / (2 * knee) : (1 / ratio - 1) * (over - knee / 2); };
  const makeup = 10 ** (-reduce(0) * 0.6 / 20) * top, ahead = Math.round(0.003 * rate);
  let held = 0;
  for (let i = 0; i < l.length; i++) {
    const level = Math.max(Math.abs(l[i]), Math.abs(r[i])), want = level > 1e-5 ? reduce(20 * Math.log10(level)) : 0;
    held = want + (held - want) * (want < held ? rise : fall);
    const g = 10 ** (held / 20) * makeup;
    l[i] *= g; r[i] *= g;
  }
  // the last safety: look three thousandths of a second ahead and bend down before a peak arrives
  const ceiling = 0.97, need = new Float32Array(l.length).fill(1);
  let any = false;
  for (let i = 0; i < l.length; i++) { const p = Math.max(Math.abs(l[i]), Math.abs(r[i])); if (p > ceiling) { any = true; need[i] = ceiling / p; } }
  if (any) {
    let g = 1;
    for (let i = l.length - 1; i >= 0; i--) { g = Math.min(need[i], g + (1 - g) / ahead * 3); need[i] = g; }              // backwards: come down in time
    g = 1;
    const back = 1 / (0.08 * rate);
    for (let i = 0; i < l.length; i++) { g = Math.min(need[i], g + back); l[i] *= g; r[i] *= g; }
  }
  return any;
}

/** Loudness as people hear it (LUFS, after ITU-R BS.1770): two filters, blocks of 0.4 s, quiet ones left out. */
export function loudness([l, r], rate) {
  const block = Math.round(0.4 * rate), hop = Math.round(0.1 * rate), powers = [];
  const heard = [l, r].map((x) => run(biquad('high', 38, rate, { q: 0.5 }), run(biquad('highshelf', 1500, rate, { gain: 4 }), Float32Array.from(x))));
  for (let from = 0; from + block <= l.length; from += hop) powers.push(rmsOf(heard[0], from, from + block) ** 2 + rmsOf(heard[1], from, from + block) ** 2);
  const level = (list) => -0.691 + 10 * Math.log10(list.reduce((a, b) => a + b, 0) / list.length + 1e-12), loud = powers.filter((p) => -0.691 + 10 * Math.log10(p + 1e-12) > -70);
  if (!loud.length) return -Infinity;
  const gate = level(loud) - 10, kept = loud.filter((p) => -0.691 + 10 * Math.log10(p) > gate);
  return level(kept.length ? kept : loud);
}
export const decibels = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/**
 * Renders a song. bank(id) → what prepare() gave for that instrument.
 * options: rate, from / to (form steps), solo / mute (layer ids or tags), tail (seconds of echo at the end), onProgress(0..1), human, seed, volume.
 * Returns { rate, left, right, seconds, peak, rms, loudness, held (limiter had to work hard), layers: [{ id, rms, peak, notes, share }] }
 */
export function renderSong(song, bank, options = {}) {
  const { rate = RATE, from = 0, to = song.form.length - 1, solo = [], mute = [], tail = 2.5, onProgress = () => {}, human = true, seed = 1, volume = 1 } = options;
  const show = perform(song, { instruments: (id) => bank(id)?.doc, human, seed }), first = show.steps[from], final = show.steps[to];
  if (!first || !final || to < from) throw new Error(`the form has the steps 0 to ${show.steps.length - 1}`);
  const begin = first.at, end = final.at + final.seconds, length = Math.ceil((end - begin + tail) * rate) + 1;
  const left = new Float32Array(length), right = new Float32Array(length), sendL = new Float32Array(length), sendR = new Float32Array(length), dry = new Float32Array(length), report = [];
  const named = (list, layer) => list.includes(layer.id) || list.includes(layer.tag) || list.includes(layer.i), layers = layersOf(song);

  layers.forEach((layer, index) => {
    const instrument = bank(resolve(song, layer.i)), mix = mixOf(song, layer.id, instrument?.doc);
    const heard = instrument && !(solo.length ? !named(solo, layer) : mix.mute || named(mute, layer));
    const events = show.events.filter((e) => e.layer === layer.id && e.step >= from && e.step <= to);
    onProgress(0.7 * index / layers.length);
    if (!heard || !events.length) { report.push({ id: layer.id, notes: events.length, silent: true, rms: 0, peak: 0 }); return; }
    dry.fill(0);
    let sounding = 0;
    for (const e of events) { const v = voice(instrument, e); if (v && v.gain > 0.003) { addNote(dry, rate, e.t - begin, v); sounding++; } }
    const angle = (Math.max(-1, Math.min(1, mix.pan)) + 1) * Math.PI / 4, l = Math.cos(angle) * mix.level, r = Math.sin(angle) * mix.level;
    for (let i = 0; i < length; i++) { const x = dry[i]; if (x) { left[i] += x * l; right[i] += x * r; sendL[i] += x * l * mix.wet; sendR[i] += x * r * mix.wet; } }
    report.push({ id: layer.id, notes: events.length, sounding, rms: rmsOf(dry) * mix.level, peak: peakOf(dry) * mix.level });
  });

  const echo = roomEcho(rate), wet = reverberate([sendL, sendR], echo, length, echoScale(echo, rate) * ROOM.echo, (u) => onProgress(0.7 + 0.25 * u));
  for (const [x, w] of [[left, wet[0]], [right, wet[1]]]) {
    for (let i = 0; i < length; i++) x[i] += w[i];
    for (const [kind, f, more] of ROOM.shelves) run(biquad(kind, f, rate, more), x);
    for (let i = 0; i < length; i++) x[i] *= ROOM.knob * volume;
  }
  const held = limit([left, right], rate), whole = report.reduce((s, l) => s + l.rms ** 2, 0) || 1;
  const soft = Math.min(length, Math.round(0.4 * rate));
  for (let i = 0; i < soft; i++) { left[length - 1 - i] *= i / soft; right[length - 1 - i] *= i / soft; }
  onProgress(1);
  return {
    rate, left, right, seconds: length / rate, peak: Math.max(peakOf(left), peakOf(right)), rms: Math.hypot(rmsOf(left), rmsOf(right)) / Math.SQRT2, loudness: loudness([left, right], rate), held,
    layers: report.map((l) => ({ ...l, share: l.rms ** 2 / whole })),
  };
}
