// Where the library lives: behind the server when there is one, otherwise in the shipped files with own work kept in this browser.
import { normaliseSong, normaliseInstrument } from '../core/format.js';
import { layersOf, lengthOf } from '../core/layers.js';
import { neededBy } from '../core/bank.js';
import { emitter } from './dom.js';

const normal = { songs: normaliseSong, instruments: normaliseInstrument };
export const inShort = (doc, rev) => { let seconds = 0, layers = 0, instruments = []; try { seconds = lengthOf(doc); layers = layersOf(doc).length; instruments = neededBy(doc); } catch { /* listed all the same */ } const { id, title, titles, notes, age, war, seasons, once, mode, key, bar, step } = doc; return { id, title, titles, notes, age, war, seasons, once, mode, key, bar, step, seconds, layers, instruments, rev }; };

export async function openSource() {
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    if (r.ok && (await r.json()).app === 'music-workshop') return serverSource();
  } catch { /* no server */ }
  return browserSource();
}

function serverSource() {
  const post = emitter();
  async function ask(path, options = {}) {
    const r = await fetch(`api/${path}`, { cache: 'no-store', ...options });
    let data = null; try { data = await r.json(); } catch { /* no body */ }
    if (!r.ok) throw Object.assign(new Error(data?.error || r.statusText), { status: r.status, code: data?.code, details: data?.details });
    return data;
  }
  const feed = new EventSource('api/events');
  let was = true;
  feed.addEventListener('change', (e) => post.emit('change', JSON.parse(e.data)));
  feed.addEventListener('open', () => { if (!was) post.emit('again'); was = true; post.emit('line', true); });
  feed.addEventListener('error', () => { was = false; post.emit('line', false); });
  return {
    server: true, on: post.on,
    list: () => ask('library'),
    get: async (kind, id) => { const { doc, rev } = await ask(`${kind}/${id}`); return { doc: normal[kind](doc), rev }; },
    put: (kind, doc, base) => ask(`${kind}/${doc.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc, base }) }),
    remove: async (kind, id) => (await ask(`${kind}/${id}`, { method: 'DELETE' })).entries,
    restore: (_kind, _id, entries) => ask('restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) }),
    sample: async (name) => { const r = await fetch(`api/samples/${encodeURIComponent(name)}`); if (!r.ok) throw new Error(name); return new Uint8Array(await r.arrayBuffer()); },
    putSample: async (name, bytes) => (await ask(`samples/${encodeURIComponent(name)}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).file,
  };
}

/** Shipped files are read only; changes, new things and deletions lie over them in IndexedDB. */
async function browserSource() {
  const post = emitter(), shipped = await fetch('library/index.json').then((r) => (r.ok ? r.json() : null)).catch(() => null) || { songs: [], instruments: [] };
  const db = await new Promise((done) => { try { const q = indexedDB.open('music-workshop', 1); q.onupgradeneeded = () => { q.result.createObjectStore('docs'); q.result.createObjectStore('samples'); }; q.onsuccess = () => done(q.result); q.onerror = () => done(null); } catch { done(null); } });
  const memory = { docs: new Map(), samples: new Map() };                      // when the browser keeps nothing (private window)
  const run = (store, mode, act) => new Promise((done, fail) => { const q = act(db.transaction(store, mode).objectStore(store)); q.onsuccess = () => done(q.result); q.onerror = () => fail(q.error); });
  const read = (store, key) => (db ? run(store, 'readonly', (s) => s.get(key)) : Promise.resolve(memory[store].get(key)));
  const write = (store, key, value) => (db ? run(store, 'readwrite', (s) => s.put(value, key)) : Promise.resolve(memory[store].set(key, value)));
  const drop = (store, key) => (db ? run(store, 'readwrite', (s) => s.delete(key)) : Promise.resolve(memory[store].delete(key)));
  const keys = (store) => (db ? run(store, 'readonly', (s) => s.getAllKeys()) : Promise.resolve([...memory[store].keys()]));
  let n = 0;
  const rev = () => `local-${Date.now()}-${++n}`;
  return {
    server: false, on: post.on,
    async list() {
      const songs = new Map(shipped.songs.map((s) => [s.id, s])), instruments = new Map(shipped.instruments.map((i) => [i.doc.id, { rev: i.rev, doc: normaliseInstrument(i.doc) }]));
      for (const key of await keys('docs')) {
        const [kind, id] = key.split('/'), value = await read('docs', key), into = kind === 'songs' ? songs : instruments;
        if (!value.doc) into.delete(id); else into.set(id, kind === 'songs' ? inShort(value.doc, value.rev) : value);
      }
      return { songs: [...songs.values()], instruments: [...instruments.values()] };
    },
    async get(kind, id) {
      const own = await read('docs', `${kind}/${id}`);
      if (own?.doc) return own;
      const r = await fetch(`library/${kind}/${id}.json`);
      if (own || !r.ok) throw Object.assign(new Error(id), { status: 404 });
      return { doc: normal[kind](await r.json()), rev: 'shipped' };
    },
    async put(kind, doc) { const mark = rev(); await write('docs', `${kind}/${doc.id}`, { doc, rev: mark }); return { rev: mark }; },
    async remove(kind, id) { const old = await this.get(kind, id); await write('docs', `${kind}/${id}`, { doc: null }); return [old]; },
    async restore(kind, id, [old]) { if (old.rev === 'shipped') await drop('docs', `${kind}/${id}`); else await write('docs', `${kind}/${id}`, old); },
    async sample(name) { const own = await read('samples', name); if (own) return own; const r = await fetch(`library/samples/${encodeURIComponent(name)}`); if (!r.ok) throw new Error(name); return new Uint8Array(await r.arrayBuffer()); },
    async putSample(name, bytes) { const taken = new Set(await keys('samples')), [, stem, end] = /^(.*)(\.\w+)$/.exec(name); let free = name; for (let k = 2; taken.has(free); k++) free = `${stem}-${k}${end}`; await write('samples', free, bytes); return free; },
  };
}
