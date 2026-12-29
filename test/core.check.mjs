// The core against the game, and against itself.   node --test test/core.check.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { HOME, openStore } from '../node/store.mjs';
import { createBank, hasFfmpeg } from '../node/audio.mjs';
import { write } from '../core/write.js';
import { normaliseSong, validateSong, validateInstrument, toPiece, normaliseInstrument, toId } from '../core/format.js';
import { print, readJson, placeOf } from '../core/json.js';
import { editSong, editInstrument, SONG_OPS, EditError } from '../core/edit.js';
import { readStep, readEvents, writeEvents, splitBars, kindOf } from '../core/notation.js';
import { layersOf, lengthOf } from '../core/layers.js';
import { perform } from '../core/perform.js';
import { renderSong } from '../core/render.js';
import { MODELS, renderRecipe, fromPreset } from '../core/synth.js';
import { detectPitch, makePieces, splitNotes } from '../core/sampling.js';
import { readWav, writeWav } from '../core/wav.js';
import { readFlac } from '../core/flac.js';
import { peakOf, rmsOf } from '../core/dsp.js';
import { diff, patch, createHistory } from '../core/changes.js';
import { toGameModule } from '../core/export-game.js';

const store = openStore(), scores = path.join(HOME, '../src/audio'), here = fs.existsSync(path.join(scores, 'score.js')), skip = here ? false : 'the game is not beside this folder';
const load = (f) => import(pathToFileURL(path.join(scores, f)).href);
const game = here ? { ...(await load('score.js')), LATER: (await load('later.js')).LATER } : null, PIECES = game ? { ...game.PIECES, ...game.LATER } : {};
const song = (id) => store.read('songs', id).doc, songs = store.ids('songs').map(song), instruments = store.instruments();

test('write() gives exactly the notes of the game: every section, every tag set, every pair of hands', { skip }, () => {
  let compared = 0, notes = 0;
  for (const [id, piece] of Object.entries(PIECES)) {
    const mine = song(id), sets = new Map();
    for (const text of piece.form) { const { section, tags } = readStep(text); sets.set(`${section}:${tags}`, [section, tags]); }
    for (const [name, section] of Object.entries(piece.sections)) { const every = [...new Set(section.parts.map((p) => p.tag))]; sets.set(`${name}*`, [name, every]); for (const t of every) sets.set(`${name}:${t}`, [name, [t]]); }
    for (const [section, tags] of sets.values()) for (const hands of Object.values(game.HANDS)) {
      const theirs = game.write(piece, section, tags, hands), ours = write(mine, section, tags, { hands });
      assert.deepStrictEqual(ours, theirs, `${id} ${section} ${tags}`);
      const detailed = write(mine, section, tags, { hands, detail: true });
      assert.deepStrictEqual(detailed.notes.map(({ part, ...n }) => n), theirs.notes);
      const seated = write(mine, section, tags, { hands, reach: (i) => instruments.get(i)?.play.reach });
      assert.deepStrictEqual(seated, theirs, `${id} ${section} ${tags} with the reach of the library`);
      compared++; notes += theirs.notes.length;
    }
  }
  console.log(`   ${Object.keys(PIECES).length} pieces, ${compared} sections compared, ${notes} notes`);
  assert.ok(compared > 1000);
});

test('every piece of the game is in the library without loss', { skip }, () => {
  for (const [id, piece] of Object.entries(PIECES)) assert.deepStrictEqual(toPiece(song(id)), JSON.parse(JSON.stringify(piece)), id);
});

test('JSON → normal form → JSON is stable', () => {
  for (const s of songs) { const once = print(normaliseSong(s)), twice = print(normaliseSong(JSON.parse(once))); assert.equal(twice, once); assert.equal(store.read('songs', s.id).text, once, `${s.id} is stored in normal form`); assert.deepStrictEqual(readJson(once).value, JSON.parse(once)); }
  for (const [id, doc] of instruments) { const once = print(doc); assert.equal(print(normaliseInstrument(JSON.parse(once))), once); assert.equal(store.read('instruments', id).text, once); }
});

test('the library is valid', () => {
  const files = new Set(store.samples());
  for (const s of songs) { const v = validateSong(s, { instruments, strict: true }); assert.deepEqual(v.errors, [], s.id); }
  for (const doc of instruments.values()) assert.deepEqual(validateInstrument(doc, { files }).errors, [], doc.id);
});

