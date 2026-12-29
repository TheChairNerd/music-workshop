// Strokes on a grid: rows are the drums of the kit, columns the steps. The pattern repeats over the section; repetitions are paler and can be tapped too.
import { splitBars, joinBars, readHits, writeHits } from '../core/notation.js';
import { h, paint, clamp, perFrame } from './dom.js';
import { veil } from './colour.js';

/** hooks: { change(text), audition(drum), zoomed(stepWidth) }; set({ text, drums: [{ sign, name, n }], bar, bars, colour, rowHeight, stepWidth, title }) */
export function createDrumGrid(hooks) {
  const canvas = h('canvas', { tabIndex: 0, role: 'application' }), labels = h('div.row-names.drums'), needle = h('div.needle'), el = h('div.roll', {}, labels, h('div.sheet', {}, canvas, needle));
  let s = null, bars = [], drag = null, at = null;
  const total = () => s.bars * s.bar, has = (k, sign) => readHits(bars[Math.floor(k / s.bar) % bars.length]?.[k % s.bar]).includes(sign);
  function strike(k, sign, on) { const b = Math.floor(k / s.bar) % bars.length, i = k % s.bar, hits = readHits(bars[b][i]).filter((x) => x !== sign); if (on) hits.push(sign); bars = bars.map((row, n) => (n === b ? row.map((x, m) => (m === i ? writeHits(hits) : x)) : row)); }
  function draw() {
    if (!s) return;
    const w = total() * s.stepWidth, hh = s.drums.length * s.rowHeight, g = paint(canvas, w, hh), { stepWidth: sw, rowHeight: rh } = s, group = s.bar === 6 ? 3 : s.bar % 4 === 0 ? 4 : s.bar;
    s.drums.forEach((d, r) => {
      if (r % 2) { g.fillStyle = 'rgba(239,230,216,.02)'; g.fillRect(0, r * rh, w, rh); }
      for (let k = 0; k < total(); k++) {
        const own = k < bars.length * s.bar, on = has(k, d.sign), x = k * sw + 2, y = r * rh + 3, a = k % s.bar === 0 ? 1 : k % s.bar % group ? 0.68 : 0.86;
        g.fillStyle = on ? veil(s.colour, (own ? 1 : 0.5) * a) : `rgba(239,230,216,${(k % s.bar % group === 0 ? 0.095 : 0.05) * (own ? 1 : 0.55)})`;
        g.beginPath(); g.roundRect ? g.roundRect(x, y, sw - 4, rh - 6, 3) : g.rect(x, y, sw - 4, rh - 6); g.fill();
      }
    });
    for (let b = 1; b < s.bars; b++) { g.fillStyle = b % bars.length ? 'rgba(239,230,216,.2)' : 'rgba(239,230,216,.38)'; g.fillRect(Math.round(b * s.bar * sw), 0, 1, hh); }
    if (at && document.activeElement === canvas) { g.strokeStyle = '#fff7e8'; g.lineWidth = 2; g.strokeRect(at.k * sw + 1, at.r * rh + 2, sw - 2, rh - 4); }
  }
  const redraw = perFrame(draw), place = (e) => { const r = canvas.getBoundingClientRect(); return { k: clamp(Math.floor((e.clientX - r.left) / s.stepWidth), 0, total() - 1), r: clamp(Math.floor((e.clientY - r.top) / s.rowHeight), 0, s.drums.length - 1) }; };
  const fingers = new Map(); let pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, e);
    if (fingers.size === 2) { if (drag) { bars = drag.before; drag = null; } const [a, b] = [...fingers.values()]; pinch = { wide: s.stepWidth, spread: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; redraw(); return; }
    if (fingers.size > 2 || e.button) return;
    canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true });
    const p = place(e), sign = s.drums[p.r].sign, on = !has(p.k, sign);
    drag = { before: bars, on, r: p.r }; at = p; strike(p.k, sign, on); if (on) hooks.audition(s.drums[p.r]); redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, e);
    if (pinch && fingers.size >= 2) { const [a, b] = [...fingers.values()], x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2, box = el.parentElement; hooks.zoomed(clamp(pinch.wide * Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / Math.max(40, pinch.spread), 6, 90)); box.scrollLeft += pinch.x - x; box.scrollTop += pinch.y - y; pinch.x = x; pinch.y = y; return; }
    if (!drag) return;
    const p = place(e), sign = s.drums[drag.r].sign;
    if (has(p.k, sign) !== drag.on) { strike(p.k, sign, drag.on); redraw(); }
  });
  const lift = (e) => { fingers.delete(e.pointerId); if (pinch) { if (!fingers.size) pinch = null; drag = null; return; } if (!drag) return; const d = drag; drag = null; if (e.type === 'pointercancel') { bars = d.before; redraw(); } else hooks.change(joinBars(bars)); };
  canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('focus', redraw); canvas.addEventListener('blur', redraw);
  canvas.addEventListener('keydown', (e) => {
    at ||= { k: 0, r: 0 };
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (d) { e.preventDefault(); at = { k: clamp(at.k + d[0], 0, total() - 1), r: clamp(at.r + d[1], 0, s.drums.length - 1) }; redraw(); } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const { sign } = s.drums[at.r], on = !has(at.k, sign); strike(at.k, sign, on); if (on) hooks.audition(s.drums[at.r]); hooks.change(joinBars(bars)); }
  });
  return {
    el, canvas,
    set(next) {
      s = next; if (!drag) bars = splitBars(next.text);
      canvas.setAttribute('aria-label', next.title); el.style.setProperty('--c', next.colour);
      labels.replaceChildren(...next.drums.map((d) => h('button', { type: 'button', style: { height: `${next.rowHeight}px` }, onclick: () => hooks.audition(d), title: d.name }, h('b', {}, d.name), h('i', {}, d.sign))));
      draw();
    },
    get bars() { return bars; }, centre: () => 0, needle(x) { needle.hidden = x === null; if (x !== null) needle.style.transform = `translateX(${x * s.stepWidth}px)`; },
  };
}
