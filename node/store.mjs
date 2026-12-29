// The library on disk: songs, instruments, samples, trash. Used by the server, by the MCP and by the tools; no other file touches library/.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ID, SAMPLE_FILE, normaliseSong, normaliseInstrument, validateSong, validateInstrument } from '../core/format.js';
import { print } from '../core/json.js';
import { layersOf, lengthOf } from '../core/layers.js';
import { neededBy } from '../core/bank.js';

export const HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export class StoreError extends Error { constructor(message, code = 'bad', details) { super(message); this.code = code; this.details = details; } }

const KINDS = { songs: { normalise: normaliseSong, word: 'song' }, instruments: { normalise: normaliseInstrument, word: 'instrument' } };
const revOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 12);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** What the lists show of a song. */
export function songSummary(doc, rev) {
  const pick = (keys) => Object.fromEntries(keys.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]]));
  let seconds = 0, layers = 0, instruments = [];
  try { seconds = Math.round(lengthOf(doc) * 10) / 10; layers = layersOf(doc).length; instruments = neededBy(doc); } catch { /* a broken file is still listed, so that it can be repaired */ }
  return { ...pick(['id', 'title', 'titles', 'notes', 'age', 'war', 'seasons', 'once', 'mode', 'key', 'bar', 'step']), seconds, layers, instruments, rev };
}

