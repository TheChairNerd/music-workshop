// Every way to change a song or an instrument, as named operations on plain data. The page and the MCP use the same ones.
// An operation never changes what it is given; it returns a new document, so that the old one is the undo.
import { MODES } from './theory.js';
import { readStep, writeStep, splitBars, joinBars, readEvents, writeEvents, readHits, writeHits, readDegree, writeDegree, isNoteSign, kindOf, instrumentOf, barsOf, splitChords, LOW_DEGREE, TOP_DEGREE } from './notation.js';
import { layersOf, layerId } from './layers.js';
import { normaliseSong, normaliseInstrument, FAMILIES } from './format.js';
import { model } from './synth.js';

export class EditError extends Error {}
const refuse = (text) => { throw new EditError(text); };

// ── Finding things ──────────────────────────────────────────────────────
const sectionOf = (song, name) => song.sections[name] || refuse(`there is no section "${name}"; there are ${Object.keys(song.sections).join(', ')}`);
function stepAt(song, index) {
  if (!Number.isInteger(index) || index < 0 || index >= song.form.length) refuse(`there is no form step ${index}; the form has steps 0 to ${song.form.length - 1}`);
  return readStep(song.form[index]);
}
/** A layer by its id "tag/instrument" or, when it is the only one, by its tag. */
export function findLayer(song, name) {
  const layers = layersOf(song), exact = layers.find((l) => l.id === name);
  if (exact) return exact;
  const loose = layers.filter((l) => l.tag === name);
  if (loose.length === 1) return loose[0];
  return refuse(loose.length ? `"${name}" means several layers: ${loose.map((l) => l.id).join(', ')}` : `there is no layer "${name}"; there are ${layers.map((l) => l.id).join(', ')}`);
}
/** A part by its number, by its layer id or by its tag. */
export function findPart(song, sectionName, which) {
  const { parts } = sectionOf(song, sectionName);
  if (Number.isInteger(which)) return which >= 0 && which < parts.length ? which : refuse(`section ${sectionName} has parts 0 to ${parts.length - 1}, not ${which}`);
  const exact = parts.findIndex((p) => layerId(p) === which);
  if (exact >= 0) return exact;
  const loose = parts.map((p, n) => [p, n]).filter(([p]) => p.tag === which);
  if (loose.length === 1) return loose[0][1];
  return refuse(loose.length ? `"${which}" means several parts of section ${sectionName}; give the number: ${loose.map(([p, n]) => `${n} (${instrumentOf(p)})`).join(', ')}` : `section ${sectionName} has no part "${which}"; there are ${parts.map((p, n) => `${n} ${layerId(p)}`).join(', ')}`);
}
const freeName = (base, taken) => { let name = base; for (let n = 2; taken.has(name); n++) name = `${base}${n}`; return name; };
const allTags = (song) => new Set(Object.values(song.sections).flatMap((s) => s.parts.map((p) => p.tag)));

/** Gives one layer a tag of its own, so that it can be switched without the others that shared it. Nothing sounds different. */
function giveOwnTag(song, layer) {
  const tag = freeName(layer.i.replace(/[^A-Za-z0-9-]/g, '') || 'part', allTags(song));
  for (const name of Object.keys(layer.sections)) for (const n of layer.sections[name]) song.sections[name].parts[n].tag = tag;
  song.form = song.form.map((text) => { const s = readStep(text); if (layer.sections[s.section] && s.tags.includes(layer.tag)) s.tags.push(tag); return writeStep(s); });
  // the old tag goes where nobody carries it any more
  song.form = song.form.map((text) => { const s = readStep(text), left = song.sections[s.section]?.parts.some((p) => p.tag === layer.tag); return left ? text : writeStep({ ...s, tags: s.tags.filter((x) => x !== layer.tag) }); });
  const id = `${tag}/${layer.i}`;
  if (song.mix?.[layer.id]) { song.mix[id] = song.mix[layer.id]; delete song.mix[layer.id]; }
  return tag;
}