test('bad songs are refused and told where', () => {
  const bad = (change, want, options = {}) => { const s = structuredClone(song('title')); change(s); const v = validateSong(normaliseSong(s), { instruments, strict: true, ...options }), all = v.errors.map((e) => `${e.path}: ${e.message}`); assert.ok(!v.ok && all.some((x) => want.test(x)), `${want} in ${JSON.stringify(all)}`); };
  bad((s) => { s.sections.A.parts[3].n = s.sections.A.parts[3].n.replace('3 _ 4 2 _ 1', '3 _ 4 2 _'); }, /^sections\.A\.parts\[3\]\.n: bar 3 has 5 steps, 6 expected$/);
  bad((s) => { s.sections.A.parts[3].n = s.sections.A.parts[3].n.replace('3 _ 4 2 _ 1', '3 _ 4 2 _'); }, /^sections\.A\.parts\[3\]\.n: el compás 3 tiene 5 pasos y se esperan 6$/, { lang: 'es' });
  bad((s) => { s.sections.A.parts[3].n = s.sections.A.parts[3].n.replace('9 _ 8', '9 q 8'); }, /parts\[3\]\.n: bar 6, step 2: "q" is no sign/);
  bad((s) => { s.sections.A.parts[1].a = '1 5 8 10'; }, /parts\[1\]\.a: has 4 steps, 6 expected/);
  bad((s) => { s.sections.A.parts[8].d = 'D . t D t K'; }, /parts\[8\]\.d: bar 1, step 6: "K" is no drum of the kit "skin"/);
  bad((s) => { s.sections.A.chords = '1 3 9 5 1 5 4 1'; }, /sections\.A\.chords: bar 3: "9" is no chord/);
  bad((s) => { s.form[1] = 'Q:harp'; }, /form\[1\]: section "Q" does not exist; there are O, A, B/);
  bad((s) => { s.mode = 'phrygian'; }, /mode: "phrygian" is not possible; choose one of dorian/);
  bad((s) => { s.sections.A.parts[1].i = 'harpp'; }, /parts\[1\]\.i: the instrument "harpp" is not in the library; did you mean harp\?/);
  bad((s) => { s.sections.A.parts[1].p = '1 5'; }, /parts\[1\]: needs exactly one of n/);
  bad((s) => { s.key = 'D'; }, /^key: must be a number/);
  bad((s) => { delete s.sections; }, /^sections: is missing/);
  bad((s) => { s.id = '../../etc/passwd'; }, /^id: /);
  for (const odd of [null, [], 'x', 7, {}, { sections: [] }, { sections: { A: null }, form: [null] }, { sections: { A: { parts: [null, 3] } }, form: 'A' }]) assert.equal(validateSong(normaliseSong(odd)).ok, false);
});

test('JSON mistakes are told with line and column', () => {
  const at = (text) => readJson(text).error;
  assert.deepEqual([at('{\n  "a": 1,\n}').line, at('{\n  "a": 1,\n}').column], [3, 1]);
  assert.match(at('{ "a" 1 }').text, /colon/); assert.match(at('{ "a": 1 "b": 2 }').text, /comma/); assert.match(at('{ "a": 1, "a": 2 }').text, /twice/); assert.match(at('{ "a": tru }').text, /not expected/); assert.match(at('').text, /ends/);
  const text = print(song('title')), { places } = readJson(text), place = placeOf(places, 'sections.A.parts[3].n');
  assert.match(text.split('\n')[place.line - 1], /"tag": "ney"/);
  assert.equal(placeOf(places, 'sections.A.parts[3].nothing').line, place.line);
  assert.equal({}.polluted, undefined); readJson('{"__proto__": {"polluted": 1}}'); assert.equal({}.polluted, undefined);
});

test('signs → events → signs keeps the music', () => {
  for (const s of songs) for (const section of Object.values(s.sections)) for (const p of section.parts) {
    const k = kindOf(p); if (k !== 'n' && k !== 'a') continue;
    const bars = splitBars(p[k]), events = readEvents(bars, s.bar), again = readEvents(splitBars(writeEvents(events, bars.length, s.bar)), s.bar);
    assert.deepEqual(again, events.map((e) => ({ ...e, degrees: [...e.degrees].sort((a, b) => a - b) })));
  }
});

