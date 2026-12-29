// The page: starts everything, knows what is open, and passes the word between the parts.
import { openSource } from './source.js';
import { openWorkspace } from './workspace.js';
import { createEngine } from './engine.js';
import { createArrange } from './arrange.js';
import { createSection } from './section.js';
import { createInstrumentView } from './instrumentview.js';
import { createJsonView } from './jsonview.js';
import { createTransport } from './transport.js';
import { createLibrary } from './library.js';
import { newInstrument } from './newinstrument.js';
import { newSong, songSettings, exportSound, saveJson, openJson } from './dialogs.js';
import { h, icon, iconButton, refill, clock } from './dom.js';
import { menu, toast, dialog, segments, closePopover } from './widgets.js';
import { stepsOf } from '../core/layers.js';
import { splitChords } from '../core/notation.js';
import { degree, noteName, usesFlats } from '../core/theory.js';
import { toId, normaliseInstrument } from '../core/format.js';
import { prepare } from '../core/bank.js';
import { language, setLanguage, nameOf, t } from './words.js';

const root = document.getElementById('app'), store = { get(k, d) { try { return JSON.parse(localStorage.getItem(`workshop.${k}`)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem(`workshop.${k}`, JSON.stringify(v)); } catch { /* private window */ } } };
const source = await openSource(), workspace = await openWorkspace(source), engine = createEngine(workspace);
engine.volume = store.get('volume', 0.9);

const app = {
  source, workspace, engine, kind: 'songs', song: null, instrument: null, face: { songs: 'view', instruments: 'view' }, view: {}, shipped: new Set(),
  remember: store.set, say: (text, more) => toast(text, more),
  open: (kind) => (kind === app.kind ? (kind === 'songs' ? app.song : app.instrument)?.id : null),
  usersOf: (id) => workspace.songs.filter((s) => s.instruments?.includes(id)).map((s) => s.id),
  newSong: async () => { const id = await newSong(app); if (id) app.go('songs', id); },
  newInstrument: async () => { const id = await newInstrument(app); if (id) app.go('instruments', id); },
  openFile: () => openJson(app),
  rename(title) { const doc = app.song.doc, { titles, ...rest } = doc; try { app.song.become({ ...rest, title }, t('rename')); } catch (e) { toast(e.message, { bad: true }); } },
  selected: () => drawSteps(),
  loopSelected() { if (engine.loop) { engine.setLoopSteps(null); return; } const a = app.view.arrange, at = a.selected ?? a.steps.findIndex((s) => engine.position() < s.at + s.seconds - 0.001); if (at >= 0) { a.select(at); engine.setLoopSteps([at]); } },
  editSection(name, what) { showEditor(true); app.view.section.open(name, what); },
  closeSection: () => showEditor(false),
  audition(id, note) { engine.touch(id, note, 0.65, 'audition').then(() => { clearTimeout(app.quiet); app.quiet = setTimeout(() => engine.release('audition'), 420); }); },
  auditionChord(name, r) { const s = app.song.doc, pad = s.sections[name].parts.find((p) => p.a || p.p) || s.sections[name].parts.find((p) => p.i), root_ = r > 4 ? r - 7 : r; [0, 2, 4].forEach((k) => { engine.touch(pad?.i || 'harp', s.key + degree(s.mode, root_ + k), 0.45, `chord${k}`).then(() => setTimeout(() => engine.release(`chord${k}`), 600)); }); },
  /** Plays something that is not in the library (yet). */
  async tryOut(raw, note) { const doc = normaliseInstrument(raw), near = { ...doc, roots: [note] }; engine.touch(await prepare(near, () => { throw new Error(); }), note, 0.7, 'try'); setTimeout(() => engine.release('try'), 900); },
  go,
};

// ── The frame ───────────────────────────────────────────────────────────
const frame = {};
function build() {
  for (const v of ['arrange', 'section', 'instrument', 'json', 'transport', 'library']) { app.view[v]?.end?.(); }
  frame.tabs = segments(t('library'), [['songs', t('songs')], ['instruments', t('instruments')]], app.kind, (k) => { const d = k === 'songs' ? app.song : app.instrument; go(k, d?.id || firstOf(k)); });
  frame.undo = iconButton('undo', t('undo'), () => now()?.undo()); frame.redo = iconButton('redo', t('redo'), () => now()?.redo());
  frame.state = h('span.state', { role: 'status' }); frame.line = h('span.line');
  frame.drawer = iconButton('menu', t('library'), () => root.classList.toggle('drawer'));
  const lang = segments(t('language'), [['en', 'EN'], ['es', 'ES']], language(), (l) => { setLanguage(l); build(); show(); }); lang.el.classList.add('language');
  const top_ = h('header.top', {}, frame.drawer, h('span.mark', { 'aria-hidden': 'true' }), h('h1', {}, t('app')), frame.tabs.el, h('span.grow'), frame.state, h('div.group', {}, frame.undo, frame.redo), lang.el, frame.line);
  frame.bar = h('header.song-bar'); frame.steps = h('div.step-bar', { role: 'toolbar', 'aria-label': t('step') }); frame.work = h('div.work');
  app.view = { arrange: createArrange(app), section: createSection(app), instrument: createInstrumentView(app), json: createJsonView(app), transport: createTransport(app), library: createLibrary(app) };
  frame.stage = h('main.stage', {}, frame.bar, frame.steps, frame.work, app.view.transport.el);
  refill(root, top_, app.view.library.el, h('div.drawer-veil', { onclick: () => root.classList.remove('drawer') }), frame.stage);
  document.title = t('app');
}
const now = () => (app.kind === 'songs' ? app.song : app.instrument);
const firstOf = (kind) => (kind === 'songs' ? (workspace.ids(kind).includes('title') ? 'title' : workspace.ids(kind)[0]) : workspace.ids(kind).includes('harp') ? 'harp' : workspace.ids(kind)[0]);

// ── Going somewhere ─────────────────────────────────────────────────────
async function go(kind, id) {
  closePopover();
  if (app.view.json.changed && app.face[app.kind] === 'json') { const sure = await dialog(t('discard'), (done) => [h('main', {}, h('p', {}, t('jsonOpen'))), h('footer', {}, h('button.plain', { type: 'button', onclick: () => done(false) }, t('cancel')), h('button.primary', { type: 'button', onclick: () => done(true) }, t('discard')))]); if (!sure) { frame.tabs.set(app.kind); return; } }
  if (!id) { app.kind = kind; show(); return; }
  let d; try { d = await workspace.open(kind, id); } catch (e) { toast(e.message, { bad: true }); return; }
  const other = kind !== app.kind || d !== (kind === 'songs' ? app.song : app.instrument);
  app.kind = kind; if (kind === 'songs') { if (app.song !== d) showEditor(false); app.song = d; store.set('song', id); } else app.instrument = d;
  root.classList.remove('drawer');
  const hash = `#/${kind}/${id}`; if (location.hash !== hash) history[other ? 'pushState' : 'replaceState'](null, '', hash);
  show();
}
const fromAddress = () => { const m = /^#\/(songs|instruments)\/([a-z0-9-]+)$/.exec(location.hash); return m && workspace.ids(m[1]).includes(m[2]) ? [m[1], m[2]] : null; };
addEventListener('popstate', () => { const to = fromAddress(); if (to) go(...to); });

/** Draws what is open, whole. */
function show() {
  const songs = app.kind === 'songs', d = now(), json = app.face[app.kind] === 'json';
  root.dataset.kind = app.kind; root.dataset.face = app.face[app.kind]; frame.tabs.set(app.kind); root.classList.toggle('nothing', !d);
  app.view.library.draw(); drawState();
  if (!d) { refill(frame.bar); refill(frame.work); return; }
  const piece = json ? [app.view.json.el] : songs ? [app.view.arrange.el, app.view.section.el] : [app.view.instrument.el];
  if (frame.work.firstChild !== piece[0]) refill(frame.work, piece);
  if (songs) { engine.setSong(d.doc); if (!json) { app.view.arrange.update(d.doc, { fresh: true }); if (root.classList.contains('editing')) app.view.section.update(d.doc); } } else { if (engine.playing) engine.stop(); if (!json) app.view.instrument.update(d.doc); }
  if (json) app.view.json.set(d, true);
  drawBar(); drawSteps();
}
/** After a change of the open document. */
function changed(d, outside) {
  if (d !== now()) { if (d === app.song) engine.setSong(d.doc); return; }
  const json = app.face[app.kind] === 'json';
  if (app.kind === 'songs') { engine.setSong(d.doc); if (!json) { app.view.arrange.update(d.doc); if (root.classList.contains('editing')) app.view.section.update(d.doc, outside); } } else if (!json) app.view.instrument.update(d.doc);
  if (json) app.view.json.set(d);
  drawBar(); drawSteps(); drawState(); app.view.library.draw();
}
function showEditor(on) { root.classList.toggle('editing', on); if (on) app.view.section.update(app.song.doc); else app.view.arrange.mark(null); }

// ── The bars above ──────────────────────────────────────────────────────
function drawBar() {
  const d = now(), songs = app.kind === 'songs', face = segments(t('arrangement'), songs ? [['view', t('arrangement'), 'layers'], ['json', t('json'), 'braces']] : [['view', t('sound'), 'synth'], ['json', t('json'), 'braces']], app.face[app.kind], (v) => { app.face[app.kind] = v; show(); }), more = iconButton('more', t('more'), () => moreMenu(more));
  if (frame.bar.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  if (songs) {
    const s = d.doc, title = h('input.title-input', { type: 'text', value: nameOf(s), maxLength: 80, spellcheck: false, 'aria-label': t('title'), onchange: () => { if (title.value.trim()) app.rename(title.value.trim()); else title.value = nameOf(s); }, onkeydown: (e) => { if (e.key === 'Enter') title.blur(); } });
    const facts = h('button.facts', { type: 'button', title: t('settings'), onclick: () => songSettings(app) }, h('span', {}, `${noteName(s.key, usesFlats(s.mode, s.key)).replace(/-?\d+$/, '')} ${t(`mode.${s.mode}`)}`), h('span', {}, `${Math.round(60 / (s.step * 2))} BPM`), h('span', {}, t('steps', { n: s.bar })), s.war ? h('span', {}, t('war')) : null, s.once ? h('span', {}, t('once')) : null, ...(s.seasons || []).map((n) => h('span', {}, t(`season.${n}`))), icon('pencil', 16));
    refill(frame.bar, h('div.title-block', {}, title, facts), h('span.grow'), face.el, more);
  } else {
    const use = h('button.plain.use', { type: 'button', disabled: !app.song, onclick: () => app.view.instrument.useMenu(use) }, icon('layers', 20), h('span', {}, t('useInSong'))), users = app.usersOf(d.id).length;
    refill(frame.bar, app.view.instrument.header.call(null, d.doc), h('span.grow'), h('span.dim.used', {}, users ? t('usedIn', { x: t(users === 1 ? 'song1' : 'songsN', { n: users }) }) : t('notUsed')), use, face.el, more);
  }
}
function moreMenu(anchor) {
  const d = now(), songs = app.kind === 'songs', kind = app.kind;
  menu(anchor, [songs ? { icon: 'pencil', text: t('settings'), run: () => songSettings(app) } : null, { icon: 'copy', text: t('duplicate'), run: () => duplicate(d) }, songs ? { icon: 'speaker', text: t('exportWav'), run: () => exportSound(app) } : null, { icon: 'save', text: t('exportJson'), run: () => saveJson(d.doc) }, { icon: 'open', text: t('openFile'), run: () => app.openFile() }, null, { icon: 'trash', text: t('remove'), danger: true, run: () => removeIt(kind, d) }].filter((x, n) => x || n === 5), t('more'));
}
async function duplicate(d) {
  const { id, titles, names, ...rest } = structuredClone(d.doc), name = t('copyOf', { x: nameOf(d.doc) }), free = toId(id, workspace.ids(d.kind));
  try { const copy = await workspace.create(d.kind, { id: free, ...rest, [d.kind === 'songs' ? 'title' : 'name']: name }); go(d.kind, copy.id); } catch (e) { toast(e.message, { bad: true }); }
}
async function removeIt(kind, d) {
  const users = kind === 'instruments' ? workspace.songs.filter((s) => s.instruments?.includes(d.id)).map(nameOf) : [];
  if (users.length) { const sure = await dialog(t('sureDelete', { x: nameOf(d.doc) }), (done) => [h('main', {}, h('p', {}, t('usedBySongs', { x: users.slice(0, 6).join(', ') + (users.length > 6 ? ' …' : '') }))), h('footer', {}, h('button.plain', { type: 'button', autofocus: true, onclick: () => done(false) }, t('cancel')), h('button.primary.danger', { type: 'button', onclick: () => done(true) }, t('confirm')))]); if (!sure) return; }
  try { const back = await workspace.remove(kind, d.id); left(kind, d); toast(t('deleted', { x: nameOf(d.doc) }), { action: { text: t('undo'), run: async () => { await back(); go(kind, d.id); } } }); } catch (e) { toast(e.message, { bad: true }); }
}
/** What was open is gone. */
function left(kind, d) { if (kind === 'songs' && app.song === d) { engine.stop(); app.song = null; } if (kind === 'instruments' && app.instrument === d) app.instrument = null; if (kind === app.kind) go(kind, firstOf(kind)); }

function drawSteps() {
  const { arrange } = app.view, s = app.kind === 'songs' && app.song?.doc; if (!s || app.face.songs === 'json') { refill(frame.steps); return; }
  const n = arrange.selected, steps = stepsOf(s), one = steps[n], act = (edits, label, next) => { try { app.song.edit(edits, label); if (next !== undefined) arrange.select(next); } catch (e) { toast(e.message, { bad: true }); } }, b = (pic, label, run, off = !one) => { const x = iconButton(pic, label, run); x.disabled = off; return x; };
  const pen = h('button.plain.edit-notes', { type: 'button', disabled: !one, onclick: () => app.editSection(one.section, {}) }, icon('pencil', 20), h('span', {}, t('editNotes')));
  const add = h('button.plain', { type: 'button', onclick: () => { const at = one ? n + 1 : s.form.length, free = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !s.sections[c]) || 'S2'; menu(add, [...Object.keys(s.sections).map((x) => ({ icon: 'plus', text: t('repeatSection', { x }), run: () => act({ op: 'add_form_step', section: x, at }, t('addStep'), at) })), null, ...(one ? [{ icon: 'copy', text: `${t('newSection')}: ${t('copyOfSection', { x: one.section })}`, run: () => { act([{ op: 'add_section', name: free, copy_of: one.section }, { op: 'add_form_step', section: free, at, tags: one.tags }], t('newSection'), at); app.editSection(free, {}); } }] : []), { icon: 'plus', text: `${t('newSection')}: ${t('emptySection')}`, run: () => { act([{ op: 'add_section', name: free, chords: one ? s.sections[one.section].chords : '1 1 1 1' }, { op: 'add_form_step', section: free, at }], t('newSection'), at); app.editSection(free, {}); } }], t('addStep')); } }, icon('plus', 20), h('span', {}, t('addStep')));
  const layer = h('button.plain', { type: 'button', onclick: () => { const step = one || steps[0]; if (!one) arrange.select(0); app.editSection(step.section, { create: { kinds: ['n'], i: 'flute' } }); } }, icon('layers', 20), h('span', {}, t('addLayer')));
  refill(frame.steps, h('span.info', {}, one ? h('b', {}, t('stepOf', { n: n + 1, m: steps.length })) : t('noneSelected'), one ? h('span', {}, t('sectionX', { x: one.section })) : null, one ? h('span.num.wide-only', {}, `${splitChords(s.sections[one.section].chords).length} × ${s.bar} · ${clock(one.at)}`) : null), pen,
    h('div.group', {}, b('copy', t('repeatStep'), () => act({ op: 'duplicate_form_step', step: n }, t('repeatStep'), n + 1)), b('left', t('earlier'), () => act({ op: 'move_form_step', step: n, to: n - 1 }, t('earlier'), n - 1), !one || n === 0), b('right', t('later'), () => act({ op: 'move_form_step', step: n, to: n + 1 }, t('later'), n + 1), !one || n === steps.length - 1), b('trash', t('removeStep'), () => act({ op: 'remove_form_step', step: n }, t('removeStep'), Math.max(0, n - 1)), !one || steps.length < 2)), h('span.grow'), add, layer);
}
function drawState() {
  if (!frame.undo) return;                                                       // the line to the server may open before the page is built
  const d = now(), states = { saved: source.server ? 'saved' : 'savedHere', waiting: 'saving', saving: 'saving', failed: 'saveFailed' }, s = d?.state || 'saved';
  frame.undo.disabled = !d?.canUndo; frame.redo.disabled = !d?.canRedo; frame.undo.title = d?.canUndo && d.undoLabel ? `${t('undo')}: ${d.undoLabel}` : t('undo'); frame.redo.title = d?.canRedo && d.redoLabel ? `${t('redo')}: ${d.redoLabel}` : t('redo');
  refill(frame.state, icon(s === 'failed' ? 'warn' : s === 'saved' ? 'check' : 'save', 16), h('span', {}, t(states[s]))); frame.state.dataset.state = s; frame.state.title = d?.problem || '';
  const line = !source.server ? 'alone' : workspace.online ? 'live' : 'lost'; frame.line.dataset.line = line; frame.line.title = t(line); frame.line.setAttribute('aria-label', t(line)); refill(frame.line, icon(source.server ? 'link' : 'file', 18));
}

// ── Events ──────────────────────────────────────────────────────────────
workspace.on('doc', changed); workspace.on('state', drawState);
workspace.on('news', ({ text }) => toast(text));
workspace.on('gone', (d) => { left(d.kind, d); toast(t('gone', { x: nameOf(d.doc) })); });
workspace.on('library', () => { if (app.kind === 'instruments' && app.instrument) drawBar(); });
addEventListener('beforeunload', (e) => { if (workspace.saving) { workspace.flushAll(); e.preventDefault(); } });
addEventListener('visibilitychange', () => { if (document.hidden) workspace.flushAll(); });
// The space bar always plays and stops, as in every music program; Enter presses buttons.
let spaced = false;
addEventListener('keyup', (e) => { if (e.key === ' ' && spaced) { spaced = false; e.preventDefault(); } }, true);
addEventListener('keydown', (e) => {
  const a = document.activeElement, typing = a && (/^(TEXTAREA|SELECT)$/.test(a.tagName) || (a.tagName === 'INPUT' && a.type !== 'range')), code = e.key.toLowerCase(), command = e.ctrlKey || e.metaKey;
  if (document.querySelector('dialog[open]')) return;
  if (command && !typing && (code === 'z' || code === 'y')) { e.preventDefault(); if (code === 'y' || e.shiftKey) now()?.redo(); else now()?.undo(); } else if (command && code === 's') { e.preventDefault(); now()?.flush(); } else if (e.key === ' ' && !typing && app.kind === 'songs' && !document.querySelector('.veil')) { e.preventDefault(); spaced = true; if (!e.repeat) engine.toggle(); } else if (e.key === 'Escape' && !typing && root.classList.contains('editing') && !document.querySelector('.veil')) showEditor(false);
});
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', async (e) => {
  if (e.defaultPrevented) return; e.preventDefault(); const files = [...(e.dataTransfer?.files || [])], json = files.filter((f) => /\.json$/i.test(f.name)), sound = files.find((f) => /^audio\//.test(f.type) || /\.(wav|flac|mp3|ogg|m4a|aiff?)$/i.test(f.name));
  if (json.length) openJson(app, json); else if (sound) { const { sampleNew } = await import('./newinstrument.js'), id = await sampleNew(app, sound); if (id) go('instruments', id); }
});
function frameLoop() {
  requestAnimationFrame(frameLoop);
  if (app.kind === 'songs') { app.view.transport.tick(); if (app.face.songs === 'view') { app.view.arrange.tick(); if (root.classList.contains('editing')) app.view.section.tick(); } } else if (app.face.instruments === 'view') app.view.instrument.tick();
}

try { app.shipped = new Set((await (await fetch('library/shipped.json')).json()).songs); } catch { app.shipped = new Set(workspace.ids('songs')); }
build();
const first = fromAddress() || ['songs', firstOf('songs')], last = store.get('song', '');
if (first[0] === 'instruments') app.song = await workspace.open('songs', workspace.ids('songs').includes(last) ? last : firstOf('songs')).catch(() => null);      // the song an instrument can be used in
await go(...first);
root.removeAttribute('aria-busy');
requestAnimationFrame(frameLoop);
window.workshop = app;                                                            // for looking inside from the console
