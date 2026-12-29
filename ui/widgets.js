// The controls of the workshop: sliders, dials, switches, menus, sheets, messages. All of them work with mouse, finger and keyboard.
import { h, icon, iconButton, put, clamp } from './dom.js';
import { t } from './words.js';

const logs = { to: (v, a, b) => Math.log(v / a) / Math.log(b / a), from: (u, a, b) => a * (b / a) ** u };
/** Number → short text with as many digits as make sense. */
export function short(v) { const a = Math.abs(v); return a >= 100 ? String(Math.round(v)) : a >= 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v * 1000) / 1000 === Math.round(v * 100) / 100 || a >= 1 ? Math.round(v * 100) / 100 : Math.round(v * 1000) / 1000); }

/**
 * A slider with name and number. o: { label, min, max, step, log, value, unit, start (double tap goes back there), hint, text(v), oninput(v), onchange(v), compact }.
 * Returns { el, set(v), value }.
 */
export function slider(o) {
  const steps = 1000, id = `s${Math.random().toString(36).slice(2, 9)}`, toU = (v) => (o.log ? logs.to(v, o.min, o.max) : (v - o.min) / (o.max - o.min)), fromU = (u) => { let v = o.log ? logs.from(u, o.min, o.max) : o.min + u * (o.max - o.min); if (o.step) v = Math.round(v / o.step) * o.step; return clamp(+v.toPrecision(4), o.min, o.max); };
  let value = o.value, busy = false;
  const range = h('input', { type: 'range', id, min: 0, max: steps, step: 1 }), show = o.text ? h('span.num') : h('input.num', { type: 'text', inputMode: 'decimal', 'aria-label': `${o.label}${o.unit ? `, ${o.unit}` : ''}`, spellcheck: false });
  const draw = () => { const u = clamp(toU(value), 0, 1); range.value = Math.round(u * steps); range.style.setProperty('--u', u); range.setAttribute('aria-valuetext', `${o.text ? o.text(value) : short(value)} ${o.unit || ''}`); if (o.text) show.textContent = o.text(value); else if (document.activeElement !== show) show.value = short(value); };
  const change = (v, done) => { value = v; draw(); (done ? o.onchange || o.oninput : o.oninput)?.(v); };
  range.addEventListener('input', () => { busy = true; change(fromU(range.value / steps), false); });
  range.addEventListener('change', () => { busy = false; o.onchange?.(value); });
  if (o.start !== undefined) range.addEventListener('dblclick', () => change(o.start, true));
  if (!o.text) { const take = () => { const v = parseFloat(show.value.replace(',', '.')); if (Number.isFinite(v)) change(clamp(o.step ? Math.round(v / o.step) * o.step : v, o.min, o.max), true); draw(); }; show.addEventListener('change', take); show.addEventListener('keydown', (e) => { if (e.key === 'Enter') { take(); show.blur(); } }); show.addEventListener('focus', () => show.select()); }
  const el = h(`div.slider${o.compact ? '.compact' : ''}`, { title: o.hint || '' }, h('label', { for: id }, o.label), h('span.value', {}, show, o.unit ? h('span.unit', {}, o.unit) : null), range);
  draw();
  return { el, get value() { return value; }, set(v) { if (busy || v === value) return; value = v; draw(); } };
}

