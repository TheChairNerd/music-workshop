// A layer is what one player does through the whole song: one tag with one instrument. Rows of the arrangement, channels of the mix.
import { kindOf, instrumentOf, readStep, barsOf } from './notation.js';

export const layerId = (part) => `${part.tag}/${instrumentOf(part)}`;

/** Every layer of a song: { id, tag, i, kinds, sections: { A: [part numbers] } } in the order in which they are written down. */
export function layersOf(song) {
  const layers = new Map();
  for (const [name, section] of Object.entries(song.sections)) {
    section.parts.forEach((part, index) => {
      const id = layerId(part);
      if (!layers.has(id)) layers.set(id, { id, tag: part.tag, i: instrumentOf(part), kinds: new Set(), sections: {} });
      const layer = layers.get(id);
      layer.kinds.add(kindOf(part));
      (layer.sections[name] ||= []).push(index);
    });
  }
  return [...layers.values()].map((l) => ({ ...l, kinds: [...l.kinds] }));
}

/** The form with its times: { index, section, tags, bars, steps, at, seconds }. */
export function stepsOf(song) {
  let at = 0;
  return song.form.map((text, index) => {
    const { section, tags } = readStep(text), bars = song.sections[section] ? barsOf(song.sections[section]) : 0;
    const steps = bars * song.bar, seconds = steps * song.step, step = { index, section, tags, bars, steps, at, seconds };
    at += seconds;
    return step;
  });
}
export const lengthOf = (song) => stepsOf(song).reduce((n, s) => n + s.seconds, 0);

/** Is the layer written in this form step's section, and is it switched on there? "on", "off" or "none". */
export function layerState(layer, step) {
  if (!layer.sections[step.section]) return 'none';
  return step.tags.includes(layer.tag) ? 'on' : 'off';
}

/** Layers ordered by their first entry, so that the arrangement reads like a staircase. */
export function byEntry(song, layers = layersOf(song)) {
  const steps = stepsOf(song);
  const entry = (l) => { const s = steps.find((x) => layerState(l, x) === 'on'); return s ? s.index : 999; };
  return layers.map((l, n) => ({ l, n, e: entry(l) })).sort((a, b) => a.e - b.e || a.n - b.n).map((x) => x.l);
}

/** Which library instrument really plays `name` in this song. */
export const resolve = (song, name) => song.instruments?.[name] || name;

/** The mix of a layer: what the song says, otherwise what the instrument usually has. */
export function mixOf(song, id, instrument) {
  const own = song.mix?.[id] || {}, play = instrument?.play || {};
  return { level: own.level ?? 1, pan: own.pan ?? play.pan ?? 0, wet: own.wet ?? play.wet ?? 0.3, mute: !!own.mute };
}
