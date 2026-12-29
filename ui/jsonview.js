// A document as JSON: line numbers, findings that lead to their place, and no way to apply what is not valid.
import { print, readJson, placeOf } from '../core/json.js';
import { validateSong, validateInstrument, normaliseSong, normaliseInstrument } from '../core/format.js';
import { h, icon, refill, perFrame } from './dom.js';
import { toast } from './widgets.js';
import { language, t } from './words.js';

export function createJsonView(app) {
  const gutter = h('pre.gutter', { 'aria-hidden': 'true' }), area = h('textarea.json', { spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off', 'aria-label': 'JSON' }), marks = h('div.marks', { 'aria-hidden': 'true' }), list = h('ol.findings'), state = h('b.verdict', { role: 'status' }), apply = h('button.primary', { type: 'button', onclick: () => use() }, icon('check', 18), t('apply')), drop = h('button.plain', { type: 'button', onclick: () => { area.value = print(doc()); own = false; look(); } }, t('discard'));
  const el = h('div.json-view', {}, h('div.json-text', {}, gutter, h('div.json-area', {}, marks, area)), h('aside.json-side', {}, h('div.json-bar', {}, state, drop, apply), list));
  let open = null, own = false, parsed = null, lines = 0;
  const doc = () => open.doc, kind = () => open.kind;
  const LINE = 19;
  function look() {
    const text = area.value, r = readJson(text, language()); let errors, warnings = []; parsed = null;
    if (r.error) errors = [{ message: r.error.text, line: r.error.line, start: r.error.start, end: r.error.start + 1 }];
    else {
      const songs = kind() === 'songs', normal = (songs ? normaliseSong : normaliseInstrument)(r.value), v = songs ? validateSong(normal, { lang: language(), instruments: app.workspace.instruments }) : validateInstrument(normal, { lang: language() });
      const place = (x) => { const p = placeOf(r.places, x.path); return { path: x.path, message: x.message, line: p?.line ?? 1, start: p?.start ?? 0, end: p?.end ?? 0 }; };
      errors = v.errors.map(place); warnings = v.warnings.map(place);
      if (r.value?.id !== open.id && !errors.length) errors = [{ path: 'id', message: t('idFixed', { x: open.id }), ...pick(placeOf(r.places, 'id')) }];
      if (!errors.length) parsed = normal;
    }
    const n = text.split('\n').length; if (n !== lines) { lines = n; gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
    state.textContent = errors.length ? (errors.length === 1 ? t('error1') : t('errors', { n: errors.length })) : warnings.length ? (warnings.length === 1 ? t('warning1') : t('warnings', { n: warnings.length })) : t('valid');
    state.dataset.state = errors.length ? 'bad' : warnings.length ? 'note' : 'good';
    own = text !== print(doc()); apply.disabled = !parsed || !own; drop.disabled = !own;
    const all = [...errors.map((e) => ({ ...e, bad: true })), ...warnings];
    refill(list, all.slice(0, 200).map((f) => h('li', {}, h(`button${f.bad ? '.bad' : ''}`, { type: 'button', onclick: () => jump(f) }, h('span.at', {}, t('line', { n: f.line })), h('span', {}, f.path ? h('code', {}, f.path) : null, f.message)))));
    refill(marks, all.map((f) => h(`i${f.bad ? '.bad' : ''}`, { style: { top: `${(f.line - 1) * LINE + 12}px` } }))); scroll();
  }
  const pick = (p) => ({ line: p?.line ?? 1, start: p?.start ?? 0, end: p?.end ?? 0 });
  function jump(f) { area.focus(); area.setSelectionRange(f.start, Math.max(f.end, f.start)); area.scrollTop = Math.max(0, (f.line - 1) * LINE - area.clientHeight / 3); const before = area.value.lastIndexOf('\n', f.start - 1) + 1, x = (f.start - before) * 7.8; area.scrollLeft = x < area.clientWidth * 0.8 ? 0 : x - area.clientWidth / 3; }
  function use() { if (!parsed) return; try { open.become(parsed, 'JSON'); own = false; area.value = print(doc()); look(); toast(t('applied')); } catch (e) { toast(e.message, { bad: true }); } }
  const scroll = () => { gutter.style.transform = marks.style.transform = `translateY(${-area.scrollTop}px)`; };
  area.addEventListener('scroll', scroll); area.addEventListener('input', perFrame(look));
  area.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) { e.preventDefault(); e.stopPropagation(); use(); } });
  return {
    el, get changed() { return own; },
    /** Shows a document; what somebody is typing right now stays as it is. */
    set(d, force = false) { const other = open !== d; open = d; if (other || force || !own) { const top = other ? 0 : area.scrollTop; area.value = print(doc()); area.scrollTop = top; if (other) area.scrollLeft = 0; } look(); },
  };
}
