// Everything that is open: documents with undo, saving by itself, and joining with what others change in the meantime.
import { createHistory, diff, patch, same } from '../core/changes.js';
import { validateSong, validateInstrument, normaliseSong, normaliseInstrument } from '../core/format.js';
import { editSong, editInstrument } from '../core/edit.js';
import { emitter } from './dom.js';
import { inShort } from './source.js';
import { t, nameOf } from './words.js';

const rules = {
  songs: { edit: editSong, normal: normaliseSong, check: (doc, w) => validateSong(doc, { instruments: w.instruments }) },
  instruments: { edit: editInstrument, normal: normaliseInstrument, check: (doc) => validateInstrument(doc) },
};

export async function openWorkspace(source) {
  const post = emitter(), open = new Map(), w = {
    source, on: post.on, songs: [], instruments: new Map(), revs: new Map(), online: source.server,
    instrument: (id) => w.instruments.get(id) || null,
    get saving() { return [...open.values()].some((d) => d.state !== 'saved'); },
  };

  function relist(songs, instruments) {
    w.songs = songs;
    w.instruments = new Map(instruments.map(({ doc, rev }) => { const d = open.get(`instruments/${doc.id}`); w.revs.set(doc.id, rev); return [doc.id, d ? d.doc : doc]; }));
    post.emit('library');
  }
  async function load() { const { songs, instruments } = await source.list(); relist(songs, instruments); }

  /** One open document. `doc` is never changed in place. */
  function wrap(kind, first, rev) {
    const history = createHistory(first), rule = rules[kind];
    let base = first, timer = null, busy = null, own = new Set([rev]);
    const d = {
      kind, id: first.id, state: 'saved', problem: '', get doc() { return history.now; }, get rev() { return rev; },
      get canUndo() { return history.canUndo; }, get canRedo() { return history.canRedo; }, get undoLabel() { return history.undoLabel; }, get redoLabel() { return history.redoLabel; },
      /** A list of operations (core/edit.js). Returns true, or throws with a sentence. */
      edit(edits, label = '', merge = '') { return d.become(rule.edit(history.now, [].concat(edits)).after, label, merge); },
      /** A whole new version. Refused when it is not valid. */
      become(next, label = '', merge = '') {
        const doc = rule.normal(next), v = rule.check(doc, w);
        if (!v.ok) throw new Error(`${v.errors[0].path}: ${v.errors[0].message}`);
        if (same(doc, history.now)) return false;
        history.push(doc, label, merge); changed(); return true;
      },
      undo() { if (history.undo()) changed(); }, redo() { if (history.redo()) changed(); },
      flush: () => (timer ? (clearTimeout(timer), timer = null, save()) : busy),
      /** Somebody else saved a new version. */
      async outside(event) {
        if (own.has(event.rev)) return;
        await busy;
        if (own.has(event.rev)) return;
        const theirs = await source.get(kind, d.id);
        if (own.has(theirs.rev)) return;
        const mine = history.now, waiting = !same(mine, base); let next = theirs.doc, news = 'outsideShort';
        if (waiting) {
          const { doc, lost } = patch(theirs.doc, diff(base, mine)), fine = !lost && rule.check(rule.normal(doc), w).ok;
          if (fine) next = rule.normal(doc);
          news = fine ? 'merged' : 'notMerged';
        }
        base = theirs.doc; rev = theirs.rev; own.add(rev);
        history.push(next, t('outsideShort'));
        w.instruments.has(d.id) && kind === 'instruments' && w.instruments.set(d.id, next);
        if (waiting && !same(next, base)) changed(true); else { clearTimeout(timer); timer = null; d.state = 'saved'; tell(true); }
        post.emit('news', { text: t(news === 'outsideShort' ? 'outside' : news, { x: nameOf(next) }), id: d.id, kind });
      },
    };
    function tell(outside = false) {
      if (kind === 'instruments') w.instruments.set(d.id, history.now);
      else { const n = w.songs.findIndex((s) => s.id === d.id), short = inShort(history.now, rev); if (n >= 0) w.songs[n] = short; else w.songs.push(short); }
      post.emit('doc', d, outside); post.emit('state');
    }
    function changed(outside = false) { d.state = 'waiting'; clearTimeout(timer); timer = setTimeout(() => { timer = null; save(); }, 450); tell(outside); }
    function save() { busy = (busy || Promise.resolve()).then(write, write); return busy; }
    async function write() {
      const doc = history.now;
      if (same(doc, base)) { d.state = 'saved'; post.emit('state'); return; }
      d.state = 'saving'; post.emit('state');
      try {
        const answer = await source.put(kind, doc, rev);
        rev = answer.rev; own.add(rev); base = doc; w.revs.set(d.id, rev);
        d.state = same(history.now, base) ? 'saved' : 'waiting'; d.problem = '';
        if (own.size > 200) own = new Set([...own].slice(-100));
      } catch (e) {
        if (e.status === 409) { busy = null; setTimeout(() => d.outside({ rev: 'theirs' }), 0); return; }
        d.state = 'failed'; d.problem = e.message;
        if (e.status === 404) { post.emit('state'); return; }                    // deleted by somebody else: do not bring it back
        clearTimeout(timer); timer = setTimeout(() => { timer = null; save(); }, 4000);
      }
      post.emit('state');
    }
    return d;
  }

  w.open = async (kind, id) => {
    const key = `${kind}/${id}`;
    if (open.has(key)) return open.get(key);
    const { doc, rev } = await source.get(kind, id);
    if (!open.has(key)) open.set(key, wrap(kind, doc, rev));
    return open.get(key);
  };
  w.create = async (kind, raw) => {
    const rule = rules[kind], v = rule.check(rule.normal(raw), w); let doc = rule.normal(raw), rev;
    if (!v.ok) throw new Error(`${v.errors[0].path}: ${v.errors[0].message}`);
    for (let n = 2; !rev; n++) try { ({ rev } = await source.put(kind, doc, null)); } catch (e) {      // somebody else may have taken the name a moment ago
      if (e.status !== 409 || n > 50) throw e;
      doc = { ...doc, id: `${raw.id.replace(/-\d+$/, '').slice(0, 44)}-${n}` };
    }
    const d = wrap(kind, doc, rev);
    open.set(`${kind}/${doc.id}`, d);
    if (kind === 'songs') w.songs.push(inShort(doc, rev)); else { w.instruments.set(doc.id, doc); w.revs.set(doc.id, rev); }
    post.emit('library');
    return d;
  };
  /** Deletes and gives back a function that undoes it. */
  w.remove = async (kind, id) => {
    await open.get(`${kind}/${id}`)?.flush();
    const entries = await source.remove(kind, id);
    open.delete(`${kind}/${id}`);
    if (kind === 'songs') w.songs = w.songs.filter((s) => s.id !== id); else w.instruments.delete(id);
    post.emit('library');
    return async () => { await source.restore(kind, id, entries); await load(); };
  };
  w.ids = (kind) => (kind === 'songs' ? w.songs.map((s) => s.id) : [...w.instruments.keys()]);
  w.flushAll = () => Promise.all([...open.values()].map((d) => d.flush()));

  const later = { timer: null }, reload = () => { clearTimeout(later.timer); later.timer = setTimeout(load, 120); };
  source.on('change', async (event) => {
    if (event.kind === 'samples') { post.emit('sample', event.id); return; }
    const d = open.get(`${event.kind}/${event.id}`);
    if (event.gone) { if (!d && !w.ids(event.kind).includes(event.id)) return; open.delete(`${event.kind}/${event.id}`); if (d) post.emit('gone', d); reload(); return; }
    if (d) { try { await d.outside(event); } catch (e) { console.warn('outside change', e.message); } return; }
    if (event.kind === 'instruments' && w.revs.get(event.id) === event.rev) return;
    if (event.kind === 'instruments') { try { const { doc, rev } = await source.get('instruments', event.id), isNew = !w.instruments.has(event.id); w.instruments.set(event.id, doc); w.revs.set(event.id, rev); post.emit('instrument', event.id); if (isNew) post.emit('library'); } catch { reload(); } return; }
    reload();
  });
  source.on('again', async () => { await load(); for (const d of open.values()) d.outside({ rev: 'unknown' }).catch(() => {}); });
  source.on('line', (on) => { w.online = on; post.emit('state'); });
  await load();
  return w;
}