/** A small dial for the mix. o: { label, min, max, value, start, text(v), oninput(v) } */
export function dial(o) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), arc = (a, b) => { const p = (u) => { const w = (-225 + 270 * u) * Math.PI / 180; return [16 + 11 * Math.cos(w), 16 + 11 * Math.sin(w)]; }, [x, y] = p(a), [X, Y] = p(b); return `M${x} ${y}A11 11 0 ${b - a > 2 / 3 ? 1 : 0} 1 ${X} ${Y}`; };
  svg.setAttribute('viewBox', '0 0 32 32'); svg.setAttribute('aria-hidden', 'true');
  const [back, front, hand] = ['back', 'front', 'hand'].map((c) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', c); svg.append(p); return p; });
  back.setAttribute('d', arc(0, 1));
  let value = o.value, grip = null;
  const el = h('div.dial', { role: 'slider', tabIndex: 0, title: o.label, 'aria-label': o.label, 'aria-valuemin': o.min, 'aria-valuemax': o.max }, svg);
  const zero = o.min < 0 ? -o.min / (o.max - o.min) : 0;
  const draw = () => { const u = (value - o.min) / (o.max - o.min), a = Math.min(u, zero), b = Math.max(u, zero), w = (-225 + 270 * u) * Math.PI / 180; front.setAttribute('d', b - a > 0.005 ? arc(a, b) : ''); hand.setAttribute('d', `M${16 + 4 * Math.cos(w)} ${16 + 4 * Math.sin(w)}L${16 + 9 * Math.cos(w)} ${16 + 9 * Math.sin(w)}`); el.setAttribute('aria-valuenow', value); el.setAttribute('aria-valuetext', o.text ? o.text(value) : short(value)); el.title = `${o.label}: ${o.text ? o.text(value) : short(value)}`; };
  const change = (v) => { const next = Math.round(clamp(v, o.min, o.max) * 100) / 100; if (next === value) return; value = next; draw(); o.oninput(next); };
  el.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId); grip = { x: e.clientX, y: e.clientY, v: value }; });
  el.addEventListener('pointermove', (e) => { if (grip) change(grip.v + ((e.clientX - grip.x) + (grip.y - e.clientY)) / 130 * (o.max - o.min)); });
  for (const k of ['pointerup', 'pointercancel']) el.addEventListener(k, () => { grip = null; });
  el.addEventListener('dblclick', () => { if (o.start !== undefined) change(o.start); });
  el.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); change(value + d * (o.max - o.min) / 40); } else if (e.key === 'Home' && o.start !== undefined) change(o.start); });
  draw();
  return { el, get value() { return value; }, set(v) { if (grip || v === value) return; value = v; draw(); } };
}

/** One of several: [[id, label, icon?], …] */
export function segments(label, options, value, onpick) {
  const buttons = options.map(([id, text, pic]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === value), onclick: () => { if (id !== value) { set(id); onpick(id); } }, data: { id } }, pic ? icon(pic, 18) : null, h('span', {}, text)));
  const set = (id) => { value = id; for (const b of buttons) { b.setAttribute('aria-checked', String(b.dataset.id === String(id))); b.tabIndex = b.dataset.id === String(id) ? 0 : -1; } };
  const el = h('div.segments', { role: 'radiogroup', 'aria-label': label, onkeydown: (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; e.preventDefault(); const n = (options.findIndex(([id]) => id === value) + d + options.length) % options.length; buttons[n].click(); buttons[n].focus(); } }, buttons);
  set(value);
  return { el, set };
}
/** The system's own list, which works best on every device. options: [[id, text] | { group, options }] */
export function choose(label, options, value, onpick, more = {}) {
  const one = ([id, text]) => h('option', { value: id }, text), el = h('select', { 'aria-label': label, title: label, onchange: () => onpick(el.value), ...more }, options.map((o) => (Array.isArray(o) ? one(o) : h('optgroup', { label: o.group }, o.options.map(one)))));
  el.value = value;
  return el;
}
export const field = (label, control, more = '') => h(`label.field${more}`, {}, h('span', {}, label), control);
export function toggle(label, value, onpick) { const el = h('button.toggle', { type: 'button', role: 'switch', 'aria-checked': String(!!value), onclick: () => { const on = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(on)); onpick(on); } }, h('span.knob'), h('span', {}, label)); return el; }
/** − 0 + */
export function stepper(label, value, min, max, onpick, text = String) {
  const show = h('output', { 'aria-live': 'polite' }, text(value)), go = (d) => { const v = clamp(value + d, min, max); if (v === value) return; value = v; show.textContent = text(v); onpick(v); };
  return h('div.stepper', { role: 'group', 'aria-label': label }, iconButton('minus', `${label} −`, () => go(-1)), show, iconButton('plus', `${label} +`, () => go(1)));
}

