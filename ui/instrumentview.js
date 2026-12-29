// The workshop for one instrument: how it is made, how it looks as a wave, how it is played, and keys to try it on.
import { model } from '../core/synth.js';
import { layersOf } from '../core/layers.js';
import { instrumentOf } from '../core/notation.js';
import { noteName } from '../core/theory.js';
import { h, icon, iconButton, refill, clamp, perFrame } from './dom.js';
import { slider, segments, choose, stepper, menu, toast, field } from './widgets.js';
import { createCompose } from './compose.js';
import { createZones } from './zones.js';
import { createScope } from './scope.js';
import { createKeyboard } from './keyboard.js';
import { sampleNew } from './newinstrument.js';
import { colourOf } from './colour.js';
import { FAMILIES } from '../core/format.js';
import { t, nameOf } from './words.js';

const DRUM_NAMES = 'BSghHrCobREexDdtTkWwjispmnyq';

export function createInstrumentView(app) {
  const { engine, workspace } = app;
  let doc = null, drum = 0, against = '', second = false, tune = 60, heard = '', hit = false;
  const compose = createCompose({ change: recipeChanged }), zones = createZones(app, { change: (list, label, merge) => (doc.drums ? save({ ...doc, drums: doc.drums.map((d, n) => (n === drum ? list[0] : d)) }, label, merge) : save({ ...doc, zones: list }, label, merge)) });
  const scope = createScope(), play = h('fieldset.playing'), compare = h('fieldset.compare'), drums = h('div.drum-list'), made = h('div.made'), side = h('aside.sound-side', {}, scope.el, compare, play), left = h('div.sound-main', {}, drums, made), body = h('div.sound-body', {}, left, side);
  const keyboard = createKeyboard({ down: (note, v) => { tune = note; engine.touch(second && against ? against : doc.id, note, v, `key${note}`); if (doc.recipe && !second) picture(); }, up: (note) => engine.release(`key${note}`) });
  const el = h('div.instrument', {}, body, keyboard.el);
  const colour = () => colourOf(doc.id, doc.family);

  /** undefined takes a field away. */
  function save(next, label, merge) { try { app.instrument.become(JSON.parse(JSON.stringify(next)), label, merge); return true; } catch (e) { toast(e.message, { bad: true }); return false; } }
  function recipeChanged(recipe, label, merge, more) {
    if (doc.drums) { save({ ...doc, drums: doc.drums.map((d, n) => (n === drum ? { ...d, recipe } : d)) }, label, merge); if (!merge) strike(); return; }
    const next = { ...doc, recipe };
    if (more) { next.play = { ...doc.play, ring: undefined, release: undefined, held: false, ...more.model.play, ...more.preset?.play }; if (String(next.play.reach) !== String(doc.play.reach)) next.roots = undefined; }
    save(next, label, merge);
  }
  const strike = () => { const d = doc.drums?.[drum]; if (d) engine.touch(doc.id, d.n ?? drum, 0.8, 'strike'); };

  // ── Pictures ──
  const picture = perFrame(async () => {
    if (!doc) return;
    try {
      const mine = await soundFor(doc, doc.drums ? null : tune); if (!mine) return;
      const mark = `${doc.id}/${tune}/${drum}`; heard = mark; scope.mine({ ...mine, colour: colour() });
      const other = against && workspace.instrument(against), theirs = other ? await soundFor(other, other.drums ? null : tune) : null; if (heard === mark) scope.other(theirs);
    } catch { /* a sample is missing; the list of zones says so */ }
  });
  let calculating = null, again = false;
  /** The sound of one note: calculated beside the page, or the nearest recording. */
  async function soundFor(which, midi) {
    const recipe = which.drums ? which.drums[which === doc ? drum : 0].recipe : which.recipe;
    if (recipe) {
      if (which !== doc) return engine.work('note', { recipe, midi: midi ?? 60, seconds: 3 });
      if (calculating) { again = true; return null; }
      calculating = engine.work('note', { recipe, midi: midi ?? 60, seconds: 3 });
      try { return await calculating; } finally { calculating = null; if (again) { again = false; picture(); } }
    }
    const entry = await engine.fetchInstrument(which.id), list = entry?.zones || []; if (!list.length) return null;
    return midi === null ? list[which === doc ? drum : 0] : list.reduce((a, b) => (Math.abs(b.note - midi) < Math.abs(a.note - midi) ? b : a));
  }

  // ── Parts of the page ──
  function drawPlay() {
    const p = doc.play, set = (key, label) => (v) => save({ ...doc, play: { ...doc.play, [key]: v } }, label, `play ${key}`);
    const reach = (n, label) => field(label, stepper(label, p.reach[n], n ? p.reach[0] + 11 : 0, n ? 127 : p.reach[1] - 11, (v) => { const r = [...doc.play.reach]; r[n] = v; save({ ...doc, play: { ...doc.play, reach: r }, roots: undefined }, t('reach'), `reach ${n}`); }, noteName), '.inline');
    refill(play, h('legend', {}, t('playing')),
      doc.drums ? null : segments(t('playing'), [['held', t('held')], ['rings', t('rings')]], p.held ? 'held' : 'rings', (v) => save({ ...doc, play: { ...doc.play, held: v === 'held' } }, t('playing'))).el,
      slider({ label: t('ring'), min: 0, max: 10, value: p.ring ?? (p.held ? 0.1 : 0.4), unit: 's', oninput: set('ring', t('ring')) }).el,
      doc.drums ? null : h('div.pair', {}, reach(0, t('from')), reach(1, t('to'))),
      slider({ label: t('pan'), min: -1, max: 1, value: p.pan, start: 0, oninput: set('pan', t('pan')) }).el, slider({ label: t('echo'), min: 0, max: 1.5, value: p.wet, start: 0.3, oninput: set('wet', t('echo')) }).el, slider({ label: t('level'), min: 0, max: 4, value: p.level ?? 1, start: 1, oninput: set('level', t('level')) }).el);
  }
  function drawCompare() {
    const families = new Map(); for (const x of workspace.instruments.values()) if (x.id !== doc.id && !!x.drums === !!doc.drums) { if (!families.has(x.family)) families.set(x.family, []); families.get(x.family).push([x.id, nameOf(x)]); }
    if (against && (against === doc.id || !workspace.instrument(against))) against = '';
    const ab = segments(t('compare'), [['a', 'A'], ['b', 'B']], second ? 'b' : 'a', (v) => { second = v === 'b'; }); if (!against) { second = false; ab.set('a'); for (const b of ab.el.children) b.disabled = true; }
    refill(compare, h('legend', {}, t('compare')), h('div.pair', {}, choose(t('compare'), [['', t('compareNone')], ...[...families].map(([f, options]) => ({ group: t(`family.${f}`), options }))], against, (v) => { against = v; second = !!v; drawCompare(); picture(); if (v) engine.fetchInstrument(v); }), ab.el));
  }
  function drawDrums() {
    drums.hidden = !doc.drums; if (!doc.drums) return;
    refill(drums, doc.drums.map((d, n) => h('button.drum', { type: 'button', 'aria-pressed': String(n === drum), data: { note: d.n ?? n }, onpointerdown: (e) => { if (!e.button) { hit = true; engine.touch(doc.id, d.n ?? n, 0.8, `pad${n}`); } }, onclick: () => { if (!hit) engine.touch(doc.id, d.n ?? n, 0.8, `pad${n}`); hit = false; if (drum !== n) { drum = n; update(doc); } } }, h('b', {}, d.sign), h('span', {}, nameOf(d)))), h('button.drum.add', { type: 'button', onclick: (e) => addDrum(e.currentTarget) }, icon('plus', 18), h('span', {}, t('addDrum'))));
  }
  const FREE = [...DRUM_NAMES, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'], highest = () => Math.max(-1, ...doc.drums.map((d, k) => d.n ?? k)) + 1;
  /** Every stroke of a recording becomes a drum. */
  async function recorded() {
    const more = await sampleNew(app, null, doc); if (!more?.length) return;
    const used = new Set(doc.drums.map((d) => d.sign)), from = highest(), list = doc.drums.map((d, k) => ({ ...d, n: d.n ?? k }));
    more.forEach(({ note, ...cut }, k) => { const sign = FREE.find((c) => !used.has(c)); if (!sign) return; used.add(sign); list.push({ sign, n: from + k, name: `${t('sampleOf')} ${k + 1}`, ...cut }); });
    drum = doc.drums.length; save({ ...doc, drums: list }, t('addDrum'));
  }
  function addDrum(anchor) {
    const used = new Set(doc.drums.map((d) => d.sign)), n = highest(), add = (id, preset) => { const m = model(id), p = m.presets.find((x) => x.id === preset), first = p.name.en[0].toLowerCase(), sign = [first, first.toUpperCase(), ...FREE].find((c) => /[A-Za-z]/.test(c) && !used.has(c)); if (!sign) return; const list = doc.drums.map((d, k) => ({ ...d, n: d.n ?? k })); drum = list.length; if (save({ ...doc, drums: [...list, { sign, n, name: p.name.en, names: { es: p.name.es }, recipe: { model: id, seed: 1, params: { ...p.params } } }] }, t('addDrum'))) setTimeout(strike, 150); };
    menu(anchor, ['drum', 'metal', 'noise'].flatMap((id) => model(id).presets.map((p) => ({ icon: 'drums', text: p.name[document.documentElement.lang] || p.name.en, run: () => add(id, p.id) }))).concat(null, { icon: 'mic', text: t('sample'), run: recorded }), t('addDrum'));
  }
  function drumHead() {
    const d = doc.drums[drum], set = (more, label) => save({ ...doc, drums: doc.drums.map((x, n) => (n === drum ? { ...x, ...more } : x)) }, label, `drum ${drum} ${Object.keys(more)}`);
    const name = h('input', { type: 'text', value: nameOf(d), maxLength: 40, onchange: () => { const v = name.value.trim(); if (v) save({ ...doc, drums: doc.drums.map((x, n) => { if (n !== drum) return x; const { names, ...rest } = x; return { ...rest, name: v }; }) }, t('drumName')); } }), sign = h('input.sign', { type: 'text', value: d.sign, maxLength: 1, onchange: () => { if (!/^[A-Za-z]$/.test(sign.value) || !set({ sign: sign.value }, t('sign'))) sign.value = d.sign; } });
    return h('div.drum-head', {}, field(t('sign'), sign, '.inline'), field(t('drumName'), name, '.inline'), slider({ label: t('level'), min: 0, max: 4, value: d.gain ?? 1, start: 1, compact: true, oninput: (v) => set({ gain: v }, t('level')) }).el, h('button.plain', { type: 'button', onclick: strike }, icon('play', 20), h('span', {}, t('listen'))), iconButton('trash', t('removeDrum'), () => { if (doc.drums.length < 2) return; const list = doc.drums.map((x, k) => ({ ...x, n: x.n ?? k })).filter((_, n) => n !== drum); drum = clamp(drum - 1, 0, list.length - 1); save({ ...doc, drums: list }, t('removeDrum')); }));
  }

  function update(next) {
    const fresh = !doc || next.id !== doc.id; doc = next;
    if (fresh) { drum = 0; second = false; tune = doc.play.reach ? clamp(60, doc.play.reach[0], doc.play.reach[1]) : 60; left.scrollTop = 0; }
    if (doc.drums) drum = clamp(drum, 0, doc.drums.length - 1);
    el.style.setProperty('--c', colour());
    if (fresh || !play.matches(':focus-within')) drawPlay();
    drawCompare(); drawDrums();
    const recipe = doc.drums ? doc.drums[drum].recipe : doc.recipe, piece = recipe ? compose.el : zones.el, focused = made.contains(document.activeElement);
    if (doc.drums) { if (fresh || !focused || !made.firstChild?.classList.contains('drum-head') || made.dataset.drum !== `${doc.id}${drum}`) { refill(made, drumHead(), piece); made.dataset.drum = `${doc.id}${drum}`; } } else if (made.firstChild !== piece || made.childNodes.length > 1) refill(made, piece);
    if (recipe) compose.set(recipe, { drum: !!doc.drums }); else zones.set(doc.drums ? { id: `${doc.id}/${drum}`, list: [doc.drums[drum]], colour: colour(), drum: true } : { id: doc.id, list: doc.zones, colour: colour(), reach: doc.play.reach });
    keyboard.set({ id: doc.id, reach: doc.play.reach || [0, 127], drums: doc.drums, colour: colour() });
    picture(); engine.fetchInstrument(doc.id).catch((e) => toast(e.message, { bad: true }));
  }
  /** Name, family and what else can be done, for the bar above. */
  function header() {
    const name = h('input.title-input', { type: 'text', value: nameOf(doc), maxLength: 60, 'aria-label': t('name'), spellcheck: false, onchange: () => { const v = name.value.trim(); if (!v) { name.value = nameOf(doc); return; } const { names, ...rest } = doc; save({ ...rest, name: v }, t('rename')); }, onkeydown: (e) => { if (e.key === 'Enter') name.blur(); } });
    return [h('span.badge.big', { style: { '--c': colour() } }, icon(doc.family, 24)), h('div.title-block', {}, name, h('div.facts', {}, doc.drums ? null : h('span', {}, t(`made.${doc.recipe ? 'recipe' : 'zones'}`)), choose(t('family'), FAMILIES.filter((f) => (f === 'drums') === !!doc.drums).map((f) => [f, t(`family.${f}`)]), doc.family, (v) => save({ ...doc, family: v }, t('family')), { class: 'quiet' })))];
  }
  const users = () => workspace.songs.filter((s) => app.usersOf(doc.id).includes(s.id));
  /** Puts the instrument into the song that is open: instead of another one, or as a new layer. */
  function useMenu(anchor) {
    const song = app.song?.doc; if (!song) return;
    const kit = !!doc.drums, layers = layersOf(song).filter((l) => l.kinds.includes('d') === kit), title = nameOf(song), seen = new Set(), go = (edits, label) => { try { app.song.edit(edits, label); app.go('songs', song.id); toast(t('usedIn', { x: title })); } catch (e) { toast(e.message, { bad: true }); } };
    const items = layers.filter((l) => !seen.has(l.id) && seen.add(l.id) && instrumentOf({ i: l.i }) !== doc.id).map((l) => ({ icon: workspace.instrument(l.i)?.family || 'warn', text: t('replaceIn', { i: `${nameOf(workspace.instrument(l.i)) || l.i}`, x: title }), side: l.tag, run: () => go({ op: 'set_instrument', layer: l.id, i: doc.id }, t('instrumentOf')) }));
    menu(anchor, [{ icon: 'plus', text: t('addTo', { x: title }), run: () => { app.go('songs', song.id).then(() => app.editSection(Object.keys(song.sections)[0], { create: { kinds: [kit ? 'd' : 'n'], i: doc.id } })); } }, ...(items.length ? [null, ...items] : [])], t('useInSong'));
  }
  return { el, update, header, users, useMenu, addDrum, tick: () => zones.tick(), end() { keyboard.end(); zones.end(); scope.end(); } };
}
