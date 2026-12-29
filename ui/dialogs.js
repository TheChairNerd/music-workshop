// The questions of the song side: new song, settings, export, files.
import { STARTERS } from '../core/starters.js';
import { toId, normaliseSong, normaliseInstrument, validateSong, validateInstrument } from '../core/format.js';
import { layersOf, stepsOf } from '../core/layers.js';
import { MODES, noteName } from '../core/theory.js';
import { print, readJson } from '../core/json.js';
import { h, icon, clock, refill } from './dom.js';
import { dialog, field, slider, choose, toggle, toast, download, pickFile, stepper, segments } from './widgets.js';
import { language, nameOf, t } from './words.js';

const AGES = [['', 'age.0'], ['5', 'age.5'], ['6', 'age.6'], ['7', 'age.7'], ['8', 'age.8']];

export function newSong(app) {
  let chosen = 'quiet';
  return dialog(t('newSong'), (done) => {
    const name = h('input', { type: 'text', maxLength: 60, required: true, autofocus: true }), list = h('div.starters', { role: 'radiogroup', 'aria-label': t('starter') });
    const fill = () => refill(list, Object.entries(STARTERS).map(([id, s]) => { const icons = [...new Set(layersOf(normaliseSong({ id: 'x', title: 'x', ...s })).map((l) => app.workspace.instrument(l.i)?.family || 'drums'))]; return h('button.starter', { type: 'button', role: 'radio', data: { starter: id }, 'aria-checked': String(id === chosen), onclick: () => { chosen = id; fill(); } }, h('b', {}, t(`starter.${id}`)), h('small', {}, `${noteName(s.key).replace(/\d/, '')} ${t(`mode.${s.mode}`)} · ${s.bar}/8 · ${Math.round(60 / s.step / 2)} BPM`), h('span.icons', {}, icons.map((f) => icon(f, 18)))); }));
    fill();
    const make = async () => { const title = name.value.trim(); if (!title) { name.focus(); return; } try { const d = await app.workspace.create('songs', { id: toId(title, app.workspace.ids('songs')), title, ...structuredClone(STARTERS[chosen]) }); done(d.id); } catch (e) { toast(e.message, { bad: true }); } };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') make(); });
    return [h('main', {}, field(t('title'), name), h('div.field', {}, h('span', {}, t('starter')), list)), h('footer', {}, h('button.primary', { type: 'button', onclick: make }, t('create')))];
  }, { wide: true });
}

export function songSettings(app) {
  const now = () => app.song.doc, edit = (args, label, merge) => { try { app.song.edit({ op: 'set_meta', ...args }, label, merge); } catch (e) { toast(e.message, { bad: true }); } };
  return dialog(t('settings'), (done) => {
    const s = now(), title = h('input', { type: 'text', value: nameOf(s), maxLength: 80, onchange: () => { if (title.value.trim()) app.rename(title.value.trim()); } }), notes = h('textarea', { rows: 2, value: s.notes || '', onchange: () => edit({ notes: notes.value.trim() || null }, t('notesField')) });
    const seasons = h('div.chips', { role: 'group', 'aria-label': t('season') }, [0, 1, 2, 3].map((n) => { const b = h('button.chip', { type: 'button', 'aria-pressed': String(!!s.seasons?.includes(n)), onclick: () => { const have = new Set(now().seasons || []); if (have.has(n)) have.delete(n); else have.add(n); b.setAttribute('aria-pressed', String(have.has(n))); edit({ seasons: have.size ? [...have].sort() : null }, t('season')); } }, t(`season.${n}`)); return b; }));
    return [h('main.settings', {}, field(t('title'), title, '.whole'), field(t('mode'), choose(t('mode'), Object.keys(MODES).map((m) => [m, t(`mode.${m}`)]), s.mode, (v) => edit({ mode: v }, t('mode')))), field(t('key'), stepper(t('key'), s.key, 36, 84, (v) => edit({ key: v }, t('key'), 'key'), noteName)),
      slider({ label: t('step'), min: 0.08, max: 0.8, log: true, value: s.step, unit: 's', oninput: (v) => edit({ step: Math.round(v * 1000) / 1000 }, t('tempo'), 'step') }).el, field(t('bar'), stepper(t('bar'), s.bar, 2, 16, (v) => { try { app.song.edit({ op: 'set_bar', bar: v }, t('bar'), 'bar'); } catch (e) { toast(e.message, { bad: true }); } }, (n) => t('steps', { n }))),
      slider({ label: t('swing'), min: 0, max: 0.4, value: s.swing ?? 0.03, start: 0.03, oninput: (v) => edit({ swing: Math.round(v * 100) / 100 }, t('swing'), 'swing') }).el, slider({ label: t('songVolume'), min: 0.2, max: 2, value: s.vol ?? 1, start: 1, oninput: (v) => edit({ vol: Math.round(v * 100) / 100 }, t('songVolume'), 'vol') }).el,
      h('fieldset.whole', {}, h('legend', {}, t('useInGame')), field(t('age'), choose(t('age'), AGES.map(([v, k]) => [v, t(k)]), String(s.age ?? ''), (v) => edit({ age: v ? +v : null }, t('age')))), h('div.field', {}, h('span', {}, t('season')), seasons), toggle(t('battle'), s.war, (on) => edit({ war: on || null }, t('battle'))), toggle(t('playedOnce'), s.once, (on) => edit({ once: on || null }, t('playedOnce')))), field(t('notesField'), notes, '.whole')),
    h('footer', {}, h('button.primary', { type: 'button', onclick: () => done(true) }, t('ok')))];
  }, { wide: true });
}