// ── Sheets and menus ────────────────────────────────────────────────────
let openSheet = null;
export const closePopover = () => openSheet?.();
/** Something small beside its button; on a narrow screen a sheet from below. */
export function popover(anchor, content, { label = '', onclose, className = '' } = {}) {
  closePopover();
  const back = document.activeElement, sheet = h('div.popover', { role: 'dialog', 'aria-label': label, tabIndex: -1, class: className }, content), veil = h('div.veil', { onpointerdown: (e) => { if (e.target === veil) { e.preventDefault(); close(); } } }, sheet);
  document.body.append(veil);
  const place = () => {
    if (window.innerWidth < 620) { sheet.classList.add('from-below'); sheet.style.left = sheet.style.top = ''; return; }
    sheet.classList.remove('from-below');
    const a = anchor.getBoundingClientRect(), w = sheet.offsetWidth, hh = sheet.offsetHeight, x = clamp(a.left, 8, window.innerWidth - w - 8), below = a.bottom + 6, y = below + hh < window.innerHeight - 8 ? below : a.top - hh - 6 > 8 ? a.top - hh - 6 : Math.max(8, window.innerHeight - hh - 8);
    sheet.style.left = `${x}px`; sheet.style.top = `${y}px`;
  };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }, resize = () => place(), grown = new ResizeObserver(resize);              // its content may grow while it is open
  function close() { if (openSheet !== close) return; openSheet = null; grown.disconnect(); veil.remove(); removeEventListener('keydown', key, true); removeEventListener('resize', resize); onclose?.(); if (back?.isConnected) back.focus({ preventScroll: true }); }
  openSheet = close;
  place(); grown.observe(sheet); addEventListener('keydown', key, true); addEventListener('resize', resize);
  sheet.focus({ preventScroll: true });
  return close;
}
/** items: [{ icon, text, run, danger, off }] or null for a line */
export function menu(anchor, items, label = '') {
  const list = h('div.menu', { role: 'menu' }, items.map((i) => (i === null ? h('hr') : h(`button${i.danger ? '.danger' : ''}`, { type: 'button', role: 'menuitem', disabled: !!i.off, onclick: () => { closePopover(); i.run(); } }, i.icon ? icon(i.icon, 20) : h('span.icon'), h('span', {}, i.text), i.side ? h('span.side', {}, i.side) : null))));
  list.addEventListener('keydown', (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...list.querySelectorAll('button:not(:disabled)')], n = all.indexOf(document.activeElement); all[(n + d + all.length) % all.length].focus(); });
  popover(anchor, list, { label, className: 'has-menu' });
  list.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
/** A question or a form in the middle. Returns a promise of what `done` was called with (null = closed). */
export function dialog(title, build, { wide = false } = {}) {
  closePopover();
  return new Promise((answer) => {
    const back = document.activeElement, box = h(`dialog${wide ? '.wide' : ''}`, { 'aria-label': title }), done = (value) => { box.close(); box.remove(); back?.isConnected && back.focus({ preventScroll: true }); answer(value); };
    put(box, h('header', {}, h('h2', {}, title), iconButton('close', t('close'), () => done(null))), build(done));
    box.addEventListener('cancel', (e) => { e.preventDefault(); done(null); });
    box.addEventListener('pointerdown', (e) => { if (e.target === box) done(null); });
    document.body.append(box); box.showModal();
    (box.querySelector('[autofocus]') || box.querySelector('main button, main input, footer button'))?.focus();
  });
}
/** A short message below; `action` { text, run } can take something back. */
export function toast(text, { action, bad = false, stay = action ? 9000 : 4200 } = {}) {
  const box = document.querySelector('.toasts') || document.body.appendChild(h('div.toasts', { role: 'status', 'aria-live': 'polite' }));
  while (box.children.length > 2) box.firstChild.remove();
  const el = h(`div.toast${bad ? '.bad' : ''}`, {}, bad ? icon('warn', 18) : null, h('span', {}, text), action ? h('button', { type: 'button', onclick: () => { el.remove(); action.run(); } }, action.text) : null, iconButton('close', t('close'), () => el.remove(), { size: 16 }));
  box.append(el);
  setTimeout(() => el.remove(), stay);
  return el;
}
/** Hands a file to the person. */
export function download(name, data, type) { const url = URL.createObjectURL(new Blob([data], { type })), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20000); }
export function pickFile(accept, multiple = false) { return new Promise((done) => { const i = h('input', { type: 'file', accept, multiple, hidden: true, onchange: () => { done([...i.files]); i.remove(); }, oncancel: () => { done([]); i.remove(); } }); document.body.append(i); i.click(); }); }
