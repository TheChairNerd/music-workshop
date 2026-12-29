// The two JSON formats of the workshop: songs and instruments. Normalising, validating, and the way back to the game's own piece.
import { MODES } from './theory.js';
import { SKINS, splitBars, splitChords, isNoteSign, readHits, readStep, kindOf, instrumentOf } from './notation.js';
import { layersOf, layerId } from './layers.js';
import { signsOf } from './perform.js';
import { model, modelIds } from './synth.js';
import { say } from './messages.js';

export const VERSION = 1;
export const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const SAMPLE_FILE = /^[a-z0-9][a-z0-9_-]{0,63}(\.[a-z0-9_-]{1,16})*\.(wav|flac)$/i;
export const FAMILIES = ['plucked', 'keys', 'bowed', 'wind', 'brass', 'voice', 'bell', 'synth', 'drums'];

const TAG = /^[A-Za-z0-9-]{1,24}$/, SECTION = /^[A-Za-z0-9]{1,12}$/;
const SONG_KEYS = ['format', 'version', 'id', 'title', 'titles', 'notes', 'mode', 'key', 'step', 'bar', 'vol', 'swing', 'war', 'age', 'seasons', 'own', 'once', 'form', 'sections', 'mix', 'instruments'];
const GAME_KEYS = ['mode', 'key', 'step', 'bar', 'vol', 'swing', 'war', 'age', 'seasons', 'own', 'once', 'form'];
const PART_KEYS = ['tag', 'i', 'oct', 'v', 'n', 'a', 'p', 'd', 'turn', 'root'];
const MIX_KEYS = ['level', 'pan', 'wet', 'mute'];
const INSTRUMENT_KEYS = ['format', 'version', 'id', 'name', 'names', 'family', 'notes', 'play', 'recipe', 'roots', 'zones', 'drums'];
const PLAY_KEYS = ['held', 'ring', 'release', 'reach', 'pan', 'wet', 'level'];
const ZONE_KEYS = ['note', 'file', 'at', 'length', 'gain', 'loop', 'name'];
const DRUM_KEYS = ['sign', 'n', 'name', 'names', 'file', 'at', 'length', 'gain', 'recipe'];

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** The same fields, in a fixed order; unknown ones follow behind. */
function ordered(source, keys) {
  const out = {};
  for (const k of keys) if (source[k] !== undefined) out[k] = source[k];
  for (const k of Object.keys(source)) if (!(k in out) && source[k] !== undefined) out[k] = source[k];
  return out;
}
const tidyBars = (text) => splitBars(text).map((b) => b.join(' ')).join(' | ');
const tidyWords = (text) => String(text).trim().split(/\s+/).join(' ');
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/** A readable id out of any title: "Lanterns at dusk" → "lanterns-at-dusk". */
export function toId(text, taken = []) {
  const base = String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'untitled';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

// ── Songs ───────────────────────────────────────────────────────────────

/** Brings a song into its normal form. Never throws on odd input; what is wrong stays for the validator to name. */
export function normaliseSong(raw) {
  if (!isObject(raw)) return raw;
  const song = ordered({ ...clone(raw), format: raw.format ?? 'aetas-song', version: raw.version ?? VERSION }, SONG_KEYS);
  if (song.title === undefined && typeof song.id === 'string') song.title = song.id;
  if (Array.isArray(song.form)) song.form = song.form.map((s) => (typeof s === 'string' ? s.replace(/\s+/g, '') : s));
  if (isObject(song.sections)) for (const [name, section] of Object.entries(song.sections)) {
    if (!isObject(section)) continue;
    const next = ordered(section, ['chords', 'parts']);
    if (typeof next.chords === 'string') next.chords = tidyWords(next.chords);
    if (Array.isArray(next.parts)) next.parts = next.parts.map((part) => {
      if (!isObject(part)) return part;
      const p = ordered(part, PART_KEYS);
      for (const k of ['n', 'd']) if (typeof p[k] === 'string') p[k] = tidyBars(p[k]);
      for (const k of ['a', 'p']) if (typeof p[k] === 'string') p[k] = tidyWords(p[k]);
      return p;
    });
    song.sections[name] = next;
  }
  if (isObject(song.mix)) {
    for (const [id, m] of Object.entries(song.mix)) {
      if (!isObject(m)) continue;
      if (Object.keys(m).length) song.mix[id] = ordered(m, MIX_KEYS); else delete song.mix[id];
    }
    if (!Object.keys(song.mix).length) delete song.mix;
  }
  if (isObject(song.instruments) && !Object.keys(song.instruments).length) delete song.instruments;
  return song;
}

/** Collects findings; `at` is the path of the thing that is wrong. */
function reporter(lang) {
  const errors = [], warnings = [];
  const make = (list) => (path, code, args = {}) => { list.push({ path, code, args, message: say(code, args, lang) }); return false; };
  return { errors, warnings, error: make(errors), warn: make(warnings) };
}
/** Small checks that name what they expect. Each returns true when the value is good. */
function checks(r) {
  const c = {
    text: (v, path) => (typeof v === 'string' ? true : r.error(path, v === undefined ? 'missing' : 'text')),
    number: (v, path, min, max) => (v === undefined ? r.error(path, 'missing') : typeof v !== 'number' || !Number.isFinite(v) ? r.error(path, 'number') : v < min || v > max ? r.error(path, 'range', { have: v, min, max }) : true),
    whole: (v, path, min, max) => (typeof v === 'number' && !Number.isInteger(v) ? r.error(path, 'whole') : c.number(v, path, min, max)),
    yesno: (v, path) => (typeof v === 'boolean' ? true : r.error(path, 'yesno')),
    choice: (v, path, list) => (v === undefined ? r.error(path, 'missing') : list.includes(v) ? true : r.error(path, 'choice', { have: v, list })),
    maybe: (check, v, path, ...rest) => (v === undefined ? true : c[check](v, path, ...rest)),
    keys: (o, path, known) => { for (const k of Object.keys(o)) if (!known.includes(k)) r.warn(path ? `${path}.${k}` : k, 'unknownKey'); },
  };
  return c;
}

/** Names that look like `name`, for "did you mean". */
export function similar(name, list) {
  const distance = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  const n = String(name).toLowerCase();
  return list.map((x) => [x, x.startsWith(n) || n.startsWith(x) ? 1 : distance(n, x)]).filter(([, d]) => d <= Math.max(1, Math.floor(n.length / 3)))
    .sort((a, b) => a[1] - b[1]).slice(0, 3).map(([x]) => x);
}

/**
 * Checks a song. options: lang, instruments (Map or object id → instrument, to check names and drum signs), strict (unknown instruments are errors).
 * Returns { ok, errors, warnings }, each finding { path, code, args, message }.
 */
export function validateSong(song, options = {}) {
  const { lang = 'en', strict = false } = options, library = toMap(options.instruments), r = reporter(lang), c = checks(r);
  const done = () => ({ ok: !r.errors.length, errors: r.errors, warnings: r.warnings });
  if (!isObject(song)) { r.error('', 'object'); return done(); }

  c.keys(song, '', SONG_KEYS);
  if (song.format !== 'aetas-song') r.error('format', 'format', { want: 'aetas-song' });
  if (c.whole(song.version, 'version', 1, 1e6) && song.version > VERSION) r.error('version', 'version', { have: song.version, want: VERSION });
  if (c.text(song.id, 'id') && !ID.test(song.id)) r.error('id', 'id');
  if (c.text(song.title, 'title') && !song.title.trim()) r.error('title', 'empty');
  if (song.titles !== undefined && !isObject(song.titles)) r.error('titles', 'object');
  c.maybe('text', song.notes, 'notes');
  c.choice(song.mode, 'mode', Object.keys(MODES));
  c.whole(song.key, 'key', 24, 96);
  c.number(song.step, 'step', 0.05, 2);
  const barOk = c.whole(song.bar, 'bar', 2, 16);
  c.maybe('number', song.vol, 'vol', 0, 2);
  c.maybe('number', song.swing, 'swing', 0, 0.6);
  for (const k of ['war', 'own', 'once']) c.maybe('yesno', song[k], k);
  c.maybe('whole', song.age, 'age', 1, 8);
  if (song.seasons !== undefined) {
    if (!Array.isArray(song.seasons)) r.error('seasons', 'list');
    else song.seasons.forEach((s, n) => c.whole(s, `seasons[${n}]`, 0, 3));
  }

  const swaps = isObject(song.instruments) ? song.instruments : {};
  const missing = (name, path) => {
    const near = similar(name, [...library.keys()]);
    (strict ? r.error : r.warn)(path, 'noInstrument', { have: name, near: near.length ? say('near', { list: near }, lang) : '' });
  };
  if (song.instruments !== undefined && !isObject(song.instruments)) r.error('instruments', 'object');
  for (const [from, to] of Object.entries(swaps)) if (c.text(to, `instruments.${from}`) && library && !library.has(to)) missing(to, `instruments.${from}`);

  // sections
  const sectionsOk = isObject(song.sections);
  if (!sectionsOk) r.error('sections', song.sections === undefined ? 'missing' : 'object');
  else if (!Object.keys(song.sections).length) r.error('sections', 'noSections');
  if (sectionsOk) for (const [name, section] of Object.entries(song.sections)) {
    const at = `sections.${name}`;
    if (!SECTION.test(name)) r.error(at, 'sectionName', { have: name });
    if (!isObject(section)) { r.error(at, 'object'); continue; }
    c.keys(section, at, ['chords', 'parts']);
    let bars = 0;
    if (c.text(section.chords, `${at}.chords`)) {
      const written = section.chords.trim().split(/\s+/).filter(Boolean);
      bars = written.length;
      if (!bars) r.error(`${at}.chords`, 'empty');
      written.forEach((chord, b) => { if (!/^[1-7](\/[1-7])?$/.test(chord)) r.error(`${at}.chords`, 'chord', { bar: b + 1, have: chord }); });
    }
    if (!Array.isArray(section.parts)) { r.error(`${at}.parts`, section.parts === undefined ? 'missing' : 'list'); continue; }
    section.parts.forEach((part, n) => checkPart(part, `${at}.parts[${n}]`, { r, c, bars, bar: barOk ? song.bar : 0, swaps, library, missing, step: song.step }));
  }

  // form
  if (!Array.isArray(song.form)) r.error('form', song.form === undefined ? 'missing' : 'list');
  else if (!song.form.length) r.error('form', 'empty');
  else if (sectionsOk) {
    const called = {};
    song.form.forEach((text, n) => {
      const at = `form[${n}]`;
      if (typeof text !== 'string' || !/^[A-Za-z0-9]+(:([A-Za-z0-9-]+(\+[A-Za-z0-9-]+)*)?)?$/.test(text)) { r.error(at, 'formStep', { have: String(text) }); return; }
      const { section, tags } = readStep(text), target = song.sections[section];
      if (!target) { r.error(at, 'noSection', { have: section, list: Object.keys(song.sections) }); return; }
      const names = Array.isArray(target.parts) ? [...new Set(target.parts.map((p) => p?.tag))] : [];
      if (!tags.length) r.warn(at, 'silentStep');
      for (const tag of tags) {
        (called[section] ||= new Set()).add(tag);
        if (!names.includes(tag)) r.warn(at, 'nobody', { tag, section, list: names });
      }
    });
    if (!r.errors.length) for (const [name, section] of Object.entries(song.sections)) {
      section.parts.forEach((part, n) => { if (!called[name]?.has(part.tag)) r.warn(`sections.${name}.parts[${n}]`, 'neverPlayed', { tag: part.tag }); });
    }
  }

  // mix
  if (song.mix !== undefined && !isObject(song.mix)) r.error('mix', 'object');
  else if (song.mix && !r.errors.length) {
    const ids = layersOf(song).map((l) => l.id);
    for (const [id, m] of Object.entries(song.mix)) {
      const at = `mix.${id}`;
      if (!ids.includes(id)) r.warn(at, 'noLayer', { have: id, list: ids });
      if (!isObject(m)) { r.error(at, 'object'); continue; }
      c.keys(m, at, MIX_KEYS);
      c.maybe('number', m.level, `${at}.level`, 0, 2);
      c.maybe('number', m.pan, `${at}.pan`, -1, 1);
      c.maybe('number', m.wet, `${at}.wet`, 0, 1.5);
      c.maybe('yesno', m.mute, `${at}.mute`);
    }
  }
  return done();
}

function checkPart(part, at, { r, c, bars, bar, swaps, library, missing }) {
  if (!isObject(part)) { r.error(at, 'object'); return; }
  c.keys(part, at, PART_KEYS);
  if (c.text(part.tag, `${at}.tag`) && !TAG.test(part.tag)) r.error(`${at}.tag`, 'tag');
  c.number(part.v, `${at}.v`, 0, 1.5);
  const has = ['n', 'a', 'p', 'd'].filter((k) => k in part);
  if (has.length !== 1) { r.error(at, 'oneKind', { have: has.length ? has : '–' }); return; }
  const kind = has[0], text = part[kind], path = `${at}.${kind}`;
  if (kind !== 'd') { c.text(part.i, `${at}.i`); c.whole(part.oct, `${at}.oct`, -4, 4); }
  else c.maybe('text', part.i, `${at}.i`);
  c.maybe('number', part.turn, `${at}.turn`, 0, 1);
  c.maybe('whole', part.root, `${at}.root`, 1, 7);

  let kitSigns = SKINS, kitName = 'skin';
  if (library && typeof (part.i ?? 'skin') === 'string') {
    const named = instrumentOf(part), id = swaps[named] || named, instrument = library.get(id);
    if (!instrument) { if (named && id === named) missing(id, part.i ? `${at}.i` : at); }
    else if (kind === 'd' && !instrument.drums) r.error(`${at}.i`, 'notMelodic', { have: id });
    else if (kind !== 'd' && instrument.drums) r.error(`${at}.i`, 'notKit', { have: id });
    else if (kind === 'd') { kitSigns = signsOf(instrument); kitName = id; }
  }

  if (!c.text(text, path)) return;
  if (!text.trim()) { r.error(path, 'empty'); return; }
  if (kind === 'p') {
    for (const word of text.trim().split(/\s+/)) if (!/^\d{1,2}$/.test(word) || +word < 1 || +word > 21) r.error(path, 'padSign', { have: word });
    return;
  }
  const written = splitBars(text);
  if (kind === 'a') {
    if (written.length > 1) { r.error(path, 'patternBars'); return; }
    if (bar && written[0].length !== bar) r.error(path, 'patternSteps', { have: written[0].length, want: bar });
  } else written.forEach((signs, b) => { if (bar && signs.length !== bar) r.error(path, 'steps', { bar: b + 1, have: signs.length, want: bar }); });
  if (kind === 'n' && bars && written.length !== bars) (written.length > bars ? r.error : r.warn)(path, 'bars', { have: written.length, want: bars });

  let open = true;                                    // is there a note that a hold sign could hold?
  written.forEach((signs, b) => signs.forEach((sign, k) => {
    const place = { bar: b + 1, step: k + 1, have: sign };
    if (kind === 'd') {
      for (const hit of readHits(sign)) if (!(hit in kitSigns)) r.error(path, 'drumSign', { ...place, have: hit, kit: kitName, list: Object.keys(kitSigns).join(' ') });
      return;
    }
    if (sign === '_') { if (!open) r.warn(path, 'holdNothing', place); open = true; return; }
    if (sign === '.') { open = false; return; }
    if (!isNoteSign(sign)) r.error(path, 'sign', place);
    open = true;
  }));
}

/** The song as the plain piece object of the game: nothing added, nothing lost. */
export function toPiece(song) {
  const piece = {};
  for (const k of GAME_KEYS) if (song[k] !== undefined) piece[k] = clone(song[k]);
  piece.sections = Object.fromEntries(Object.entries(song.sections).map(([name, s]) => [name, { chords: s.chords, parts: clone(s.parts) }]));
  return piece;
}
/** A piece of the game as a song of the workshop. */
export const fromPiece = (id, piece, more = {}) => normaliseSong({ id, ...more, ...clone(piece) });

// ── Instruments ─────────────────────────────────────────────────────────

export function normaliseInstrument(raw) {
  if (!isObject(raw)) return raw;
  const doc = ordered({ ...clone(raw), format: raw.format ?? 'aetas-instrument', version: raw.version ?? VERSION }, INSTRUMENT_KEYS);
  if (doc.name === undefined && typeof doc.id === 'string') doc.name = doc.id;
  if (doc.family === undefined) doc.family = doc.drums ? 'drums' : (isObject(doc.recipe) && model(doc.recipe.model)?.family) || 'synth';
  const base = isObject(doc.recipe) ? model(doc.recipe.model)?.play : null;
  doc.play = isObject(doc.play) || doc.play === undefined ? ordered({ held: base?.held ?? false, reach: [36, 84], pan: 0, wet: 0.3, ...doc.play }, PLAY_KEYS) : doc.play;
  if (doc.drums) delete doc.play.reach;
  if (isObject(doc.recipe)) {
    doc.recipe = ordered(doc.recipe, ['model', 'seed', 'params']);
    if (doc.recipe.params === undefined) doc.recipe.params = {};
    if (doc.roots === undefined && Array.isArray(doc.play?.reach)) doc.roots = rootsFor(doc.play.reach);
  }
  if (Array.isArray(doc.zones)) doc.zones = doc.zones.map((z) => (isObject(z) ? ordered(z, ZONE_KEYS) : z)).sort((a, b) => (a?.note ?? 0) - (b?.note ?? 0));
  if (Array.isArray(doc.drums)) doc.drums = doc.drums.map((d) => (isObject(d) ? ordered(d, DRUM_KEYS) : d));
  return ordered(doc, INSTRUMENT_KEYS);
}

/** Every fifth half tone is calculated; notes between are made by playing the nearest one faster or slower. */
export function rootsFor([low, high], every = 5) {
  const roots = [];
  for (let m = low + 2; m < high; m += every) roots.push(m);
  return roots.length ? roots : [Math.round((low + high) / 2)];
}

export function validateInstrument(doc, options = {}) {
  const { lang = 'en', files = null } = options, r = reporter(lang), c = checks(r);
  const done = () => ({ ok: !r.errors.length, errors: r.errors, warnings: r.warnings });
  if (!isObject(doc)) { r.error('', 'object'); return done(); }
  c.keys(doc, '', INSTRUMENT_KEYS);
  if (doc.format !== 'aetas-instrument') r.error('format', 'format', { want: 'aetas-instrument' });
  if (c.whole(doc.version, 'version', 1, 1e6) && doc.version > VERSION) r.error('version', 'version', { have: doc.version, want: VERSION });
  if (c.text(doc.id, 'id') && !ID.test(doc.id)) r.error('id', 'id');
  if (c.text(doc.name, 'name') && !doc.name.trim()) r.error('name', 'empty');
  c.maybe('text', doc.notes, 'notes');
  c.choice(doc.family, 'family', FAMILIES);

  if (!isObject(doc.play)) r.error('play', 'object');
  else {
    c.keys(doc.play, 'play', PLAY_KEYS);
    c.yesno(doc.play.held, 'play.held');
    c.maybe('number', doc.play.ring, 'play.ring', 0, 10);
    c.maybe('number', doc.play.release, 'play.release', 0.01, 5);
    c.maybe('number', doc.play.level, 'play.level', 0, 4);
    c.number(doc.play.pan, 'play.pan', -1, 1);
    c.number(doc.play.wet, 'play.wet', 0, 1.5);
    if (!doc.drums) {
      const reach = doc.play.reach;
      if (!Array.isArray(reach) || reach.length !== 2) r.error('play.reach', 'roots');
      else if (c.whole(reach[0], 'play.reach[0]', 0, 127) && c.whole(reach[1], 'play.reach[1]', 0, 127) && reach[1] - reach[0] < 11) r.error('play.reach[1]', 'range', { have: reach[1], min: reach[0] + 11, max: 127 });
    }
  }

  const sources = ['zones', 'recipe', 'drums'].filter((k) => doc[k] !== undefined);
  if (sources.length !== 1) r.error('', 'source');
  if (doc.recipe !== undefined) checkRecipe(doc.recipe, 'recipe', r, c);
  if (doc.roots !== undefined || doc.recipe !== undefined) {
    if (!Array.isArray(doc.roots) || !doc.roots.length) r.error('roots', 'roots');
    else doc.roots.forEach((m, n) => c.whole(m, `roots[${n}]`, 0, 127));
  }
  if (doc.zones !== undefined) {
    if (!Array.isArray(doc.zones) || !doc.zones.length) r.error('zones', Array.isArray(doc.zones) ? 'empty' : 'list');
    else doc.zones.forEach((z, n) => {
      const at = `zones[${n}]`;
      if (!isObject(z)) { r.error(at, 'object'); return; }
      c.keys(z, at, ZONE_KEYS);
      c.number(z.note, `${at}.note`, 0, 127);
      checkCut(z, at, r, c, files);
      if (z.loop !== undefined && !(Array.isArray(z.loop) && z.loop.length === 2 && z.loop.every(Number.isFinite) && z.loop[0] >= 0 && z.loop[0] < z.loop[1] && z.loop[1] <= (z.length ?? Infinity) + 0.001)) r.error(`${at}.loop`, 'order');
    });
  }
  if (doc.drums !== undefined) {
    if (!Array.isArray(doc.drums) || !doc.drums.length) r.error('drums', Array.isArray(doc.drums) ? 'empty' : 'list');
    else {
      const seen = new Set();
      doc.drums.forEach((d, n) => {
        const at = `drums[${n}]`;
        if (!isObject(d)) { r.error(at, 'object'); return; }
        c.keys(d, at, DRUM_KEYS);
        if (!/^[A-Za-z]$/.test(d.sign || '')) r.error(`${at}.sign`, 'drumSignOne');
        else if (seen.has(d.sign)) r.error(`${at}.sign`, 'drumTwice', { have: d.sign });
        seen.add(d.sign);
        if (d.recipe !== undefined) checkRecipe(d.recipe, `${at}.recipe`, r, c); else checkCut(d, at, r, c, files);
      });
    }
  }
  return done();
}
function checkCut(z, at, r, c, files) {
  if (c.text(z.file, `${at}.file`)) {
    if (!SAMPLE_FILE.test(z.file)) r.error(`${at}.file`, 'file', { have: z.file });
    else if (files && !files.has(z.file)) r.error(`${at}.file`, 'noFile', { have: z.file });
  }
  c.maybe('number', z.at, `${at}.at`, 0, 36000);
  c.maybe('number', z.length, `${at}.length`, 0.005, 600);
  c.maybe('number', z.gain, `${at}.gain`, 0, 8);
}
function checkRecipe(recipe, at, r, c) {
  if (!isObject(recipe)) { r.error(at, 'object'); return; }
  c.keys(recipe, at, ['model', 'seed', 'params']);
  c.maybe('whole', recipe.seed, `${at}.seed`, 0, 4294967295);
  const m = model(recipe.model);
  if (!m) { r.error(`${at}.model`, 'model', { have: recipe.model, list: modelIds() }); return; }
  if (!isObject(recipe.params)) { r.error(`${at}.params`, 'object'); return; }
  for (const [key, value] of Object.entries(recipe.params)) {
    const param = m.params.find((p) => p.key === key), path = `${at}.params.${key}`;
    if (!param) r.error(path, 'noParam', { model: m.id, have: key });
    else if (param.choices) c.choice(value, path, param.choices.map((x) => x.id));
    else c.number(value, path, param.min, param.max);
  }
}

function toMap(source) {
  if (!source) return null;
  return source instanceof Map ? source : new Map(Object.entries(source));
}
export { layerId, kindOf };