export function exportSound(app) {
  const { engine } = app, song = app.song.doc, steps = stepsOf(song), chosen = app.view.arrange.selected;
  return dialog(t('exportWav'), (done) => {
    let what = 'all', heard = true, link = null; const bar = h('i'), progress = h('div.progress', { hidden: true, role: 'progressbar' }, bar), state = h('p.found', { 'aria-live': 'polite' }), go = h('button.primary', { type: 'button', onclick: run }, icon('save', 20), h('span', {}, t('create')));
    async function run() {
      if (link) { download(link.name, link.wav, 'audio/wav'); return; }
      go.disabled = true; progress.hidden = false; state.textContent = t('rendering');
      const s = chosen !== null && what === 'step' ? steps[chosen] : null, options = { rate: 44100, ...(s ? { from: chosen, to: chosen } : {}), ...(heard ? { solo: [...engine.solo] } : {}) };
      try {
        const r = await engine.render(heard ? song : withoutMute(song), options, (u) => { bar.style.width = `${u * 100}%`; }), db = (x) => (x > 0 ? 20 * Math.log10(x) : -99);
        link = { name: `${song.id}${s ? `-${chosen + 1}` : ''}.wav`, wav: r.wav }; progress.hidden = true; state.textContent = t('result', { t: clock(r.seconds, true), p: db(r.peak).toFixed(1), l: r.loudness.toFixed(1) }); state.dataset.done = '1'; refill(go, icon('save', 20), h('span', {}, t('download')));
      } catch (e) { state.textContent = e.message; progress.hidden = true; }
      go.disabled = false;
    }
    const again = () => { link = null; state.textContent = ''; delete state.dataset.done; refill(go, icon('save', 20), h('span', {}, t('create'))); };
    return [h('main', {}, chosen === null ? null : h('div.field', {}, h('span', {}, t('whatToExport')), segments(t('whatToExport'), [['all', t('wholeSong')], ['step', t('stepOf', { n: chosen + 1, m: steps.length })]], 'all', (v) => { what = v; again(); }).el), toggle(t('asHeard'), true, (on) => { heard = on; again(); }), progress, state), h('footer', {}, h('button.plain', { type: 'button', onclick: () => done(null) }, t('close')), go)];
  });
}
const withoutMute = (song) => ({ ...song, mix: Object.fromEntries(Object.entries(song.mix || {}).map(([k, { mute, ...m }]) => [k, m])) });

export const saveJson = (doc) => download(`${doc.id}.json`, print(doc), 'application/json');
/** Reads a song or an instrument from a file and opens it under a free id. */
export async function openJson(app, given) {
  const files = given || await pickFile('.json,application/json', true);
  for (const f of files) {
    const r = readJson(await f.text(), language()), kind = r.value?.format === 'aetas-instrument' || (r.value?.play && (r.value.recipe || r.value.zones || r.value.drums)) ? 'instruments' : 'songs';
    if (r.error) { toast(`${f.name}: ${t('line', { n: r.error.line })}, ${r.error.text}`, { bad: true, stay: 9000 }); continue; }
    if (!r.value || typeof r.value !== 'object' || (kind === 'songs' && !r.value.sections)) { toast(t('fileUnreadable'), { bad: true }); continue; }
    const doc = (kind === 'songs' ? normaliseSong : normaliseInstrument)(r.value), name = nameOf(doc) || f.name.replace(/\.json$/i, ''); doc.id = toId(doc.id || name, app.workspace.ids(kind));
    if (kind === 'songs') doc.title ||= name; else doc.name ||= name;
    const v = kind === 'songs' ? validateSong(doc, { lang: language(), instruments: app.workspace.instruments }) : validateInstrument(doc, { lang: language() });
    if (!v.ok) { toast(`${f.name}: ${v.errors[0].path}: ${v.errors[0].message}`, { bad: true, stay: 12000 }); continue; }
    try { const d = await app.workspace.create(kind, doc); await app.go(kind, d.id); toast(t('imported', { x: nameOf(d.doc) })); } catch (e) { toast(e.message, { bad: true }); }
  }
}