test('operations: all of them work, none changes what it was given, undo is exact', () => {
  const start = song('title'), before = print(start), run = (doc, ...edits) => editSong(doc, edits).after, ok = (doc) => { const v = validateSong(doc, { instruments, strict: true }); assert.deepEqual(v.errors, []); return doc; };
  const used = new Set(), go = (doc, op, args) => { used.add(op); return ok(run(doc, { op, ...args })); };
  let s = go(start, 'set_meta', { title: 'Other', swing: 0.1 });
  assert.equal(s.title, 'Other');
  s = go(s, 'set_bar', { bar: 8 }); s = go(s, 'set_form', { form: ['O:harp', 'A:harp+ney', 'B:lute'] }); s = go(s, 'add_form_step', { section: 'A' }); s = go(s, 'duplicate_form_step', { step: 0 }); s = go(s, 'move_form_step', { step: 0, to: 2 }); s = go(s, 'remove_form_step', { step: 0 });
  s = go(s, 'add_section', { name: 'C', copy_of: 'A' }); s = go(s, 'rename_section', { name: 'C', to: 'D' }); s = go(s, 'add_form_step', { section: 'D', tags: ['harp'] }); s = go(s, 'set_chords', { section: 'D', chords: '1 4 5/7 1' }); assert.equal(splitBars(s.sections.D.parts[3].n).length, 4);
  s = go(s, 'add_part', { section: 'D', part: { tag: 'new', i: 'reed', oct: 0, v: 0.3, n: '1 _ _ _ 5 _ _ _ | 4 _ _ _ _ _ _ _ | 5 _ _ _ 7 _ _ _ | 1 _ _ _ _ _ _ _' } });
  s = go(s, 'update_part', { section: 'D', part: 'new', set: { v: 0.4, turn: 0.2 } }); s = go(s, 'put_note', { section: 'D', part: 'new', at: 2, len: 2, notes: ['3', '5,'], turn: true }); assert.match(s.sections.D.parts.at(-1).n, /^1 _ ~5,\+3 _ 5 _ _ _ \|/);
  s = go(s, 'remove_note', { section: 'D', part: 'new', at: 5 }); assert.match(s.sections.D.parts.at(-1).n, /^1 _ ~5,\+3 _ \. \. \. \. \|/);
  s = go(s, 'put_drum', { section: 'D', part: 'drum', at: 0, drum: 't' }); assert.match(s.sections.D.parts.find((p) => p.tag === 'drum').d, /^D\+t /);
  s = go(s, 'transpose', { semitones: 2 }); s = go(s, 'transpose', { degrees: 1, section: 'D', part: 'new' }); s = go(s, 'transpose', { octaves: 1, section: 'D', part: 'new' });
  s = go(s, 'duplicate_part', { section: 'D', part: 'new', i: 'fiddle' }); s = go(s, 'set_layer_mix', { layer: 'new', level: 0.5, pan: -0.4 }); s = go(s, 'set_instrument', { layer: 'new/reed', i: 'ney' }); assert.equal(s.mix['new/ney'].level, 0.5); s = go(s, 'rename_tag', { tag: 'new', to: 'tune' }); assert.equal(s.mix['tune/ney'].level, 0.5);
  s = go(s, 'set_layer_on', { step: s.form.length - 1, layer: 'tune', on: false }); s = go(s, 'remove_part', { section: 'D', part: 'tune' }); s = go(s, 'remove_section', { name: 'D' });
  assert.deepEqual([...used].sort(), Object.keys(SONG_OPS).sort(), 'every operation was tried');
  assert.equal(print(start), before);
  // a shared tag is taken apart, and nothing else changes in sound
  const won = song('won'), split = editSong(won, [{ op: 'set_layer_on', step: 0, layer: 'all/flute', on: false }]).after; ok(split);
  const notes = (x) => perform(x, { human: false }).events.map((e) => [e.t, e.i, e.m, e.skin].join());
  assert.deepEqual(notes(split), notes(won).filter((x) => !x.includes('flute')));
  const history = createHistory(start); history.push(s, 'x'); history.undo(); assert.equal(print(history.now), before); history.redo(); assert.equal(history.now, s);
  for (const [edit, want] of [[{ op: 'nothing' }, /no operation "nothing"/], [{ op: 'set_layer_on', step: 99, layer: 'harp', on: true }, /no form step 99/], [{ op: 'set_layer_on', step: 0, layer: 'xx', on: true }, /no layer "xx"/], [{ op: 'put_note', section: 'A', part: 'ney', at: 999, notes: [1] }, /behind the end/], [{ op: 'remove_part', section: 'Z', part: 0 }, /no section "Z"/]]) assert.throws(() => editSong(start, [edit]), (e) => e instanceof EditError && want.test(e.message));
  let k = ok2(editInstrument(fromPreset('string', 'lute', { id: 'x', name: 'X' }), [{ op: 'set_params', params: { ring: 2 } }, { op: 'set_model', model: 'bow', preset: 'viols' }, { op: 'set_play', wet: 0.5, reach: [40, 70] }, { op: 'set_seed', seed: 9 }, { op: 'set_name', name: 'Y' }]).after); assert.equal(k.play.held, true);
  k = ok2(editInstrument(instruments.get('skin'), [{ op: 'set_drum', sign: 'K', model: 'drum', params: { tune: 60 } }, { op: 'remove_drum', sign: 'D' }]).after); assert.equal(k.drums.find((d) => d.sign === 'K').n, 25); assert.equal(k.drums.find((d) => d.sign === 'd').n, 1);
  function ok2(doc) { assert.deepEqual(validateInstrument(doc).errors, []); return doc; }
});

