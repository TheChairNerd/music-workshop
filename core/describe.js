// A song in words and numbers: who plays when, how much, how high, how loud. For the MCP and for anyone who cannot look.
import { perform } from './perform.js';
import { layersOf, stepsOf, layerState, byEntry, mixOf, resolve } from './layers.js';
import { noteName, usesFlats, chordName, chordNumber, MODES } from './theory.js';
import { splitChords, KINDS } from './notation.js';

/** instruments(id) → instrument or undefined */
export function describeSong(song, instruments = () => undefined) {
  const show = perform(song, { instruments, human: false }), flats = usesFlats(song.mode, song.key), round = (x, n = 2) => Math.round(x * 10 ** n) / 10 ** n;
  const layers = byEntry(song, layersOf(song)).map((layer) => {
    const events = show.events.filter((e) => e.layer === layer.id), high = events.filter((e) => e.m !== undefined).map((e) => e.m), doc = instruments(resolve(song, layer.i)), mix = mixOf(song, layer.id, doc);
    return {
      layer: layer.id, tag: layer.tag, instrument: resolve(song, layer.i), known: !!doc, written_as: layer.kinds.map((k) => KINDS[k]).join('+'),
      plays_in_steps: show.steps.filter((s) => layerState(layer, s) === 'on').map((s) => s.index), rests_in_steps: show.steps.filter((s) => layerState(layer, s) === 'off').map((s) => s.index),
      notes: events.length, notes_per_step: show.steps.map((s) => events.filter((e) => e.step === s.index).length),
      ...(high.length ? { range: [noteName(Math.min(...high), flats), noteName(Math.max(...high), flats)] } : {}), loudness: round(events.reduce((s, e) => s + e.v, 0) / Math.max(1, events.length) * mix.level), mix: { level: mix.level, pan: mix.pan, echo: mix.wet, ...(mix.mute ? { mute: true } : {}) },
    };
  });
  const steps = stepsOf(song).map((s) => ({ step: s.index, section: s.section, from: round(s.at, 1), seconds: round(s.seconds, 1), bars: s.bars, playing: layers.filter((l) => l.plays_in_steps.includes(s.index)).map((l) => l.layer) }));
  const sections = Object.fromEntries(Object.entries(song.sections).map(([name, s]) => [name, { bars: splitChords(s.chords).length, chords: s.chords, names: splitChords(s.chords).map((c) => c.map((r) => chordName(song.mode, song.key, r)).join('/')).join(' '), numbers: splitChords(s.chords).map((c) => c.map((r) => chordNumber(song.mode, r)).join('/')).join(' '), parts: s.parts.map((p, n) => `${n}: ${p.tag}/${p.i || 'skin'}`) }]));
  return {
    id: song.id, title: song.title, key: `${noteName(song.key, flats)} ${song.mode}`, scale: MODES[song.mode].map((x) => noteName(song.key + x, flats).replace(/-?\d+$/, '')).join(' '),
    bar: song.bar, step_seconds: song.step, beats_per_minute: round(60 / (song.step * (song.bar === 6 ? 3 : 2)), 0), seconds: round(show.seconds, 1), steps, layers, sections,
  };
}

/** The same as a table to read: rows = layers, columns = form steps. */
export function layerTable(description) {
  const width = Math.max(5, ...description.layers.map((l) => l.layer.length)), cells = description.steps.map((s) => `${s.step}:${s.section}`), wide = cells.map((c) => Math.max(5, c.length));
  const row = (head, list) => `${head.padEnd(width)}  ${list.map((c, n) => String(c).padEnd(wide[n])).join(' ')}`.trimEnd();
  return [row('layer', cells), ...description.layers.map((l) => row(l.layer, description.steps.map((s) => (l.plays_in_steps.includes(s.step) ? `■ ${l.notes_per_step[s.step]}` : l.rests_in_steps.includes(s.step) ? '·' : ''))))].join('\n');
}
