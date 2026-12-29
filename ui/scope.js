// Pictures of a sound: its wave from beginning to end, and its spectrum on a musical scale.
import { spectrum } from '../core/dsp.js';
import { h, paint, perFrame } from './dom.js';
import { veil } from './colour.js';
import { t } from './words.js';

/** Highest and lowest value under every pixel. */
export function outline(data, width, from = 0, to = data.length) {
  const out = new Float32Array(width * 2), step = (to - from) / width;
  for (let x = 0; x < width; x++) { let low = 1, high = -1; const a = Math.floor(from + x * step), b = Math.max(a + 1, Math.floor(from + (x + 1) * step)), skip = Math.max(1, Math.floor((b - a) / 60)); for (let i = a; i < b; i += skip) { const v = data[i] || 0; if (v < low) low = v; if (v > high) high = v; } out[2 * x] = Math.min(low, high); out[2 * x + 1] = Math.max(low, high); }
  return out;
}
export function drawWave(g, lines, width, height, colour) {
  const middle = height / 2, tall = height / 2 - 3; let top = 0.05; for (const v of lines) top = Math.max(top, Math.abs(v));
  g.fillStyle = 'rgba(239,230,216,.10)'; g.fillRect(0, middle, width, 1); g.fillStyle = colour;
  for (let x = 0; x < width; x++) { const a = middle - lines[2 * x + 1] / top * tall, b = middle - lines[2 * x] / top * tall; g.fillRect(x, a, 1, Math.max(1, b - a)); }
}

export function createScope() {
  const wave = h('canvas'), tones = h('canvas'), el = h('div.scopes', {}, h('figure', {}, h('figcaption', {}, t('wave')), wave), h('figure', {}, h('figcaption', {}, t('spectrum')), tones));
  let mine = null, other = null;
  const BARS = 96, LOW = 40, HIGH = 14000;
  function draw() {
    const w = wave.parentNode.clientWidth, a = 84, b = 104; if (!w) return;
    const g = paint(wave, w, a), f = paint(tones, w, b);
    if (mine) drawWave(g, outline(mine.data, w), w, a, mine.colour);
    f.font = '500 10px "IBM Plex Sans", sans-serif'; f.textAlign = 'center';
    for (const hz of [100, 1000, 10000]) { const x = Math.log(hz / LOW) / Math.log(HIGH / LOW) * w; f.fillStyle = 'rgba(239,230,216,.10)'; f.fillRect(Math.round(x), 0, 1, b - 15); f.fillStyle = 'rgba(179,166,146,.9)'; f.fillText(hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`, Math.min(x, w - 20), b - 3); }
    const tall = b - 18, step = w / BARS, high = (db, top) => Math.max(0, Math.min(1, (db - top + 72) / 72)) * tall;
    if (mine) { const top = Math.max(...mine.bars); f.fillStyle = veil(mine.colour, 0.85); mine.bars.forEach((db, i) => { const y = high(db, top); f.fillRect(i * step + 0.5, tall - y, Math.max(1, step - 1), y); }); }
    if (other) { const top = Math.max(...other.bars); f.strokeStyle = '#fff3dc'; f.lineWidth = 1.5; f.beginPath(); other.bars.forEach((db, i) => { const y = tall - high(db, top); if (i) f.lineTo((i + 0.5) * step, y); else f.moveTo(step / 2, y); }); f.stroke(); }
  }
  const measure = (s) => (s?.data?.length ? { ...s, bars: spectrum(s.data, s.rate, { from: Math.min(s.data.length >> 2, Math.round(0.08 * s.rate)), size: 8192, bars: BARS, low: LOW, high: HIGH }) } : null);
  const sized = new ResizeObserver(perFrame(draw)); sized.observe(el);
  return { el, mine(s) { mine = measure(s); draw(); }, other(s) { other = measure(s); draw(); }, end: () => sized.disconnect() };
}