/** Fits a row of signs to a number of steps: cut, or filled up (a held note goes on, drums and silence stay silent). */
function fit(signs, want, drums) {
  const out = signs.slice(0, want), more = drums || !signs.length || signs.at(-1) === '.' ? '.' : '_';
  while (out.length < want) out.push(more);
  return out;
}
const shiftSign = (sign, by) => {
  if (!isNoteSign(sign)) return sign;
  const turn = sign[0] === '~' ? '~' : '', notes = sign.replace('~', '').split('+').map((w) => readDegree(w) + by);
  if (notes.some((n) => n < LOW_DEGREE || n > TOP_DEGREE)) refuse(`"${sign}" moved by ${by} steps leaves the written range (5, down to 21 up); change the octave of the part instead`);
  return turn + notes.map(writeDegree).join('+');
};
function editEvents(song, sectionName, part, change) {
  const p = sectionOf(song, sectionName).parts[part], kind = kindOf(p);
  if (kind !== 'n' && kind !== 'a') refuse('single notes can be changed in lines (n) and patterns (a); pads and drums have their own signs');
  const count = kind === 'a' ? 1 : barsOf(song.sections[sectionName]), events = readEvents(splitBars(p[kind]), song.bar);
  p[kind] = writeEvents(change(events, count * song.bar), count, song.bar);
}
function readGiven(degrees) {
  return degrees.map((d) => {
    if (typeof d === 'number') return d;
    if (!/^\d{1,2},?$/.test(d)) refuse(`"${d}" is no note; use 1 to 21 or "5," for an octave down`);
    return readDegree(d);
  });
}

// ── The operations ──────────────────────────────────────────────────────
const text = (description) => ({ type: 'string', description }), whole = (description, more = {}) => ({ type: 'integer', description, ...more }), real = (description, more = {}) => ({ type: 'number', description, ...more }), yes = (description) => ({ type: 'boolean', description });
const SECTION = text('Name of the section, e.g. "A"'), PART = { description: 'The part: its number in the section, or its layer id "tag/instrument", or its tag', anyOf: [{ type: 'integer' }, { type: 'string' }] };
const STEP = whole('Number of the form step, counted from 0'), LAYER = text('Layer id "tag/instrument" (see describe_song), or the tag when only one instrument has it');
export const PART_FIELDS = {
  tag: text('Name of the part in the form'), i: text('Instrument id; leave out for the drum kit "skin"'), oct: whole('Octave above or below the key note', { minimum: -4, maximum: 4 }), v: real('Loudness', { minimum: 0, maximum: 1.5 }),
  n: text('Line: signs for every bar'), a: text('Pattern: one bar, counted from the chord'), p: text('Pad: notes of the held chord, e.g. "1 5 10"'), d: text('Drums: one or more bars that repeat'),
  turn: real('How often the player adds small turns, 0 to 1', { minimum: 0, maximum: 1 }), root: whole('Keeps a pad on this degree whatever the chord', { minimum: 1, maximum: 7 }),
};
const PART_OBJECT = { type: 'object', description: 'A part: tag, v, oct and i, and exactly one of n, a, p, d', properties: PART_FIELDS, required: ['tag', 'v'], additionalProperties: false };
const META = {
  title: text('Title'), notes: text('Remarks'), mode: { type: 'string', enum: Object.keys(MODES) }, key: whole('Key note as a midi number, 62 = D4', { minimum: 24, maximum: 96 }), step: real('Seconds per step', { minimum: 0.05, maximum: 2 }), vol: real('Loudness of the whole song', { minimum: 0, maximum: 2 }), swing: real('How late every second step comes, as a part of a step', { minimum: 0, maximum: 0.6 }),
  war: yes('Battle music: full strength, repeats from the second form step in the game'), age: { type: ['integer', 'null'], description: 'Age of the game (5 to 8) it belongs to; null for the older ages', minimum: 1, maximum: 8 }, seasons: { type: ['array', 'null'], description: 'Seasons it is played in: 0 spring to 3 winter', items: { type: 'integer', minimum: 0, maximum: 3 } }, own: yes('Always these instruments, whatever realm is played'), once: yes('Played once, not repeated'),
};