test('two people editing at once: differences can be put onto the other version', () => {
  const base = song('thaw'), mine = editSong(base, [{ op: 'set_meta', title: 'Mine' }, { op: 'set_layer_mix', layer: 'lute', level: 0.5 }]).after, theirs = editSong(base, [{ op: 'transpose', semitones: 2 }]).after, both = patch(theirs, diff(base, mine));
  assert.equal(both.lost, 0); assert.equal(both.doc.key, base.key + 2); assert.equal(both.doc.title, 'Mine'); assert.equal(both.doc.mix['lute/lute'].level, 0.5); assert.deepEqual(patch(base, diff(base, mine)).doc, mine);
});

test('models: every preset sounds, in tune, always the same', () => {
  for (const m of MODELS) for (const preset of m.presets) {
    const recipe = { model: m.id, params: preset.params }, midi = ['bass', 'sub'].includes(preset.id) ? 40 : 62, x = renderRecipe(recipe, midi), name = `${m.id} ${preset.id}`;
    assert.ok(peakOf(x) > 0.5 && peakOf(x) <= 0.86, name); assert.ok(rmsOf(x) > 0.01, name); assert.deepEqual(renderRecipe(recipe, midi).slice(0, 500), x.slice(0, 500), name);
    if (m.drum || ['gong', 'tubes', 'bell', 'glass'].includes(preset.id)) continue;
    const p = detectPitch(x, 44100); assert.ok(p, `${name} has a pitch`); const off = Math.abs(p.midi - midi) % 12; assert.ok(Math.min(off, 12 - off) < 0.35, `${name}: ${p.midi.toFixed(2)} instead of ${midi}`);
  }
  for (const m of MODELS) for (const edge of ['min', 'max']) { const params = Object.fromEntries(m.params.map((p) => [p.key, p.choices ? p.choices[edge === 'min' ? 0 : p.choices.length - 1].id : p[edge]])), x = renderRecipe({ model: m.id, params: { ...params, seconds: 0.4 } }, 60); assert.ok(x.every(Number.isFinite), `${m.id} at its ${edge}`); assert.ok(peakOf(x) <= 0.9); }
});

test('sampling: the notes of the game’s own instruments are found', async () => {
  const bank = createBank(store); let good = 0, all = 0; const wrong = [];
  for (const [id, doc] of instruments) if (doc.zones && !['bell', 'glass', 'drone'].includes(id)) for (const z of (await bank.get(id)).zones) { const p = detectPitch(z.data, z.rate); all++; if (p && Math.abs(p.midi - z.note) < 0.5) good++; else wrong.push(`${id}${z.note}→${p ? p.midi.toFixed(1) : '–'}`); }
  console.log(`   ${good} of ${all} notes${wrong.length ? `; not: ${wrong.join(' ')}` : ''}`);
  assert.ok(good / all > 0.95);
});

test('sampling: several notes in one recording, silence, loops', () => {
  const R = 44100, quiet = (s) => new Float32Array(Math.round(s * R)), list = [50, 57, 62], parts = [quiet(0.5)]; for (const m of list) parts.push(renderRecipe({ model: 'pipe', params: { seconds: 1.2 } }, m + 12), quiet(0.3));
  const x = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { x.set(p, at); at += p.length; }
  assert.equal(splitNotes(x, R).length, 3);
  const { pieces } = makePieces(x, R, { split: true }); assert.deepEqual(pieces.map((p) => Math.round(p.note)), list.map((m) => m + 12)); assert.ok(pieces.every((p) => p.data.length < 1.35 * R && peakOf(p.data) > 0.84));
  const [one] = makePieces(renderRecipe({ model: 'pipe', params: { vibrato: 0, drift: 0 } }, 69), R, { loop: true }).pieces; assert.ok(one.loop && one.loop[1] - one.loop[0] > 0.25); assert.equal(Math.round(one.note), 69);
  assert.deepEqual(makePieces(quiet(1), R).pieces, []); assert.equal(detectPitch(quiet(1), R), null);
});

