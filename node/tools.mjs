// The tools of the MCP: what they are called, what they take, what they do. mcp.mjs only carries the messages.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, StoreError } from './store.mjs';
import { createBank, readSoundFile } from './audio.mjs';
import { editSong, editInstrument, schemaOf, SONG_OPS, INSTRUMENT_OPS, EditError } from '../core/edit.js';
import { normaliseSong, normaliseInstrument, validateSong, validateInstrument, toId, FAMILIES, ID } from '../core/format.js';
import { print, readJson, placeOf } from '../core/json.js';
import { describeSong, layerTable } from '../core/describe.js';
import { MODELS, model, describeModels, fromPreset } from '../core/synth.js';
import { renderSong, decibels } from '../core/render.js';
import { voice } from '../core/perform.js';
import { writeWav } from '../core/wav.js';
import { makePieces, detectPitch } from '../core/sampling.js';
import { spectrum, peakOf, rmsOf } from '../core/dsp.js';
import { toGameModule } from '../core/export-game.js';
import { noteName, noteNumber, MODES } from '../core/theory.js';
import { HELP } from '../core/notation.js';

export class ToolError extends Error {}
const round = (x, n = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : null);
const json = (x) => JSON.stringify(x, null, 1);

const SONG_ID = { type: 'string', description: 'Id of a song, see list_songs' }, INSTRUMENT_ID = { type: 'string', description: 'Id of an instrument, see list_instruments' };
const LAYERS = { type: 'array', items: { type: 'string' }, description: 'Layers by id "tag/instrument", by tag or by instrument' };
const NOTE = { anyOf: [{ type: 'integer', minimum: 0, maximum: 127 }, { type: 'string' }], description: 'Midi number or name: 62 or "D4"' };
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export function createTools(store, { out = path.join(HOME, 'out') } = {}) {
  const bank = createBank(store), undo = new Map();
  const remember = (kind, id, text) => { const key = `${kind}/${id}`, list = undo.get(key) || []; list.push(text); undo.set(key, list.slice(-100)); };
  const findings = (list) => list.map((e) => `- ${e.path || 'document'}: ${e.message}`).join('\n');
  const note = (value) => { const n = typeof value === 'number' ? value : noteNumber(value); if (n === null) throw new ToolError(`"${value}" is no note; write 62 or "D4"`); return n; };
  /** Checks strictly (an unknown instrument is an error here: nobody would hear the part) and saves. */
  function saveSong(doc, { base, backup } = {}) {
    const instruments = store.instruments(), v = validateSong(doc, { instruments, strict: true });
    if (!v.ok) throw new ToolError(`The song was not saved. ${v.errors.length} thing${v.errors.length > 1 ? 's are' : ' is'} wrong:\n${findings(v.errors)}`);
    const old = store.has('songs', doc.id) ? store.read('songs', doc.id).text : null, saved = store.write('songs', doc, { base, backup });
    if (old !== null) remember('songs', doc.id, old);
    return { ...saved, view: describeSong(saved.doc, (x) => instruments.get(x)) };
  }
  function saveInstrument(doc, options) {
    const old = store.has('instruments', doc?.id) ? store.read('instruments', doc.id).text : null, saved = store.write('instruments', doc, options);
    if (old !== null) remember('instruments', doc.id, old);
    return saved;
  }
  const told = (head, saved) => `${head}${saved.warnings.length ? `\nNotes:\n${findings(saved.warnings)}` : ''}`;
  const inShort = (doc) => ({ id: doc.id, name: doc.name, family: doc.family, made_from: doc.drums ? 'drum kit' : doc.recipe ? `model ${doc.recipe.model}` : 'samples', held: doc.play.held, ...(doc.play.reach ? { reach: doc.play.reach.map((m) => noteName(m)).join(' – '), reach_midi: doc.play.reach } : {}), ...(doc.drums ? { drums: Object.fromEntries(doc.drums.map((d) => [d.sign, d.name])) } : {}) });
  function writeOut(name, ending, data) {
    fs.mkdirSync(out, { recursive: true });
    const file = path.join(out, `${name}${ending}`);
    if (path.dirname(file) !== out) throw new ToolError('this name leads out of the folder');
    fs.writeFileSync(file, data);
    return file;
  }
  const outName = (given, fallback) => { if (given === undefined) return fallback; if (!ID.test(given)) throw new ToolError(`"${given}" is no file name here: use lower-case letters, digits and hyphens, no ending and no folder`); return given; };
  const freeId = (kind, wanted, name) => { const id = wanted ?? toId(name, store.ids(kind)); if (!ID.test(id)) throw new ToolError(`"${id}" is no id: use 1 to 48 lower-case letters, digits or hyphens`); if (store.has(kind, id)) throw new ToolError(`"${id}" exists already; choose another id or change the existing one`); return id; };

  const tools = {
    list_songs: { title: 'List songs', about: 'All songs of the library with key, length and where the game plays them.', input: object({}), reads: true, run: () => ({ text: json(store.overview().songs.map(({ rev, notes, titles, ...s }) => s)) }) },
    get_song: { title: 'Get a song as JSON', about: 'The complete song file. Read notation_help first if the signs are new to you.', input: object({ id: SONG_ID }, ['id']), reads: true, run: ({ id }) => ({ text: print(store.read('songs', id).doc) }) },
    describe_song: { title: 'Describe a song', about: 'Who plays when: a table of layers against form steps, with note counts, ranges, loudness, chords by name, and the ids of layers and numbers of parts that the edit operations need.', input: object({ id: SONG_ID }, ['id']), reads: true, run({ id }) { const { doc } = store.read('songs', id), all = store.instruments(), d = describeSong(doc, (x) => all.get(x)); return { text: `${layerTable(d)}\n(■ plays, with the number of notes; · written but resting; blank = nothing written in that section)\n\n${json(d)}`, data: d }; } },
    create_song: {
      title: 'Create a song', about: `Saves a new song. Give the whole song as JSON (mode, key, step, bar, form, sections), or leave parts out and build it with update_song: without sections it starts with one empty section A. Modes: ${Object.keys(MODES).join(', ')}.`,
      input: object({ title: { type: 'string', description: 'Title' }, id: { type: 'string', description: 'Id and file name; made from the title when left out' }, song: { type: 'object', description: 'The song in the format of notation_help (id and title may be missing)' } }, ['title']),
      run({ title, id, song = {} }) { const doc = normaliseSong({ mode: 'dorian', key: 62, step: 0.3, bar: 8, form: song.sections ? undefined : ['A:'], sections: { A: { chords: '1 1 1 1', parts: [] } }, ...song, title, id: freeId('songs', id ?? song.id, title) }); const s = saveSong(doc); return { text: told(`Saved as "${doc.id}", ${s.view.seconds} s long.\n${layerTable(s.view)}`, s), data: { id: doc.id, seconds: s.view.seconds } }; },
    },
    update_song: {
      title: 'Edit a song', about: 'Changes a song by a list of operations, all or nothing; the result must be a valid song. Layers are named "tag/instrument" as in describe_song, parts by their number. A page that shows the song follows at once.',
      input: object({ id: SONG_ID, edits: { type: 'array', minItems: 1, maxItems: 200, items: schemaOf(SONG_OPS), description: 'Operations, carried out in order' } }, ['id', 'edits']),
      run({ id, edits }) { const { doc, rev } = store.read('songs', id), { after, done } = editSong(doc, edits); if (after.id !== id) throw new ToolError('the id cannot be changed'); const s = saveSong(after, { base: rev }); return { text: told(`${done.map((d) => `- ${d}`).join('\n')}\n\n${layerTable(s.view)}`, s), data: { id, done, seconds: s.view.seconds } }; },
    },
    replace_song_json: { title: 'Replace a song', about: 'Overwrites a song with a complete new JSON; the old version goes to the trash. For small changes update_song is safer.', input: object({ id: SONG_ID, song: { type: 'object', description: 'The complete song' } }, ['id', 'song']), destroys: true, run({ id, song }) { const { doc } = store.read('songs', id), s = saveSong(normaliseSong({ ...song, id, title: song.title ?? doc.title }), { backup: true }); return { text: told(`Replaced "${id}".\n${layerTable(s.view)}`, s) }; } },
    validate_song: { title: 'Check a song', about: 'Checks a song without saving: one of the library by id, or JSON given as an object or as text (then mistakes come with their line).', input: object({ id: SONG_ID, song: { type: 'object', description: 'A song to check' }, text: { type: 'string', description: 'The same as text' } }), reads: true, run({ id, song, text }) { let doc = song, places = null; if (text !== undefined) { const r = readJson(text); if (r.error) return { text: `Not valid: line ${r.error.line}, column ${r.error.column}: ${r.error.text}`, data: { ok: false } }; doc = r.value; places = r.places; } else if (id !== undefined) doc = store.read('songs', id).doc; if (!doc) throw new ToolError('give id, song or text'); const v = validateSong(normaliseSong(doc), { instruments: store.instruments(), strict: true }), line = (e) => (places ? `line ${placeOf(places, e.path).line}: ` : ''), list = (l) => l.map((e) => `- ${line(e)}${e.path || 'document'}: ${e.message}`).join('\n'); return { text: `${v.ok ? 'Valid.' : `Not valid:\n${list(v.errors)}`}${v.warnings.length ? `\nNotes:\n${list(v.warnings)}` : ''}`, data: { ok: v.ok, errors: v.errors.map(({ path: p, message }) => ({ path: p, message })), warnings: v.warnings.map(({ path: p, message }) => ({ path: p, message })) } }; } },
    delete_song: { title: 'Delete a song', about: 'Moves a song to library/trash; restore_deleted brings it back.', input: object({ id: SONG_ID }, ['id']), destroys: true, run: ({ id }) => { const entries = store.remove('songs', id); return { text: `"${id}" is in the trash as ${entries[0]}. restore_deleted brings it back.`, data: { entries } }; } },
    list_instruments: { title: 'List instruments', about: 'All instruments with family, reach, and for drum kits the signs of their drums.', input: object({ family: { type: 'string', enum: FAMILIES, description: 'Only this family' } }), reads: true, run: ({ family }) => ({ text: json([...store.instruments().values()].filter((d) => !family || d.family === family).map(inShort)) }) },
    get_instrument: { title: 'Get an instrument as JSON', about: 'The complete instrument file: recipe or samples, reach, place, echo.', input: object({ id: INSTRUMENT_ID }, ['id']), reads: true, run: ({ id }) => ({ text: print(store.read('instruments', id).doc) }) },
    list_synth_models: { title: 'List sound models', about: 'The models from which instruments are calculated, each with its parameters (range, unit, starting value, meaning) and presets. Without "model" only a short list.', input: object({ model: { type: 'string', enum: MODELS.map((m) => m.id), description: 'Everything about one model' } }), reads: true, run: ({ model: id }) => ({ text: json(id ? describeModels([id])[0] : describeModels().map(({ params, presets, ...m }) => ({ ...m, params: params.map((p) => p.key).join(' '), presets: presets.map((p) => p.id).join(' ') }))) }) },
    create_instrument: {
      title: 'Create an instrument', about: 'A new instrument, calculated from a sound model. Start from a preset and change what should be different. For a drum kit give "drums" instead of "model".',
      input: object({ name: { type: 'string', description: 'Name' }, id: { type: 'string', description: 'Id; made from the name when left out' }, model: { type: 'string', enum: MODELS.map((m) => m.id), description: 'Sound model' }, preset: { type: 'string', description: 'Preset of the model' }, params: { type: 'object', description: 'Parameters that differ from the preset' }, family: { type: 'string', enum: FAMILIES }, notes: { type: 'string', description: 'Remarks' }, play: INSTRUMENT_OPS.set_play.args && object(INSTRUMENT_OPS.set_play.args), drums: { type: 'array', minItems: 1, description: 'For a kit: its drums', items: object({ sign: { type: 'string', description: 'One letter used in the notation' }, name: { type: 'string' }, model: { type: 'string', enum: MODELS.map((m) => m.id) }, params: { type: 'object' }, gain: { type: 'number', minimum: 0, maximum: 8 } }, ['sign', 'model']) } }, ['name']),
      run({ name, id, model: modelId, preset, params = {}, family, notes, play = {}, drums }) {
        const free = freeId('instruments', id, name);
        let doc;
        if (drums) doc = { id: free, name, family: 'drums', play: { held: false, ring: 9, pan: 0, wet: 0.3, ...play }, drums: drums.map((d, n) => ({ sign: d.sign, n, name: d.name || d.sign, ...(d.gain !== undefined && { gain: d.gain }), recipe: { model: d.model, seed: 1, params: d.params || {} } })) };
        else { if (!modelId) throw new ToolError('give a model (see list_synth_models) or drums'); const m = model(modelId); if (preset && !m.presets.some((p) => p.id === preset)) throw new ToolError(`the model "${modelId}" has the presets ${m.presets.map((p) => p.id).join(', ')}`); doc = fromPreset(modelId, preset, { id: free, name }); Object.assign(doc.recipe.params, params); Object.assign(doc.play, play); if (family) doc.family = family; }
        if (notes) doc.notes = notes;
        const s = saveInstrument(normaliseInstrument(doc));
        return { text: told(`Saved as "${free}". Use it in a song with "i": "${free}".\n${json(inShort(s.doc))}`, s), data: { id: free } };
      },
    },
    update_instrument: { title: 'Edit an instrument', about: 'Changes an instrument by a list of operations, all or nothing.', input: object({ id: INSTRUMENT_ID, edits: { type: 'array', minItems: 1, items: schemaOf(INSTRUMENT_OPS), description: 'Operations, carried out in order' } }, ['id', 'edits']), run({ id, edits }) { const { doc, rev } = store.read('instruments', id), { after, done } = editInstrument(doc, edits), s = saveInstrument(after, { base: rev }); return { text: told(done.map((d) => `- ${d}`).join('\n'), s), data: { id, done } }; } },
    save_instrument_json: { title: 'Save an instrument as JSON', about: 'Creates or replaces an instrument from complete JSON (the old version goes to the trash).', input: object({ instrument: { type: 'object', description: 'The complete instrument, see get_instrument' } }, ['instrument']), destroys: true, run({ instrument }) { const s = saveInstrument(normaliseInstrument(instrument), { backup: true }); return { text: told(`${s.created ? 'Created' : 'Replaced'} "${s.doc.id}".`, s) }; } },
    sample_instrument: {
      title: 'Make an instrument from a recording', about: 'Reads a sound file on this machine (WAV or FLAC; other kinds when ffmpeg is installed), cuts off silence, finds the note and saves it as an instrument. With split, a recording of several notes one after the other becomes several zones over the keyboard.',
      input: object({ path: { type: 'string', description: 'Full path of the sound file' }, name: { type: 'string', description: 'Name of the instrument' }, id: { type: 'string', description: 'Id; made from the name when left out' }, note: { ...NOTE, description: 'The note that sounds in the file; found by listening when left out' }, split: { type: 'boolean', description: 'The file holds several notes with silence in between' }, loop: { type: 'boolean', description: 'Find a loop, so that notes can be held as long as wanted' }, held: { type: 'boolean', description: 'true: sounds as long as the note is held (wind, bow, voice); false: rings on its own (plucked)' }, family: { type: 'string', enum: FAMILIES }, trim: { type: 'boolean', description: 'Cut silence off (true when left out)' }, notes: { type: 'string', description: 'Remarks' } }, ['path', 'name']),
      run({ path: file, name, id, note: given, split = false, loop = false, held, family = 'plucked', trim = true, notes }) {
        const free = freeId('instruments', id, name), sound = readSoundFile(path.resolve(file)), { pieces } = makePieces(sound.data, sound.rate, { note: given === undefined ? undefined : note(given), split, loop, trim });
        if (!pieces.length) throw new ToolError('there is nothing to hear in this file');
        const names = pieces.map((p, n) => store.writeSample(`${free}${pieces.length > 1 ? `-${n + 1}` : ''}.wav`, writeWav([p.data], sound.rate)));
        const byNote = new Map(); pieces.forEach((p, n) => { const z = { note: p.note, file: names[n], at: 0, length: round(p.data.length / sound.rate, 5), ...(p.loop ? { loop: p.loop.map((x) => round(x, 5)) } : {}) }; if (!byNote.has(Math.round(p.note))) byNote.set(Math.round(p.note), z); });
        const zones = [...byNote.values()].sort((a, b) => a.note - b.note), low = Math.max(0, Math.round(zones[0].note) - 9), high = Math.min(127, Math.round(zones.at(-1).note) + 9);
        const s = saveInstrument(normaliseInstrument({ id: free, name, family, ...(notes ? { notes } : {}), play: { held: held ?? loop, ...((held ?? loop) ? {} : { ring: 1.1 }), reach: [low, Math.max(high, low + 12)], pan: 0, wet: 0.35 }, zones }));
        return { text: told(`Saved as "${free}" with ${zones.length} zone${zones.length > 1 ? 's' : ''}:\n${pieces.map((p, n) => `- ${names[n]}: ${p.found ? `${noteName(p.note)} (${round(p.note)}${p.clarity ? `, clarity ${round(p.clarity)}` : ''})` : 'no clear pitch, placed on C4; give "note" to say what it is'}, ${round(p.data.length / sound.rate)} s${p.loop ? `, loop ${p.loop.map((x) => round(x)).join(' to ')} s` : loop ? ', no good loop found' : ''}`).join('\n')}`, s), data: { id: free, zones } };
      },
    },
    delete_instrument: { title: 'Delete an instrument', about: 'Moves an instrument and the samples only it uses to library/trash. Refused while songs use it, unless force is true.', input: object({ id: INSTRUMENT_ID, force: { type: 'boolean' } }, ['id']), destroys: true, run({ id, force = false }) { if (!store.has('instruments', id)) throw new ToolError(`there is no instrument "${id}"`); const users = store.ids('songs').filter((s) => { try { const d = store.read('songs', s).doc; return Object.values(d.sections).some((x) => x.parts.some((p) => (d.instruments?.[p.i || 'skin'] || p.i || 'skin') === id)); } catch { return false; } }); if (users.length && !force) throw new ToolError(`"${id}" is used by ${users.join(', ')}; give force: true to delete it anyway`); const entries = store.remove('instruments', id); return { text: `"${id}" is in the trash (${entries.length} files).`, data: { entries } }; } },
    restore_deleted: { title: 'Bring back from the trash', about: 'Without entries: lists the trash. With entries: puts them back.', input: object({ entries: { type: 'array', items: { type: 'string' }, description: 'Names from the list' } }), run: ({ entries }) => ({ text: entries?.length ? `Back again: ${store.restore(entries).join(', ')}` : store.trash().slice(0, 100).join('\n') || 'The trash is empty.' }) },
    undo_edit: { title: 'Undo', about: 'Takes back the last change that was made over this connection to a song or an instrument.', input: object({ id: { type: 'string', description: 'Id' }, kind: { type: 'string', enum: ['songs', 'instruments'], description: 'songs when left out' } }, ['id']), run({ id, kind = 'songs' }) { const list = undo.get(`${kind}/${id}`); if (!list?.length) throw new ToolError(`nothing to undo for "${id}"`); store.write(kind, JSON.parse(list.pop())); return { text: `Took back the last change of "${id}"; ${list.length} more can be taken back.` }; } },
    render_song: {
      title: 'Render a song', about: 'Calculates the sound of a song, or of a part of it, as a WAV file in out/ and measures it: length, peak, loudness (LUFS; the game’s own songs lie between -18 and -14), and the level and share of every layer. This is how to judge a mix without ears.',
      input: object({ id: SONG_ID, section: { type: 'string', description: 'Only the first form step that plays this section' }, from_step: { type: 'integer', minimum: 0, description: 'First form step' }, to_step: { type: 'integer', minimum: 0, description: 'Last form step' }, solo: { ...LAYERS, description: `Only these. ${LAYERS.description}` }, mute: { ...LAYERS, description: `Without these. ${LAYERS.description}` }, name: { type: 'string', description: 'File name without ending' } }, ['id']),
      async run({ id, section, from_step: from, to_step: to, solo, mute, name }, progress) {
        const { doc } = store.read('songs', id), { bank: ready, missing } = await bank.forSong(doc);
        if (section !== undefined) { from = to = doc.form.findIndex((t) => t.split(':')[0] === section); if (from < 0) throw new ToolError(`no form step plays section "${section}"`); }
        const known = describeSong(doc).layers.flatMap((l) => [l.layer, l.tag, l.instrument]); for (const l of [...(solo || []), ...(mute || [])]) if (!known.includes(l)) throw new ToolError(`there is no layer "${l}"; there are ${[...new Set(describeSong(doc).layers.map((x) => x.layer))].join(', ')}`);
        const file = outName(name, id + (from !== undefined ? `-step${from}${to !== undefined && to !== from ? `-${to}` : ''}` : '') + (solo?.length ? '-solo' : '') + (mute?.length ? '-without' : '')), r = renderSong(doc, ready, { from, to, solo, mute, onProgress: progress }), where = writeOut(file, '.wav', writeWav([r.left, r.right], r.rate));
        const data = { file: where, seconds: round(r.seconds), rate: r.rate, peak: round(r.peak, 3), peak_db: round(decibels(r.peak), 1), loudness_lufs: round(r.loudness, 1), clipped: r.peak >= 1, layers: [...r.layers].sort((a, b) => b.rms - a.rms).map((l) => ({ layer: l.id, notes: l.notes, ...(l.silent ? { silent: true } : { level_db: round(decibels(l.rms), 1), peak_db: round(decibels(l.peak), 1), share_percent: round(l.share * 100, 1) }) })) };
        return { text: `${json(data)}${missing.length ? `\nMissing in the library, therefore silent: ${missing.join(', ')}` : ''}`, data };
      },
    },
    render_note: {
      title: 'Render one note', about: 'Calculates one note (or one drum) of an instrument as WAV and measures it: heard pitch, brightness, attack and how long it rings.', input: object({ id: INSTRUMENT_ID, note: NOTE, drum: { type: 'string', description: 'Sign of the drum, for kits' }, seconds: { type: 'number', minimum: 0.05, maximum: 20, description: 'How long the note is held' }, name: { type: 'string', description: 'File name without ending' } }, ['id']),
      async run({ id, note: given = 60, drum, seconds = 1.5, name }) {
        const entry = await bank.get(id), { doc } = entry, kit = !!doc.drums, zone = kit ? entry.zones.find((z) => z.sign === drum) : null;
        if (kit && !zone) throw new ToolError(`give "drum", one of ${entry.zones.map((z) => z.sign).join(' ')}`);
        const m = kit ? 60 : note(given), v = voice(entry, { ...(kit ? { skin: zone.n } : { m }), len: seconds, v: 1 }), rate = 44100, step = v.rate * v.zone.rate / rate, x = new Float32Array(Math.round(v.stop * rate)), d = v.zone.data;
        for (let i = 0, p = 0; i < x.length; i++, p += step) { if (v.looped) while (p >= v.zone.loop[1] * v.zone.rate) p -= (v.zone.loop[1] - v.zone.loop[0]) * v.zone.rate; const k = p | 0; if (k >= d.length - 1) break; x[i] = (d[k] + (d[k + 1] - d[k]) * (p - k)) * Math.min(1, v.gain) * Math.min(1, (x.length - i) / (v.fades ? v.release * rate : 100)); }
        const pitch = kit ? null : detectPitch(x, rate), bars = spectrum(x, rate, { from: Math.min(x.length >> 2, 4000), bars: 96 }), power = [...bars].map((b) => 10 ** (b / 10)), sum = power.reduce((a, b) => a + b, 0), top = peakOf(x), hop = 441; let attack = 0, end = x.length;
        for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > top * 0.7) { attack = i / rate; break; }
        for (; end > hop && rmsOf(x, end - hop, end) < top * 0.01; end -= hop);
        const data = { file: writeOut(outName(name, `${id}-${kit ? `drum-${drum.toLowerCase()}${drum === drum.toUpperCase() ? '-big' : ''}` : m}`), '.wav', writeWav([x], rate)), wanted: kit ? drum : `${noteName(m)} (${m})`, ...(kit ? {} : { heard: pitch ? `${noteName(pitch.midi)} ${pitch.cents >= 0 ? '+' : ''}${pitch.cents} cents` : 'no clear pitch' }), seconds: round(x.length / rate), peak: round(top, 3), brightness_hz: Math.round(power.reduce((a, p, i) => a + p * 40 * 400 ** (i / 96), 0) / sum), attack_ms: Math.round(attack * 1000), rings_for: round(end / rate) };
        return { text: json(data), data };
      },
    },
    export_for_game: {
      title: 'Export for the game', about: 'Writes a song into out/ as a JavaScript module in the game’s own notation, together with a list of the instruments the game does not have yet (their notes as WAV files too, when with_samples is true).', input: object({ id: SONG_ID, with_samples: { type: 'boolean', description: 'Also write the notes of the missing instruments as WAV files' } }, ['id']),
      async run({ id, with_samples: samples = false }) {
        const { doc } = store.read('songs', id), all = store.instruments(), made = toGameModule(doc, (x) => all.get(x)), files = [writeOut(id, '.js', made.code)], written = {};
        if (samples) for (const m of made.instruments) if (store.has('instruments', m.id)) { const entry = await bank.get(m.id), dir = path.join(out, `${id}-samples`); fs.mkdirSync(dir, { recursive: true }); written[m.id] = entry.zones.map((z) => { const f = `${m.id.replace(/[^a-z]/g, '')}${z.n ?? Math.round(z.note)}.wav`; fs.writeFileSync(path.join(dir, f), writeWav([z.data], z.rate)); return f; }); }
        const list = made.instruments.map((m) => ({ ...m, ...(all.get(m.id) ? { play: all.get(m.id).play, instrument: all.get(m.id) } : {}), ...(written[m.id] ? { samples: written[m.id] } : {}) }));
        files.push(writeOut(id, '-instruments.json', `${JSON.stringify({ song: id, missing_in_game: list, remarks: made.remarks }, null, 2)}\n`));
        return { text: `${files.map((f) => `- ${f}`).join('\n')}\n\n${made.code}\n${list.length ? `The game does not have: ${list.map((m) => `${m.id} (${m.why})`).join('; ')}` : 'The game has every instrument of this song.'}${made.remarks.length ? `\nRemarks:\n${made.remarks.map((r) => `- ${r}`).join('\n')}` : ''}`, data: { files, missing: list.map((m) => m.id), remarks: made.remarks } };
      },
    },
    notation_help: { title: 'How songs are written', about: 'The signs of the notation, the fields of a song and a small complete example.', input: object({}), reads: true, run: () => ({ text: `${HELP}\n\nA SMALL COMPLETE SONG\n${EXAMPLE}\nModes: ${Object.keys(MODES).join(', ')}. More in FORMAT.md (resource workshop://format).` }) },
  };

  return {
    list: () => Object.entries(tools).map(([name, t]) => ({ name, title: t.title, description: t.about, inputSchema: { ...t.input }, annotations: { title: t.title, readOnlyHint: !!t.reads, destructiveHint: !!t.destroys, idempotentHint: !!t.reads, openWorldHint: false } })),
    get: (name) => (Object.hasOwn(tools, name) ? tools[name] : null),
    expected: (e) => e instanceof ToolError || e instanceof EditError || e instanceof StoreError,
  };
}

export const EXAMPLE = print({
  format: 'aetas-song', version: 1, id: 'small-example', title: 'Small example', mode: 'dorian', key: 62, step: 0.3, bar: 6,
  form: ['A:harp', 'A:harp+tune+drum'],
  sections: { A: { chords: '1 4 7 1', parts: [{ tag: 'harp', i: 'harp', oct: -1, v: 0.4, a: '1 5 8 10 8 5' }, { tag: 'tune', i: 'flute', oct: 1, v: 0.35, n: '5 _ 4 3 _ 1 | 4 _ _ 6 _ 8 | 7 _ 5 4 _ 2 | 1 _ _ _ _ .', turn: 0.3 }, { tag: 'drum', v: 0.4, d: 'D . t . t k' }] } },
  mix: { 'tune/flute': { level: 0.9, pan: 0.2 } },
});