/** name → { does, args (JSON schema properties), needs (required), run(song, args) → sentence }. `song` is already a private copy. */
export const SONG_OPS = {
  set_meta: {
    does: 'Changes title, notes, mode, key, tempo (step) and the other fields of the whole song. null takes an optional field away.', args: META, needs: [],
    run(song, a) { const keys = Object.keys(a); if (!keys.length) refuse('nothing to change was given'); for (const k of keys) if (a[k] === null) delete song[k]; else song[k] = a[k]; return `set ${keys.join(', ')}`; },
  },
  set_bar: {
    does: 'Changes the number of steps in a bar and fits every pattern to it (cut, or filled up).', args: { bar: whole('Steps in a bar', { minimum: 2, maximum: 16 }) }, needs: ['bar'],
    run(song, { bar }) { song.bar = bar; for (const s of Object.values(song.sections)) for (const p of s.parts) { const k = kindOf(p); if (k !== 'p') p[k] = joinBars(splitBars(p[k]).map((b) => fit(b, bar, k === 'd'))); } return `bars now have ${bar} steps`; },
  },
  set_form: { does: 'Replaces the whole form, e.g. ["O:harp", "A:harp+flute"].', args: { form: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Form steps' } }, needs: ['form'], run(song, { form }) { song.form = [...form]; return `the form has ${form.length} steps`; } },
  add_form_step: {
    does: 'Puts a step into the form. Without "layers" everybody who is written in the section plays.', args: { section: SECTION, tags: { type: 'array', items: { type: 'string' }, description: 'Tags that play' }, at: whole('Position; at the end when left out', { minimum: 0 }) }, needs: ['section'],
    run(song, { section, tags, at = song.form.length }) { const s = sectionOf(song, section); song.form.splice(at, 0, writeStep({ section, tags: tags || [...new Set(s.parts.map((p) => p.tag))] })); return `step ${Math.min(at, song.form.length - 1)} plays section ${section}`; },
  },
  remove_form_step: { does: 'Takes a step out of the form.', args: { step: STEP }, needs: ['step'], run(song, { step }) { stepAt(song, step); if (song.form.length === 1) refuse('the last step of the form cannot be removed'); song.form.splice(step, 1); return `step ${step} removed`; } },
  duplicate_form_step: { does: 'Repeats a step of the form right behind itself.', args: { step: STEP }, needs: ['step'], run(song, { step }) { stepAt(song, step); song.form.splice(step, 0, song.form[step]); return `step ${step} repeated`; } },
  move_form_step: { does: 'Moves a step of the form to another position.', args: { step: STEP, to: whole('New position', { minimum: 0 }) }, needs: ['step', 'to'], run(song, { step, to }) { stepAt(song, step); stepAt(song, to); const [s] = song.form.splice(step, 1); song.form.splice(to, 0, s); return `step ${step} moved to ${to}`; } },
  set_layer_on: {
    does: 'Lets a layer play, or rest, in one step of the form. If its tag is shared with other instruments, the layer gets a tag of its own first.', args: { step: STEP, layer: LAYER, on: yes('Plays or rests') }, needs: ['step', 'layer', 'on'],
    run(song, { step, layer: name, on }) {
      const s = stepAt(song, step), layer = findLayer(song, name);
      if (!layer.sections[s.section]) refuse(`the layer "${layer.id}" has nothing written in section ${s.section}; add a part first`);
      if (s.tags.includes(layer.tag) === on) return `${layer.id} already ${on ? 'plays' : 'rests'} in step ${step}`;
      const shared = song.sections[s.section].parts.some((p) => p.tag === layer.tag && instrumentOf(p) !== layer.i);
      const tag = shared ? giveOwnTag(song, layer) : layer.tag, now = readStep(song.form[step]);
      now.tags = on ? [...new Set([...now.tags, tag])] : now.tags.filter((x) => x !== tag);
      song.form[step] = writeStep(now);
      return `${tag} ${on ? 'plays' : 'rests'} in step ${step}`;
    },
  },
  add_section: {
    does: 'Adds a section: empty, with parts, or as a copy of another one.', args: { name: SECTION, chords: text('One chord degree per bar, e.g. "1 4 5 1"'), parts: { type: 'array', items: PART_OBJECT }, copy_of: text('Name of a section to copy') }, needs: ['name'],
    run(song, { name, chords, parts, copy_of: copy }) { if (song.sections[name]) refuse(`section "${name}" exists already`); const from = copy ? structuredClone(sectionOf(song, copy)) : { chords: '1 1 1 1', parts: [] }; song.sections[name] = { chords: chords ?? from.chords, parts: parts ?? from.parts }; return `section ${name} added`; },
  },
  rename_section: { does: 'Gives a section another name, also in the form.', args: { name: SECTION, to: text('New name') }, needs: ['name', 'to'], run(song, { name, to }) { sectionOf(song, name); if (song.sections[to]) refuse(`section "${to}" exists already`); song.sections = Object.fromEntries(Object.entries(song.sections).map(([k, v]) => [k === name ? to : k, v])); song.form = song.form.map((t) => { const s = readStep(t); return s.section === name ? writeStep({ ...s, section: to }) : t; }); return `section ${name} is now ${to}`; } },
  remove_section: { does: 'Removes a section and every step of the form that plays it.', args: { name: SECTION }, needs: ['name'], run(song, { name }) { sectionOf(song, name); const form = song.form.filter((t) => readStep(t).section !== name); if (!form.length) refuse('the form would be empty; the last section cannot be removed'); delete song.sections[name]; song.form = form; return `section ${name} removed`; } },
  set_chords: {
    does: 'Changes the chords of a section. With more or fewer bars, the lines are filled with silence or cut.', args: { section: SECTION, chords: text('One chord degree per bar, "3/7" changes halfway') }, needs: ['section', 'chords'],
    run(song, { section, chords }) { const s = sectionOf(song, section), before = barsOf(s), bars = splitChords(chords).length; s.chords = chords; if (bars && bars !== before) for (const p of s.parts) if (kindOf(p) === 'n') { const b = splitBars(p.n).slice(0, bars); while (b.length < bars) b.push(new Array(song.bar).fill('.')); p.n = joinBars(b); } return `chords of ${section}: ${chords}`; },
  },
  add_part: { does: 'Adds a part to a section and lets it play in the form steps given (all steps of that section when left out, none with []).', args: { section: SECTION, part: PART_OBJECT, steps: { type: 'array', items: { type: 'integer', minimum: 0 }, description: 'Form steps in which it plays' } }, needs: ['section', 'part'], run(song, { section, part, steps }) { sectionOf(song, section).parts.push(structuredClone(part)); song.form = song.form.map((t, n) => { const s = readStep(t); if (s.section !== section || s.tags.includes(part.tag) || (steps && !steps.includes(n))) return t; return writeStep({ ...s, tags: [...s.tags, part.tag] }); }); return `${layerId(part)} added to section ${section}`; } },
  update_part: {
    does: 'Changes fields of a part. null takes an optional field away; giving another of n, a, p, d replaces the old one.', args: { section: SECTION, part: PART, set: { type: 'object', description: 'Fields to change', properties: Object.fromEntries(Object.entries(PART_FIELDS).map(([k, v]) => [k, { ...v, type: [v.type, 'null'] }])), additionalProperties: false } }, needs: ['section', 'part', 'set'],
    run(song, { section, part, set }) { const n = findPart(song, section, part), p = song.sections[section].parts[n], old = layerId(p), kind = ['n', 'a', 'p', 'd'].find((k) => set[k] != null); if (kind) for (const k of ['n', 'a', 'p', 'd']) if (k !== kind) delete p[k]; for (const [k, v] of Object.entries(set)) if (v === null) delete p[k]; else p[k] = v; const now = layerId(p); if (now !== old && song.mix?.[old] && !layersOf(song).some((l) => l.id === old)) { song.mix[now] = song.mix[old]; delete song.mix[old]; } return `part ${n} of ${section}: ${Object.keys(set).join(', ')} changed`; },
  },
  remove_part: { does: 'Removes a part from a section.', args: { section: SECTION, part: PART }, needs: ['section', 'part'], run(song, { section, part }) { const n = findPart(song, section, part), [p] = song.sections[section].parts.splice(n, 1); if (!song.sections[section].parts.some((x) => x.tag === p.tag)) song.form = song.form.map((t) => { const s = readStep(t); return s.section === section ? writeStep({ ...s, tags: s.tags.filter((x) => x !== p.tag) }) : t; }); return `${layerId(p)} removed from ${section}`; } },
  duplicate_part: { does: 'Copies a part, within its section or into another one, optionally with another instrument, tag or octave.', args: { section: SECTION, part: PART, to: text('Section to copy into; the same one when left out'), i: text('Instrument of the copy'), tag: text('Tag of the copy'), oct: PART_FIELDS.oct }, needs: ['section', 'part'], run(song, { section, part, to = section, i, tag, oct }) { const p = structuredClone(song.sections[section].parts[findPart(song, section, part)]), target = sectionOf(song, to); if (i) p.i = i; if (oct !== undefined) p.oct = oct; p.tag = tag || (to === section ? freeName(i || p.tag, allTags(song)) : p.tag); if (kindOf(p) === 'n') { const b = splitBars(p.n).slice(0, barsOf(target)); while (b.length < barsOf(target)) b.push(new Array(song.bar).fill('.')); p.n = joinBars(b); } target.parts.push(p); song.form = song.form.map((t) => { const s = readStep(t); return s.section === to && !s.tags.includes(p.tag) ? writeStep({ ...s, tags: [...s.tags, p.tag] }) : t; }); return `${layerId(p)} added to ${to}`; } },
  put_note: {
    does: 'Writes one note (or several struck together) into a line or pattern. What it overlaps is shortened.', args: { section: SECTION, part: PART, at: whole('Step from the beginning of the section, counted from 0', { minimum: 0 }), len: whole('Steps it is held', { minimum: 1 }), notes: { type: 'array', minItems: 1, items: { anyOf: [{ type: 'integer' }, { type: 'string' }] }, description: 'Notes of the scale: 1, 8, "5,"' }, turn: yes('With a quick turn') }, needs: ['section', 'part', 'at', 'notes'],
    run(song, { section, part, at, len = 1, notes, turn = false }) {
      const n = findPart(song, section, part), degrees = readGiven(notes);
      if (degrees.some((d) => d < LOW_DEGREE || d > TOP_DEGREE)) refuse('notes go from "1," to 21');
      editEvents(song, section, n, (events, total) => { if (at >= total) refuse(`step ${at} lies behind the end (${total} steps)`); return placeEvent(events, { at, len: Math.min(len, total - at), degrees, turn }); });
      return `${notes.join('+')} at step ${at} of ${section}`;
    },
  },
  remove_note: { does: 'Takes the note that begins or sounds at a step out of a line or pattern.', args: { section: SECTION, part: PART, at: whole('Step from the beginning of the section', { minimum: 0 }) }, needs: ['section', 'part', 'at'], run(song, { section, part, at }) { const n = findPart(song, section, part); let found = false; editEvents(song, section, n, (events) => events.filter((e) => { const hit = at >= e.at && at < e.at + e.len; found ||= hit; return !hit; })); return found ? `note at step ${at} removed` : refuse(`no note sounds at step ${at}`); } },
  put_drum: { does: 'Strikes or silences one drum at one step of a drum part.', args: { section: SECTION, part: PART, at: whole('Step from the beginning of the pattern', { minimum: 0 }), drum: text('Sign of the drum, e.g. "B"'), on: yes('Strike or silence; true when left out') }, needs: ['section', 'part', 'at', 'drum'], run(song, { section, part, at, drum, on = true }) { const p = song.sections[section].parts[findPart(song, section, part)]; if (kindOf(p) !== 'd') refuse('this part is not a drum part'); const bars = splitBars(p.d), b = Math.floor(at / song.bar), k = at % song.bar; if (!bars[b]) refuse(`the pattern has ${bars.length * song.bar} steps`); const hits = readHits(bars[b][k]).filter((x) => x !== drum); if (on) hits.push(drum); bars[b][k] = writeHits(hits); p.d = joinBars(bars); return `${drum} ${on ? 'struck' : 'silenced'} at step ${at}`; } },
  transpose: {
    does: 'Moves music up or down: "semitones" changes the key of the whole song, "octaves" the octave of parts, "degrees" moves lines along the scale.', args: { semitones: whole('Half tones, whole song only'), octaves: whole('Octaves'), degrees: whole('Steps of the scale'), section: SECTION, part: PART }, needs: [],
    run(song, { semitones, octaves, degrees, section, part }) {
      if (semitones) { if (section) refuse('half tones change the key of the whole song; use degrees or octaves for a section'); song.key += semitones; }
      if (!semitones && !octaves && !degrees) refuse('give semitones, octaves or degrees');
      const only = section && part !== undefined ? findPart(song, section, part) : null;
      if (octaves || degrees) for (const [name, s] of Object.entries(song.sections)) if (!section || name === section) s.parts.forEach((p, n) => {
        if ((only !== null && n !== only) || kindOf(p) === 'd') return;
        if (octaves) p.oct += octaves;
        if (degrees && kindOf(p) === 'n') p.n = joinBars(splitBars(p.n).map((b) => b.map((x) => shiftSign(x, degrees))));
      });
      return `moved by ${[semitones && `${semitones} half tones`, octaves && `${octaves} octaves`, degrees && `${degrees} steps`].filter(Boolean).join(' and ')}`;
    },
  },
  set_layer_mix: { does: 'Level (1 = as written), place from left to right (-1 to 1), echo (0 to 1.5) and mute of a layer. null goes back to what the instrument usually has.', args: { layer: LAYER, level: { type: ['number', 'null'], minimum: 0, maximum: 2 }, pan: { type: ['number', 'null'], minimum: -1, maximum: 1 }, wet: { type: ['number', 'null'], minimum: 0, maximum: 1.5 }, mute: { type: ['boolean', 'null'] } }, needs: ['layer'], run(song, { layer: name, ...set }) { const { id } = findLayer(song, name), m = { ...song.mix?.[id] }; for (const [k, v] of Object.entries(set)) if (v === null || (k === 'mute' && v === false)) delete m[k]; else m[k] = v; song.mix = { ...song.mix, [id]: m }; return `mix of ${id}: ${Object.entries(set).map(([k, v]) => `${k} ${v}`).join(', ')}`; } },
  set_instrument: {
    does: 'Gives a layer another instrument from the library, everywhere in the song.', args: { layer: LAYER, i: text('Instrument id') }, needs: ['layer', 'i'],
    run(song, { layer: name, i }) { const layer = findLayer(song, name), id = `${layer.tag}/${i}`; for (const [s, list] of Object.entries(layer.sections)) for (const n of list) { const p = song.sections[s].parts[n]; if (kindOf(p) === 'd' && i === 'skin') delete p.i; else p.i = i; } if (song.mix?.[layer.id]) { const { level, mute } = song.mix[layer.id]; song.mix[id] = { ...(level !== undefined && { level }), ...(mute && { mute }) }; delete song.mix[layer.id]; } return `${layer.id} is now played by ${i}`; },
  },
  rename_tag: { does: 'Renames a tag in all sections and in the form.', args: { tag: text('Old tag'), to: text('New tag') }, needs: ['tag', 'to'], run(song, { tag, to }) { const tags = allTags(song); if (!tags.has(tag)) refuse(`nobody is called "${tag}"; there are ${[...tags].join(', ')}`); if (tags.has(to)) refuse(`"${to}" exists already`); for (const l of layersOf(song)) if (l.tag === tag && song.mix?.[l.id]) { song.mix[`${to}/${l.i}`] = song.mix[l.id]; delete song.mix[l.id]; } for (const s of Object.values(song.sections)) for (const p of s.parts) if (p.tag === tag) p.tag = to; song.form = song.form.map((t) => { const s = readStep(t); return writeStep({ ...s, tags: s.tags.map((x) => (x === tag ? to : x)) }); }); return `${tag} is now ${to}`; } },
};

export const INSTRUMENT_OPS = {
  set_name: { does: 'Changes name, family or remarks.', args: { name: text('Name'), family: { type: 'string', enum: FAMILIES }, notes: text('Remarks') }, needs: [], run(doc, a) { Object.assign(doc, a); return `set ${Object.keys(a).join(', ')}`; } },
  set_play: { does: 'How it is played: held (true = as long as the note, false = rings on its own), ring (seconds it rings on), release, reach [low, high] in midi, pan, wet (echo), level. null takes one away.', args: { held: yes('Held or plucked'), ring: real('Seconds', { minimum: 0, maximum: 10 }), release: { type: ['number', 'null'], minimum: 0.01, maximum: 5 }, reach: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 127 }, minItems: 2, maxItems: 2 }, pan: real('-1 to 1', { minimum: -1, maximum: 1 }), wet: real('0 to 1.5', { minimum: 0, maximum: 1.5 }), level: real('0 to 4', { minimum: 0, maximum: 4 }) }, needs: [], run(doc, a) { for (const [k, v] of Object.entries(a)) if (v === null) delete doc.play[k]; else doc.play[k] = v; if (a.reach && doc.recipe) delete doc.roots; return `play: ${Object.keys(a).join(', ')}`; } },
  set_params: { does: 'Turns parameters of the sound model; see list_synth_models for names and ranges. null goes back to the starting value.', args: { params: { type: 'object', description: 'parameter → value' }, drum: text('Sign of the drum, for kits') }, needs: ['params'], run(doc, { params, drum }) { const recipe = recipeOf(doc, drum); for (const [k, v] of Object.entries(params)) if (v === null) delete recipe.params[k]; else recipe.params[k] = v; return `turned ${Object.keys(params).join(', ')}`; } },
  set_model: { does: 'Changes the sound model, optionally with one of its presets.', args: { model: text('Model id'), preset: text('Preset id'), drum: text('Sign of the drum, for kits') }, needs: ['model'], run(doc, { model: id, preset, drum }) { const m = model(id) || refuse(`there is no model "${id}"`), p = preset ? m.presets.find((x) => x.id === preset) || refuse(`the model ${id} has the presets ${m.presets.map((x) => x.id).join(', ')}`) : m.presets[0], recipe = recipeOf(doc, drum); recipe.model = id; recipe.params = { ...p.params }; if (!doc.drums) { doc.family = m.family; doc.play = { ...doc.play, ring: undefined, release: undefined, ...m.play, ...p.play }; } return `model ${id}, preset ${p.id}`; } },
  set_seed: { does: 'Another roll of the dice: the same instrument, built by another hand.', args: { seed: whole('Any whole number', { minimum: 0 }), drum: text('Sign of the drum, for kits') }, needs: ['seed'], run(doc, { seed, drum }) { recipeOf(doc, drum).seed = seed; return `seed ${seed}`; } },
  set_drum: { does: 'Adds or replaces a drum of a kit by a recipe.', args: { sign: text('One letter'), name: text('Name'), model: text('Model id'), params: { type: 'object' }, gain: real('Loudness', { minimum: 0, maximum: 8 }) }, needs: ['sign', 'model'], run(doc, { sign, name, model: id, params = {}, gain }) { if (!doc.drums) refuse('this instrument is not a drum kit'); const old = doc.drums.findIndex((d) => d.sign === sign), n = old >= 0 ? doc.drums[old].n ?? old : Math.max(-1, ...doc.drums.map((d, k) => d.n ?? k)) + 1, drum = { sign, n, name: name || doc.drums[old]?.name || sign, ...(gain !== undefined && { gain }), recipe: { model: id, seed: 1, params } }; if (old >= 0) doc.drums[old] = drum; else doc.drums.push(drum); return `drum ${sign}`; } },
  remove_drum: { does: 'Takes a drum out of a kit.', args: { sign: text('Its sign') }, needs: ['sign'], run(doc, { sign }) { const n = doc.drums?.findIndex((d) => d.sign === sign) ?? -1; if (n < 0) refuse(`there is no drum "${sign}"`); doc.drums.forEach((d, k) => { d.n ??= k; }); doc.drums.splice(n, 1); return `drum ${sign} removed`; } },
};
function recipeOf(doc, drum) {
  if (doc.drums) { const d = doc.drums.find((x) => x.sign === drum) || refuse(`give "drum", one of ${doc.drums.map((x) => x.sign).join(' ')}`); return d.recipe || refuse(`the drum ${drum} is a recording; use set_drum to replace it by a recipe`); }
  return doc.recipe || refuse('this instrument is made of recordings; it has no recipe to turn');
}

