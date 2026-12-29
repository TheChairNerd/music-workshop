// From a recording to an instrument: cut off the silence, find the note, find a loop, take several notes apart.
import { peakOf, rmsOf, scale } from './dsp.js';
import { midiOf } from './theory.js';

const db = (x) => 10 ** (x / 20);

/** First and last sample that are louder than `floor` dB below the peak, with a little air around them. */
export function findSound(x, rate, { floor = -46, before = 0.004, after = 0.06 } = {}) {
  const limit = peakOf(x) * db(floor), step = Math.max(1, Math.round(rate * 0.002));
  let from = 0, to = x.length;
  const loud = (a) => peakOf(x.subarray(a, a + step)) > limit;
  if (!peakOf(x)) return { from: 0, to: 0 };
  while (from < x.length && !loud(from)) from += step;
  while (to > from && !loud(Math.max(0, to - step))) to -= step;
  return { from: Math.max(0, Math.round(from - before * rate)), to: Math.min(x.length, Math.round(to + after * rate)) };
}

/** Pitch of one place in the sound (YIN: the shortest shift at which the wave repeats itself). Returns { hz, clarity } or null. */
function pitchAt(x, rate, at, lowest, highest) {
  const longest = Math.min(Math.floor(rate / lowest), Math.floor((x.length - at) / 2)), shortest = Math.max(2, Math.floor(rate / highest));
  if (longest <= shortest + 2) return null;
  const window = Math.min(longest * 2, x.length - at - longest), d = new Float64Array(longest + 1);
  let running = 0;
  for (let lag = 1; lag <= longest; lag++) {
    let s = 0;
    for (let i = 0; i < window; i++) { const q = x[at + i] - x[at + i + lag]; s += q * q; }
    running += s;
    d[lag] = running ? s * lag / running : 1;
  }
  let best = 0;
  for (let lag = shortest; lag < longest; lag++) if (d[lag] < 0.15) { while (lag + 1 < longest && d[lag + 1] < d[lag]) lag++; best = lag; break; }
  if (!best) { best = shortest; for (let lag = shortest; lag < longest; lag++) if (d[lag] < d[best]) best = lag; }
  const a = d[best - 1], b = d[best], c = d[best + 1] ?? b, bend = a + c - 2 * b, exact = best + (bend > 0 ? (a - c) / (2 * bend) : 0);
  return { hz: rate / exact, clarity: Math.max(0, 1 - b) };
}

/** Finds the note of a recording. Returns { hz, midi (with fraction), note, cents, clarity 0..1 } or null when there is no clear pitch. */
export function detectPitch(sound, rate, { lowest = 30, highest = 2400 } = {}) {
  let x = sound, r = rate;
  if (rate > 30000) { const n = Math.floor(x.length / 2), y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = (x[2 * i] + x[2 * i + 1]) / 2; x = y; r = rate / 2; }
  const { from, to } = findSound(x, r), seen = [], room = to - from;
  if (room < r * 0.02) return null;
  for (let k = 0; k < 9; k++) {
    const at = Math.round(from + Math.min(room * 0.1, 0.06 * r) + room * 0.6 * k / 9), p = pitchAt(x, r, at, lowest, highest);
    if (p && p.clarity > 0.5) seen.push({ ...p, midi: midiOf(p.hz), weight: p.clarity * rmsOf(x, at, Math.min(x.length, at + Math.round(r * 0.05))) });
  }
  if (!seen.length) return null;
  const sorted = [...seen].sort((a, b) => a.midi - b.midi), whole = sorted.reduce((s, p) => s + p.weight, 0) || 1;
  let run = 0, middle = sorted[0];
  for (const p of sorted) { run += p.weight; if (run >= whole / 2) { middle = p; break; } }
  const near = seen.filter((p) => Math.abs(p.midi - middle.midi) < 0.6), sum = near.reduce((s, p) => s + p.weight, 0) || 1, midi = near.reduce((s, p) => s + p.midi * p.weight, 0) / sum;
  const clarity = near.reduce((s, p) => s + p.clarity, 0) / seen.length * (near.length / seen.length);
  return { hz: 440 * 2 ** ((midi - 69) / 12), midi, note: Math.round(midi), cents: Math.round((midi - Math.round(midi)) * 100), clarity };
}

