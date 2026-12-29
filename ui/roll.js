// The piano roll of one part over its whole section. Rows are notes of the scale, so nothing out of key can be written.
// Lines are edited as they are; patterns show every repetition, moved by the chord of its bar, and a change in one bar changes them all;
// pads show the held chords, and a tap on a row takes that note of the chord in or out.
import { TOP_DEGREE, LOW_DEGREE } from '../core/notation.js';
import { placeEvent } from '../core/edit.js';
import { h, paint, clamp, perFrame } from './dom.js';
import { veil } from './colour.js';

const ROWS = TOP_DEGREE - LOW_DEGREE + 1;

/**
 * hooks: { change(events), toggleTone(degree), audition(midi), select(what), zoomed(stepWidth) }.
 * set({ kind, events, tones, bar, bars, shift(b, k), label(n), midi(n), key(n) → is the key note, chordTone(b, k, n), inReach(n), ghosts, colour, rowHeight, stepWidth })
 */
export function createRoll(hooks) {
  const canvas = h('canvas', { tabIndex: 0, role: 'application' }), labels = h('div.row-names', { 'aria-hidden': 'true' }), needle = h('div.needle'), sheet = h('div.sheet', {}, canvas, needle), el = h('div.roll', {}, labels, sheet);
  let s = null, picked = null, drag = null, lastLength = 1, events = [];
  const rowOf = (n) => TOP_DEGREE - n, yOf = (n) => rowOf(n) * s.rowHeight, total = () => s.bars * s.bar;

  /** Everything that is drawn as a note: { x (step), len, n (row), e (event), tone, b }. */
  function shapes() {
    if (s.kind === 'p') return s.tones;
    const out = [];
    for (let b = 0; b < (s.kind === 'a' ? s.bars : 1); b++) events.forEach((e, i) => e.degrees.forEach((d, tone) => { const x = b * s.bar + e.at; out.push({ x, len: Math.min(e.len, total() - x), n: d + s.shift(Math.floor(x / s.bar), x % s.bar), e: i, tone, b, turn: e.turn }); }));
    return out;
  }
  function draw() {
    if (!s) return;
    const w = total() * s.stepWidth, hh = ROWS * s.rowHeight, g = paint(canvas, w, hh), { stepWidth: sw, rowHeight: rh } = s;
    for (let n = LOW_DEGREE; n <= TOP_DEGREE; n++) {
      if (s.key(n)) { g.fillStyle = 'rgba(239,230,216,.05)'; g.fillRect(0, yOf(n), w, rh); }
      if (!s.inReach(n)) { g.fillStyle = 'rgba(0,0,0,.26)'; g.fillRect(0, yOf(n), w, rh); }
      g.fillStyle = 'rgba(239,230,216,.045)'; g.fillRect(0, yOf(n) + rh - 1, w, 1);
    }
    for (let b = 0; b < s.bars; b++) for (const [from, to] of [[0, Math.ceil(s.bar / 2)], [Math.ceil(s.bar / 2), s.bar]]) for (let n = LOW_DEGREE; n <= TOP_DEGREE; n++) if (s.chordTone(b, from, n)) { g.fillStyle = veil(s.colour, 0.07); g.fillRect((b * s.bar + from) * sw, yOf(n), (to - from) * sw, rh - 1); }
    const group = s.bar === 6 ? 3 : s.bar % 4 === 0 ? 4 : s.bar;
    for (let k = 0; k <= total(); k++) { g.fillStyle = k % s.bar === 0 ? 'rgba(239,230,216,.24)' : k % s.bar % group === 0 ? 'rgba(239,230,216,.11)' : 'rgba(239,230,216,.045)'; g.fillRect(Math.round(k * sw), 0, 1, hh); }
    for (const q of s.ghosts) { g.fillStyle = veil(q.colour, 0.30); g.fillRect(q.at * sw + 1, yOf(q.n) + rh * 0.34, Math.max(2, q.len * sw - 2), Math.max(2, rh * 0.32)); }
    for (const q of shapes()) {
      const x = q.x * sw + 1, y = yOf(q.n) + 1, wide = Math.max(3, q.len * sw - 2), chosen = picked && picked.e === q.e && s.kind !== 'p';
      g.fillStyle = veil(s.colour, s.kind === 'a' && q.b !== (picked?.b ?? 0) ? 0.62 : 0.95); g.beginPath(); g.roundRect ? g.roundRect(x, y, wide, rh - 3, 2.5) : g.rect(x, y, wide, rh - 3); g.fill();
      g.fillStyle = 'rgba(20,16,12,.34)'; if (q.len > 1) g.fillRect(x + sw - 1.5, y, 1, rh - 3);
      if (q.turn) { g.strokeStyle = 'rgba(20,16,12,.85)'; g.lineWidth = 1.6; g.beginPath(); const m = y + (rh - 3) / 2; g.moveTo(x + 3, m + 1.5); g.quadraticCurveTo(x + 5.5, m - 4, x + 8, m); g.quadraticCurveTo(x + 10.5, m + 4, x + 13, m - 1.5); g.stroke(); }
      if (chosen) { g.strokeStyle = q.tone === picked.tone && (s.kind !== 'a' || q.b === picked.b) ? '#fff7e8' : 'rgba(255,247,232,.55)'; g.lineWidth = q.tone === picked.tone ? 2 : 1.2; g.strokeRect(x, y, wide, rh - 3); }
    }
  }
  const redraw = perFrame(draw);

  // ── Hands ──
  const place = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / s.stepWidth, k: clamp(Math.floor((e.clientX - r.left) / s.stepWidth), 0, total() - 1), n: clamp(TOP_DEGREE - Math.floor((e.clientY - r.top) / s.rowHeight), LOW_DEGREE, TOP_DEGREE), px: e.clientX - r.left }; };
  const hit = (p, touch) => { const slack = touch ? 7 : 0; return shapes().filter((q) => q.n === p.n && p.px >= q.x * s.stepWidth - slack && p.px <= (q.x + q.len) * s.stepWidth + slack).at(-1) || (touch ? shapes().find((q) => Math.abs(q.n - p.n) === 1 && p.k >= q.x && p.k < q.x + q.len) : null); };
  const span = () => (s.kind === 'a' ? s.bar : total());
  const wrap = (k) => (s.kind === 'a' ? k % s.bar : k);
  const unshift = (k, n) => clamp(n - s.shift(Math.floor(k / s.bar), k % s.bar), LOW_DEGREE, TOP_DEGREE);
  let quietly = null;
  function hear(k, n) { const note = `${n}`; if (quietly === note) return; quietly = note; hooks.audition(s.midi(n)); }
  function choose(next) { picked = next; hooks.select(picked && s.kind !== 'p' ? events[picked.e] : null); redraw(); }
  function commit() { const now = events; hooks.change(now); }

  const fingers = new Map(); let pinch = null, lastTap = { at: 0 };
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, e);
    if (fingers.size === 2) { if (drag) { events = drag.before; drag = null; } const [a, b] = [...fingers.values()]; pinch = { wide: s.stepWidth, spread: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; redraw(); return; }
    if (fingers.size > 2 || (e.button !== 0 && e.button !== 2)) return;
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true }); quietly = null;
    const p = place(e), touch = e.pointerType === 'touch', q = hit(p, touch), again = performance.now() - lastTap.at < 340 && Math.abs(lastTap.x - e.clientX) < 14 && Math.abs(lastTap.y - e.clientY) < 14;
    lastTap = { at: performance.now(), x: e.clientX, y: e.clientY };
    if (s.kind === 'p') { drag = { tap: p }; hear(p.k, p.n); return; }
    if (q && (again || e.button === 2)) { drag = null; removeTone(q); return; }
    if (e.button === 2) return;
    if (q) {
      const edge = (q.x + q.len) * s.stepWidth - p.px, sizing = edge < Math.min(touch ? 16 : 9, q.len * s.stepWidth * 0.4);
      drag = { mode: sizing ? 'size' : 'move', before: events, from: p, q, start: events[q.e], moved: false }; choose({ e: q.e, tone: q.tone, b: q.b }); hear(p.k, q.n);
      return;
    }
    // a new note, or one more note for a chord that begins here
    const at = wrap(p.k), d = unshift(p.k, p.n), here = events.find((x) => x.at === at), before = events, b = Math.floor(p.k / s.bar);
    if (here && here.at === at) { const degrees = [...here.degrees, d]; events = events.map((x) => (x === here ? { ...here, degrees } : x)); drag = { mode: 'none', before }; choose({ e: events.findIndex((x) => x.at === at), tone: degrees.length - 1, b }); } else {
      const next = events.find((x) => x.at > at), room = (next ? next.at : span()) - at, note = { at, len: clamp(lastLength, 1, room), degrees: [d], turn: false };
      events = placeEvent(events, note); drag = { mode: 'draw', before, from: p, at, b }; choose({ e: events.indexOf(note), tone: 0, b });
    }
    hear(p.k, p.n); redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
    if (pinch && fingers.size >= 2) {
      const [a, b] = [...fingers.values()], x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2, box = el.parentElement;
      hooks.zoomed(clamp(pinch.wide * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / Math.max(40, pinch.spread), 6, 90)); box.scrollLeft += pinch.x - x; box.scrollTop += pinch.y - y; pinch.x = x; pinch.y = y; return;
    }
    if (!drag) { if (e.pointerType === 'mouse' && s && s.kind !== 'p') { const p = place(e), q = hit(p, false); canvas.style.cursor = q ? ((q.x + q.len) * s.stepWidth - p.px < Math.min(9, q.len * s.stepWidth * 0.4) ? 'ew-resize' : 'grab') : 'crosshair'; } return; }
    const p = place(e);
    if (drag.mode === 'size') { const q = drag.q, len = clamp(Math.round(p.x - q.x), 1, span() - drag.start.at); put({ ...drag.start, len }, drag.start); lastLength = len; } else if (drag.mode === 'move') {
      const dk = Math.round(p.x - drag.from.x), at = clamp(drag.start.at + dk, 0, span() - 1), d = clamp(p.n - s.shift(drag.q.b, at % s.bar), LOW_DEGREE, TOP_DEGREE), degrees = drag.start.degrees.map((x, i) => (i === drag.q.tone ? d : x));
      if (at !== drag.start.at || d !== drag.start.degrees[drag.q.tone]) drag.moved = true;
      if (drag.moved) { put({ ...drag.start, at, degrees, len: Math.min(drag.start.len, span() - at) }, drag.start); hear(at, p.n); }
    } else if (drag.mode === 'draw') { const len = clamp(p.k - drag.from.k + 1, 1, span() - drag.at), note = { at: drag.at, len: Math.max(len, p.k === drag.from.k ? 1 : len), degrees: [unshift(drag.from.k, p.n)], turn: false }; if (p.k !== drag.from.k || p.n !== drag.from.n) { events = placeEvent(drag.before, note); lastLength = note.len; choose({ e: events.indexOf(note), tone: 0, b: drag.b }); hear(p.k, p.n); } }
    redraw();
  });
  function put(note, old) { events = placeEvent(drag.before.filter((x) => x !== old), note); choose({ ...picked, e: events.indexOf(note) }); }
  const lift = (e) => {
    fingers.delete(e.pointerId);
    if (pinch) { if (!fingers.size) pinch = null; drag = null; return; }
    if (!drag) return;
    const d = drag; drag = null;
    if (e.type === 'pointercancel') { if (d.before) { events = d.before; redraw(); } return; }
    if (d.tap) { hooks.toggleTone(d.tap.k, d.tap.n); return; }
    if (events !== d.before) commit();
  };
  canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
  function removeTone(q) { const old = events[q.e], degrees = old.degrees.filter((_, i) => i !== q.tone); events = degrees.length ? events.map((x) => (x === old ? { ...old, degrees } : x)) : events.filter((x) => x !== old); choose(null); commit(); }

  // ── What the buttons and keys do with the chosen note ──
  const act = {
    remove() { if (picked) removeTone({ e: picked.e, tone: picked.tone }); },
    alter(change) { if (!picked) return; const old = events[picked.e], next = change(old, picked.tone); if (!next) return; events = placeEvent(events.filter((x) => x !== old), next); choose({ ...picked, e: events.indexOf(next), tone: Math.min(picked.tone, next.degrees.length - 1) }); commit(); },
    turn() { act.alter((e) => ({ ...e, turn: !e.turn })); },
    longer(d) { act.alter((e) => { const len = clamp(e.len + d, 1, span() - e.at); if (len === e.len) return null; lastLength = len; return { ...e, len }; }); },
    raise(d) { act.alter((e, tone) => { const n = e.degrees[tone] + d; if (n < LOW_DEGREE || n > TOP_DEGREE) return null; hear(e.at, n + s.shift(0, e.at % s.bar)); return { ...e, degrees: e.degrees.map((x, i) => (i === tone ? n : x)) }; }); },
    shift(d) { act.alter((e) => { const at = clamp(e.at + d, 0, span() - 1); return at === e.at ? null : { ...e, at, len: Math.min(e.len, span() - at) }; }); },
    add(up) { act.alter((e, tone) => { const n = e.degrees[tone] + up; return n > TOP_DEGREE || e.degrees.includes(n) ? null : { ...e, degrees: [...e.degrees, n] }; }); },
    next(d) { if (!events.length) return; const e = picked ? (picked.e + d + events.length) % events.length : 0; choose({ e, tone: 0, b: picked?.b ?? 0 }); hear(0, events[e].degrees[0] + s.shift(0, events[e].at % s.bar)); quietly = null; },
  };
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || s.kind === 'p') return;
    const run = { ArrowRight: () => (e.shiftKey ? act.shift(1) : act.next(1)), ArrowLeft: () => (e.shiftKey ? act.shift(-1) : act.next(-1)), ArrowUp: () => act.raise(1), ArrowDown: () => act.raise(-1), '+': () => act.longer(1), '-': () => act.longer(-1), Delete: act.remove, Backspace: act.remove, t: act.turn }[e.key];
    if (run) { e.preventDefault(); e.stopPropagation(); quietly = null; run(); } else if (e.key === 'Escape' && picked) { e.stopPropagation(); choose(null); }
  });

  return {
    el, act, get picked() { return picked && events[picked.e]; }, canvas,
    set(next) {
      const fresh = !s || next.id !== s.id; s = next;
      if (!drag) { events = next.events || []; if (fresh || !events[picked?.e]) picked = null; else picked.tone = Math.min(picked.tone, events[picked.e].degrees.length - 1); hooks.select(picked ? events[picked.e] : null); }
      canvas.setAttribute('aria-label', next.title); el.style.setProperty('--c', next.colour); canvas.style.cursor = next.kind === 'p' ? 'pointer' : 'crosshair';
      labels.replaceChildren(...Array.from({ length: ROWS }, (_, r) => { const n = TOP_DEGREE - r; return h(`span${next.key(n) ? '.key-note' : ''}${next.inReach(n) ? '' : '.out'}`, { style: { height: `${next.rowHeight}px` } }, h('b', {}, next.label(n)), h('i', {}, next.degree(n))); }));
      draw();
    },
    /** The row in the middle of what is written, for scrolling there. */
    centre() { const list = shapes().map((q) => q.n); return list.length ? yOf((Math.max(...list) + Math.min(...list)) / 2) + s.rowHeight / 2 : yOf(4); },
    needle(x) { needle.hidden = x === null; if (x !== null) needle.style.transform = `translateX(${x * s.stepWidth}px)`; },
  };
}
