// Instruments made ready to play: every zone and every drum as an array of samples in memory. Shared by the page and by Node.
import { renderRecipe } from './synth.js';
import { readWav, toMono } from './wav.js';
import { readFlac } from './flac.js';
import { RATE } from './dsp.js';

/** Bytes of a sample file → { data, rate } (one channel). */
export function decodeSample(bytes) {
  const flac = bytes[0] === 0x66 && bytes[1] === 0x4c, { rate, channels } = flac ? readFlac(bytes) : readWav(bytes);
  return { rate, data: toMono(channels) };
}

/**
 * Makes one instrument ready. readSample(file) → bytes or { data, rate } (may be a promise).
 * Returns { doc, zones: [{ note | n, data, rate, seconds, gain, loop }] }.
 */
export async function prepare(doc, readSample) {
  const open = new Map();
  const file = (name) => {
    if (!open.has(name)) open.set(name, Promise.resolve(readSample(name)).then((x) => (x.data ? x : decodeSample(x))));
    return open.get(name);
  };
  const cut = async (z) => {
    const { data, rate } = await file(z.file), from = Math.round((z.at || 0) * rate), to = z.length ? Math.min(data.length, from + Math.round(z.length * rate)) : data.length;
    return { data: data.slice(from, to), rate, seconds: (to - from) / rate, gain: z.gain ?? 1, loop: z.loop || null };
  };
  const calculated = (recipe, midi) => { const data = renderRecipe(recipe, midi, RATE); return { data, rate: RATE, seconds: data.length / RATE, gain: 1, loop: null }; };

  let zones;
  if (doc.drums) zones = await Promise.all(doc.drums.map(async (d, n) => ({ ...(d.recipe ? { ...calculated(d.recipe, 60), gain: d.gain ?? 1 } : await cut(d)), n: d.n ?? n, sign: d.sign })));
  else if (doc.recipe) zones = doc.roots.map((note) => ({ ...calculated(doc.recipe, note), note }));
  else zones = await Promise.all(doc.zones.map(async (z) => ({ ...await cut(z), note: z.note })));
  return { doc, zones };
}

/** The instruments a song needs, by library id. */
export function neededBy(song) {
  const ids = new Set();
  for (const section of Object.values(song.sections)) for (const part of section.parts) { const name = part.i || 'skin'; ids.add(song.instruments?.[name] || name); }
  return [...ids];
}