/** Puts an event into a row of events: one voice, so whatever it covers gives way. */
export function placeEvent(events, event) {
  const end = event.at + event.len, out = [];
  for (const e of events) {
    if (e.at >= event.at && e.at < end) continue;
    out.push(e.at < event.at && e.at + e.len > event.at ? { ...e, len: event.at - e.at } : e);
  }
  out.push(event);
  return out.sort((a, b) => a.at - b.at);
}

function applyWith(table, doc, edits, normalise) {
  const next = structuredClone(doc), done = [];
  edits.forEach((edit, n) => {
    const { op, ...args } = edit || {}, entry = Object.hasOwn(table, op ?? '') ? table[op] : null;
    if (!entry) throw new EditError(`edit ${n}: there is no operation "${op}"; there are ${Object.keys(table).join(', ')}`);
    for (const k of entry.needs) if (args[k] === undefined) throw new EditError(`edit ${n} (${op}): "${k}" is missing`);
    try { done.push(entry.run(next, args)); } catch (e) { if (e instanceof EditError) throw new EditError(`edit ${n} (${op}): ${e.message}`); throw e; }
  });
  return { before: doc, after: normalise(next), done };
}
/** Runs a list of { op, … } on a song. All or nothing. Returns { before, after, done: [sentences] }; the undo is `before`. */
export const editSong = (song, edits) => applyWith(SONG_OPS, song, edits, normaliseSong);
export const editInstrument = (doc, edits) => applyWith(INSTRUMENT_OPS, doc, edits, normaliseInstrument);

/** The operations as a JSON schema for the MCP. */
export function schemaOf(table) {
  return { oneOf: Object.entries(table).map(([op, e]) => ({ type: 'object', title: op, description: e.does, properties: { op: { const: op }, ...e.args }, required: ['op', ...e.needs], additionalProperties: false })) };
}