export function openStore(root = path.join(HOME, 'library')) {
  const dirs = { songs: path.join(root, 'songs'), instruments: path.join(root, 'instruments'), samples: path.join(root, 'samples'), trash: path.join(root, 'trash') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });

  const kindOf = (kind) => KINDS[kind] || (() => { throw new StoreError(`there is no kind "${kind}"`); })();
  /** The only way from a name to a path: names are checked first, and the result must lie in its folder. */
  function place(kind, name) {
    const samples = kind === 'samples', good = typeof name === 'string' && (samples ? SAMPLE_FILE : ID).test(name);
    if (!samples) kindOf(kind);
    if (!good) throw new StoreError(samples ? `"${name}" is no name for a sample (letters, digits, - and _, ending in .wav or .flac)` : `"${name}" is no id: use 1 to 48 lower-case letters, digits or hyphens`, 'name');
    const file = path.join(dirs[kind], samples ? name : `${name}.json`);
    if (path.dirname(file) !== dirs[kind]) throw new StoreError('this name leads out of the library', 'name');
    return file;
  }
  /** Written beside and then moved over, so that nobody ever reads half a file. */
  function save(file, data) {
    const beside = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.part`);
    fs.writeFileSync(beside, data);
    for (let n = 0; ; n++) {
      try { fs.renameSync(beside, file); return; } catch (e) {                                   // Windows: somebody may be reading it just now
        if (n > 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(beside, { force: true }); throw e; }
        pause(15);
      }
    }
  }
  function toTrash(kind, name, move = true) {
    const from = place(kind, name), stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let entry = `${stamp}~${kind}~${path.basename(from)}`;
    for (let n = 2; fs.existsSync(path.join(dirs.trash, entry)); n++) entry = `${stamp}-${n}~${kind}~${path.basename(from)}`;
    if (move) fs.renameSync(from, path.join(dirs.trash, entry)); else fs.copyFileSync(from, path.join(dirs.trash, entry));
    return entry;
  }

  const store = {
    root, dirs,
    ids(kind) { kindOf(kind); return fs.readdirSync(dirs[kind]).filter((f) => f.endsWith('.json') && ID.test(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort(); },
    has(kind, id) { return fs.existsSync(place(kind, id)); },
    /** { doc, rev, text }; `doc` is in normal form. */
    read(kind, id) {
      const file = place(kind, id);
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { throw new StoreError(`there is no ${KINDS[kind].word} "${id}"`, 'missing'); }
      try { return { doc: KINDS[kind].normalise(JSON.parse(text)), rev: revOf(text), text }; } catch (e) { throw new StoreError(`the file of "${id}" is no valid JSON: ${e.message}`, 'broken', { text }); }
    },
    /** Saves a document that has been checked. options: base (the rev it was made from: refused when the file has changed since or is gone; null: only if there is none yet), backup (keeps the old version in the trash). */
    write(kind, raw, { base, backup = false } = {}) {
      const doc = kindOf(kind).normalise(raw), file = place(kind, doc?.id), check = kind === 'songs' ? validateSong(doc, { instruments: store.instruments() }) : validateInstrument(doc, { files: new Set(store.samples()) });
      if (!check.ok) throw new StoreError(check.errors.map((e) => `${e.path || 'document'}: ${e.message}`).join('\n'), 'invalid', check.errors);
      const exists = fs.existsSync(file);
      if (base === null && exists) throw new StoreError(`there is already a ${KINDS[kind].word} "${doc.id}"`, 'conflict');
      if (base && !exists) throw new StoreError(`"${doc.id}" has been deleted in the meantime`, 'missing');
      if (base) { const now = revOf(fs.readFileSync(file, 'utf8')); if (now !== base) throw new StoreError(`"${doc.id}" has been changed by somebody else in the meantime`, 'conflict', { rev: now }); }
      if (backup && exists) toTrash(kind, doc.id, false);
      const text = print(doc);
      save(file, text);
      store.index();
      return { doc, rev: revOf(text), created: !exists, warnings: check.warnings };
    },
    /** Moves it to the trash, with the samples nobody else needs. Returns the names of the trash entries. */
    remove(kind, id) {
      if (!store.has(kind, id)) throw new StoreError(`there is no ${KINDS[kind].word} "${id}"`, 'missing');
      const files = kind === 'instruments' ? filesOf(store.read(kind, id).doc) : [], entries = [toTrash(kind, id)];
      if (files.length) { const used = new Set(store.ids('instruments').flatMap((x) => filesOf(store.read('instruments', x).doc))); for (const f of files) if (!used.has(f) && fs.existsSync(place('samples', f))) entries.push(toTrash('samples', f)); }
      store.index();
      return entries;
    },
    trash() { return fs.readdirSync(dirs.trash).filter((f) => f.split('~').length === 3).sort().reverse(); },
    /** Brings entries of the trash back, if their place is free. */
    restore(entries) {
      const back = [];
      for (const entry of entries) {
        const [, kind, name] = String(entry).split('~');
        if (path.basename(String(entry)) !== entry || !store.trash().includes(entry)) throw new StoreError(`"${entry}" is not in the trash`, 'missing');
        const file = place(kind, kind === 'samples' ? name : name.replace(/\.json$/, ''));
        if (fs.existsSync(file)) throw new StoreError(`"${name}" exists again; rename it first`, 'conflict');
        fs.renameSync(path.join(dirs.trash, entry), file); back.push(name);
      }
      store.index();
      return back;
    },
    samples() { return fs.readdirSync(dirs.samples).filter((f) => SAMPLE_FILE.test(f)).sort(); },
    readSample(name) { try { return fs.readFileSync(place('samples', name)); } catch (e) { if (e instanceof StoreError) throw e; throw new StoreError(`there is no sample "${name}"`, 'missing'); } },
    /** Saves a sample; an existing one is never overwritten, the new one gets another name. Returns the name. */
    writeSample(name, bytes) {
      place('samples', name);
      const [, stem, ending] = /^(.*)(\.\w+)$/.exec(name);
      let free = name;
      for (let n = 2; fs.existsSync(place('samples', free)); n++) free = `${stem}-${n}${ending}`;
      save(place('samples', free), bytes);
      return free;
    },
    /** id → instrument, all of them. */
    instruments() { return new Map(store.ids('instruments').flatMap((id) => { try { return [[id, store.read('instruments', id).doc]]; } catch { return []; } })); },
    /** Songs in short, instruments in full. */
    overview() {
      const songs = store.ids('songs').map((id) => { try { const { doc, rev } = store.read('songs', id); return songSummary(doc, rev); } catch (e) { return { id, title: id, broken: e.message, seconds: 0, layers: 0 }; } });
      const instruments = store.ids('instruments').flatMap((id) => { try { const { doc, rev } = store.read('instruments', id); return [{ rev, doc }]; } catch { return []; } });
      return { songs, instruments };
    },
    /** library/index.json is what the page reads when it is hosted without the server. */
    index() { const file = path.join(root, 'index.json'), text = `${JSON.stringify({ made: 'music-workshop', ...store.overview() })}\n`; if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) save(file, text); },
  };
  return store;
}
export const filesOf = (doc) => [...new Set([...(doc.zones || []), ...(doc.drums || [])].map((z) => z.file).filter(Boolean))];

/** Tells when a file of the library changes: { kind, id, gone }. Listens to the system, and looks for itself every second in case the drive does not tell. */
export function watchLibrary(store, tell) {
  const known = new Map(), scan = (quiet) => {
    const seen = new Set();
    for (const kind of ['songs', 'instruments', 'samples']) for (const f of fs.readdirSync(store.dirs[kind])) {
      if (f.startsWith('.')) continue;
      let s; try { s = fs.statSync(path.join(store.dirs[kind], f)); } catch { continue; }
      const key = `${kind}/${f}`, mark = `${s.mtimeMs}:${s.size}`;
      seen.add(key);
      if (known.get(key) !== mark) { known.set(key, mark); if (!quiet) tell({ kind, id: f.replace(/\.json$/, ''), gone: false }); }
    }
    for (const key of [...known.keys()]) if (!seen.has(key)) { known.delete(key); const [kind, f] = key.split('/'); if (!quiet) tell({ kind, id: f.replace(/\.json$/, ''), gone: true }); }
  };
  scan(true);
  let soon = null;
  const watchers = [], look = () => { clearTimeout(soon); soon = setTimeout(() => { try { scan(false); } catch { /* next round */ } }, 40); };
  for (const kind of ['songs', 'instruments', 'samples']) try { const w = fs.watch(store.dirs[kind], look); w.on('error', () => {}); watchers.push(w); } catch { /* the look every second is enough */ }
  const timer = setInterval(look, 1000);
  return () => { clearInterval(timer); clearTimeout(soon); for (const w of watchers) w.close(); };
}