test('WAV and FLAC', { skip: hasFfmpeg() ? false : 'no ffmpeg' }, () => {
  const l = renderRecipe({ model: 'string' }, 60).slice(0, 30000), r = renderRecipe({ model: 'pipe' }, 72).slice(0, 30000), wav = writeWav([l, r], 44100), back = readWav(wav);
  assert.equal(back.channels.length, 2); assert.ok(back.channels[0].every((v, i) => Math.abs(v - l[i]) < 1e-4));
  for (const format of ['pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'flac']) { const out = spawnSync('ffmpeg', ['-v', 'error', '-i', '-', '-c:a', format, ...(format === 'flac' ? ['-compression_level', '12'] : []), '-f', format === 'flac' ? 'flac' : 'wav', '-'], { input: wav, maxBuffer: 1e8 }).stdout; if (format !== 'flac') { const w = readWav(out); assert.ok(w.channels[1].every((v, i) => Math.abs(v - back.channels[1][i]) < 1e-4), format); } }
  const file = path.join(store.dirs.samples, 'skin.flac'), mine = readFlac(fs.readFileSync(file)).channels[0], theirs = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-'], { maxBuffer: 1e9 }).stdout, ref = new Int16Array(theirs.buffer.slice(theirs.byteOffset, theirs.byteOffset + theirs.length));
  assert.equal(mine.length, ref.length); assert.ok(ref.every((v, i) => v === Math.round(mine[i] * 32768)), 'every sample is the same as from ffmpeg');
  assert.throws(() => readWav(new Uint8Array(100)), /not a WAV/); assert.throws(() => readWav(wav.subarray(0, 10)));
});

test('rendering: right length, not silent, not clipped, solo and mute', async () => {
  const s = song('thaw'), { bank } = await createBank(store).forSong(s), whole = renderSong(s, bank);
  assert.ok(Math.abs(whole.seconds - lengthOf(s) - 2.5) < 0.01); assert.ok(whole.peak > 0.1 && whole.peak <= 0.971); assert.ok(whole.loudness > -40 && whole.loudness < -8, String(whole.loudness)); assert.equal(whole.layers.length, layersOf(s).length);
  const solo = renderSong(s, bank, { solo: ['flute'], from: 1, to: 1 }); assert.equal(solo.layers.filter((l) => !l.silent).length, 1); assert.ok(solo.seconds < 20);
  const none = renderSong(s, bank, { mute: layersOf(s).map((l) => l.id), to: 0 }); assert.equal(none.peak, 0);
  const again = renderSong(s, bank, { solo: ['flute'], from: 1, to: 1 }); assert.deepEqual(again.left.slice(40000, 41000), solo.left.slice(40000, 41000));
});

test('export: the module, read by the game, gives the same notes', { skip }, async () => {
  const out = path.join(HOME, 'out'), file = path.join(out, 'check-export.mjs'); fs.mkdirSync(out, { recursive: true });
  for (const id of ['title', 'callsign', 'won', 'foundry']) {
    const { code, name } = toGameModule(song(id), (x) => instruments.get(x)); fs.writeFileSync(file, code.replace("'./score.js'", `'${pathToFileURL(path.join(scores, 'score.js')).href}'`));
    const piece = (await import(`${pathToFileURL(file).href}?${id}`))[name]; assert.deepStrictEqual(JSON.parse(JSON.stringify(piece)), toPiece(song(id)), id);
  }
  const two = editSong(song('title'), [{ op: 'put_drum', section: 'B', part: 'drum', at: 0, drum: 't' }]).after; assert.match(toGameModule(two).code, /drum\('drum', 0\.56, 'W \. t D t k'\),\n\s+drum\('drum', 0\.56, 't \. \. \. \. \.'\)/);
  fs.rmSync(file);
});

test('names', () => { assert.equal(toId('Faroles al anochecer, ¡ya!'), 'faroles-al-anochecer-ya'); assert.equal(toId('x', ['x', 'x-2']), 'x-3'); assert.equal(toId('***'), 'untitled'); });
