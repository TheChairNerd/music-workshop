// The heavy work beside the page: calculating instruments, unpacking samples, rendering songs. The page never waits.
import { prepare } from '../core/bank.js';
import { renderRecipe } from '../core/synth.js';
import { renderSong } from '../core/render.js';
import { writeWav } from '../core/wav.js';
import { detectPitch, findLoop, findSound, meltLoop, splitNotes } from '../core/sampling.js';
import { peakOf } from '../core/dsp.js';

const ready = new Map();                                                          // instruments, for rendering songs
const jobs = {
  /** Makes an instrument ready; the samples come along as bytes. */
  async prepare({ doc, files, mark }) {
    const entry = await prepare(doc, (name) => files[name] || Promise.reject(new Error(name)));
    ready.set(doc.id, { mark, entry });
    return { zones: entry.zones };
  },
  note({ recipe, midi, seconds }) { const data = renderRecipe(recipe, midi, 44100, { seconds }); return { data, rate: 44100 }; },
  /** Where the notes of a recording are, and which: [{ at, length, note, found, cents, clarity, peak }] in seconds. */
  cuts({ data, rate, split }) {
    return (split ? splitNotes(data, rate) : [{ from: 0, to: data.length }]).map((c) => {
      const part = data.subarray(c.from, c.to), s = findSound(part, rate), x = part.slice(s.from, s.to), p = x.length ? detectPitch(x, rate) : null;
      return { at: (c.from + s.from) / rate, length: x.length / rate, note: p ? Math.round(p.midi * 100) / 100 : 60, found: !!p, cents: p?.cents ?? 0, clarity: p?.clarity ?? 0, peak: peakOf(x) };
    }).filter((c) => c.peak > 1e-4 && c.length > 0.01);
  },
  pitch({ data, rate }) { return detectPitch(data, rate); },
  loop({ data, rate }) { const l = findLoop(data, rate); return l && l.match > 0.5 ? { loop: [l.from / rate, l.to / rate], match: l.match, data: meltLoop(data, l, rate) } : null; },
  render({ song, docs, options }, id) {
    const r = renderSong(song, (name) => ready.has(name) && { ...ready.get(name).entry, doc: docs[name] || ready.get(name).entry.doc }, { ...options, onProgress: (u) => self.postMessage({ id, progress: u }) });
    const wav = writeWav([r.left, r.right], r.rate);
    return { wav, seconds: r.seconds, peak: r.peak, loudness: r.loudness, layers: r.layers };
  },
};
self.onmessage = async ({ data: { id, job, args } }) => {
  try { self.postMessage({ id, result: await jobs[job](args, id) }); } catch (e) { self.postMessage({ id, error: e.message || String(e) }); }
};