/** Looks for the two places in the steady part that resemble each other most. Returns { from, to (samples), match 0..1 } or null. */
export function findLoop(x, rate, { shortest = 0.25 } = {}) {
  const { from, to } = findSound(x, rate), length = to - from, look = Math.round(rate * 0.03);
  if (length < rate * (shortest + 0.35)) return null;
  const rising = (at) => { let i = Math.round(at); while (i < to - 1 && !(x[i] <= 0 && x[i + 1] > 0)) i++; return i; };
  const likeness = (a, b) => { let ab = 0, aa = 0, bb = 0; for (let i = -look; i < look; i += 2) { const p = x[a + i] || 0, q = x[b + i] || 0; ab += p * q; aa += p * p; bb += q * q; } return aa && bb ? (2 * ab) / (aa + bb) : 0; };
  let best = null;
  for (let e = 0; e < 14; e++) {
    let end = rising(from + length * (0.62 + 0.2 * e / 14));
    if (end + look >= to) break;
    for (let s = 0; s < 60; s++) {
      const start = rising(from + length * 0.25 + (length * 0.3) * s / 60);
      if (end - start < shortest * rate) break;
      const match = likeness(start, end);
      if (!best || match > best.match) best = { from: start, to: end, match };
    }
  }
  return best;
}

/** Melts the end of a loop into what stands before its beginning, so that the jump cannot be heard. Returns a new sound that ends at the loop's end. */
export function meltLoop(x, loop, rate, seconds = 0.08) {
  const n = Math.min(Math.round(seconds * rate), loop.from, Math.floor((loop.to - loop.from) / 2)), out = x.slice(0, loop.to), alike = Math.min(1, Math.max(0, loop.match ?? 1));
  for (let i = 0; i < n; i++) {
    const u = (i + 1) / n, v = 1 - u, even = 1 / Math.sqrt(u * u + v * v + 2 * u * v * alike);      // keeps the loudness, however alike the two places are
    out[loop.to - n + i] = (x[loop.to - n + i] * v + x[loop.from - n + i] * u) * even;
  }
  return out;
}

/** Takes a recording with several notes apart, wherever it was quiet in between. Returns [{ from, to }]. */
export function splitNotes(x, rate, { floor = -34, quiet = 0.06, shortest = 0.08 } = {}) {
  const step = Math.round(rate * 0.01), levels = [];
  for (let i = 0; i < x.length; i += step) levels.push(rmsOf(x, i, Math.min(x.length, i + step)));
  const top = Math.max(...levels, 1e-9), on = db(floor) * top, notes = [], gap = Math.round(quiet / 0.01);
  let start = -1, still = 0;
  const close = (end) => { if (start >= 0 && (end - start) * step >= shortest * rate) notes.push({ from: Math.max(0, start * step - Math.round(rate * 0.006)), to: Math.min(x.length, end * step) }); start = -1; still = 0; };
  levels.forEach((v, i) => {
    // a new stroke while the old note still rings: the level jumps up
    const jump = start >= 0 && i - start > 8 && v > top * 0.12 && v > 3.2 * Math.max(levels[i - 2] ?? 0, levels[i - 3] ?? 0, on);
    if (jump) { close(i); start = i; return; }
    if (v > on) { if (start < 0) start = i; still = 0; } else if (start >= 0 && ++still >= gap) close(i - still + 1);
  });
  close(levels.length);
  return notes;
}

/**
 * The whole way: a recording → pieces of an instrument.
 * options: note (midi, otherwise it is found), split, loop ("auto" or true / false), normalise (default true), trim (default true).
 * Returns { rate, pieces: [{ data, note, cents, clarity, loop: [from, to] in seconds, found }] }
 */
export function makePieces(sound, rate, options = {}) {
  const { note, split = false, loop = false, trim = true, level = true } = options;
  const cuts = split ? splitNotes(sound, rate) : [{ from: 0, to: sound.length }], pieces = [];
  for (const cut of cuts) {
    let x = sound.slice(cut.from, cut.to);
    if (trim) { const s = findSound(x, rate); x = x.slice(s.from, s.to); }
    if (!x.length || !peakOf(x)) continue;
    const pitch = detectPitch(x, rate), root = note !== undefined && !split ? note : pitch ? Math.round(pitch.midi * 100) / 100 : null;
    let around = null;
    if (loop) { const l = findLoop(x, rate); if (l && l.match > 0.5) { x = meltLoop(x, l, rate); around = [l.from / rate, l.to / rate]; } }
    if (level) scale(x, 0.85 / peakOf(x));
    if (!around) { const soft = Math.min(x.length, Math.round(0.01 * rate)); for (let i = 0; i < soft; i++) x[x.length - 1 - i] *= i / soft; }
    pieces.push({ data: x, note: root ?? 60, found: root !== null, cents: pitch?.cents ?? 0, clarity: pitch?.clarity ?? 0, loop: around, from: cut.from / rate, to: cut.to / rate });
  }
  return { rate, pieces };
}
