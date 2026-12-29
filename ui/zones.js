// Recordings: the wave with handles for beginning, end and loop, and the zones laid out over the keys.
import { h, icon, iconButton, paint, refill, clamp, perFrame } from './dom.js';
import { slider, stepper, toast, segments } from './widgets.js';
import { outline, drawWave } from './scope.js';
import { sampleNew } from './newinstrument.js';
import { veil } from './colour.js';
import { noteName } from '../core/theory.js';
import { writeWav } from '../core/wav.js';
import { decodeSample } from '../core/bank.js';
import { t } from './words.js';

const HANDLES = ['start', 'end', 'loopStart', 'loopEnd'];

/** The wave with its handles. hooks: { change({ from, to, loop }, done) } in seconds of the whole recording. */
export function createWave(hooks) {
  const canvas = h('canvas'), needle = h('div.needle', { hidden: true }), box = h('div.wave-box', {}, canvas, needle), handles = new Map(HANDLES.map((k) => [k, h(`button.handle.${k}`, { type: 'button', role: 'slider', 'aria-label': `${t(k.startsWith('loop') ? 'loop' : 'trim')}: ${t(/start/i.test(k) ? 'start' : 'end')}` })]));
  box.append(...handles.values());
  let data = null, rate = 44100, cut = null, view = [0, 1], colour = '#ccc', lines = null, mark = '';
  const total = () => data.length / rate, xOf = (s) => (s - view[0]) / (view[1] - view[0]) * box.clientWidth, sOf = (x) => view[0] + x / box.clientWidth * (view[1] - view[0]);
  const values = () => ({ start: cut.from, end: cut.to, loopStart: cut.loop?.[0], loopEnd: cut.loop?.[1] });
  function draw() {
    if (!data || !box.clientWidth) return;
    const w = box.clientWidth, high = box.clientHeight, g = paint(canvas, w, high), id = `${w}|${view}|${data.length}`;
    if (mark !== id) { mark = id; lines = outline(data, w, view[0] * rate, view[1] * rate); }
    drawWave(g, lines, w, high, colour);
    g.fillStyle = 'rgba(20,16,12,.68)'; g.fillRect(0, 0, xOf(cut.from), high); g.fillRect(xOf(cut.to), 0, w - xOf(cut.to), high);
    if (cut.loop) { g.fillStyle = 'rgba(255,243,220,.10)'; g.fillRect(xOf(cut.loop[0]), 0, xOf(cut.loop[1]) - xOf(cut.loop[0]), high); }
    const v = values(); for (const [k, el] of handles) { el.hidden = v[k] === undefined; if (!el.hidden) { el.style.transform = `translateX(${clamp(xOf(v[k]), 0, w)}px)`; el.setAttribute('aria-valuetext', `${v[k].toFixed(3)} s`); el.setAttribute('aria-valuenow', v[k].toFixed(3)); } }
  }
  function move(k, s, done) {
    const c = { ...cut, loop: cut.loop && [...cut.loop] };
    if (k === 'start') { c.from = clamp(s, 0, (c.loop ? c.loop[0] : c.to) - 0.01); } else if (k === 'end') c.to = clamp(s, (c.loop ? c.loop[1] : c.from) + (c.loop ? 0 : 0.01), total()); else if (k === 'loopStart') c.loop[0] = clamp(s, c.from, c.loop[1] - 0.02); else c.loop[1] = clamp(s, c.loop[0] + 0.02, c.to);
    cut = c; draw(); hooks.change(cut, done);
  }
  for (const [k, el] of handles) {
    let grip = null;
    el.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId); grip = { x: e.clientX, s: values()[k] }; });
    el.addEventListener('pointermove', (e) => { if (grip) move(k, grip.s + (e.clientX - grip.x) / box.clientWidth * (view[1] - view[0]), false); });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { if (grip) { grip = null; hooks.change(cut, true); } });
    el.addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); move(k, values()[k] + d * (e.shiftKey ? 0.05 : 0.005), true); } });
  }
  box.addEventListener('wheel', (e) => { if (!data || (!e.ctrlKey && !e.metaKey)) return; e.preventDefault(); const at = sOf(e.clientX - box.getBoundingClientRect().left), f = Math.exp(e.deltaY * 0.003), span = clamp((view[1] - view[0]) * f, 0.05, total()), a = clamp(at - (at - view[0]) * span / (view[1] - view[0]), 0, total() - span); view = [a, a + span]; draw(); }, { passive: false });
  const sized = new ResizeObserver(perFrame(draw)); sized.observe(box);
  return {
    el: box, draw, get cut() { return cut; },
    set(sound, next, tint) { const other = sound.data !== data; data = sound.data; rate = sound.rate; cut = next; colour = tint; if (other) { view = [0, total()]; mark = ''; } draw(); },
    /** Shows the cut and a little around it, or all of the recording. */
    look(near) { const air = near ? Math.max(0.05, (cut.to - cut.from) * 0.12) : total(); view = [Math.max(0, cut.from - air), Math.min(total(), cut.to + air)]; draw(); },
    needle(s) { needle.hidden = s === null; if (s !== null) needle.style.transform = `translateX(${xOf(s)}px)`; }, end: () => sized.disconnect(),
  };
}

/** The zones of an instrument, or one drum of a kit. app: the page; hooks: { change(list, label, merge) } */
export function createZones(app, hooks) {
  const { engine } = app, strip = h('div.zone-strip', { role: 'tablist', 'aria-label': t('zones') }), tools = h('div.zone-tools'), wave = createWave({ change: moved }), el = h('div.zones', {}, strip, wave.el, tools);
  let list = [], chosen = 0, colour = '#ccc', reach = [36, 84], drum = false, playing = null, sound = null, near = true, id = '', shown = '';
  const sounds = new Map();
  async function soundOf(file) { if (!sounds.has(file)) sounds.set(file, engine.sampleBytes(file).then(decodeSample)); return sounds.get(file); }
  const zone = () => list[chosen], cutOf = (z) => { const from = z.at ?? 0, to = z.length ? Math.min(from + z.length, sound.data.length / sound.rate) : sound.data.length / sound.rate; return { from, to, loop: z.loop ? z.loop.map((x) => from + x) : null }; };
  const round = (x) => Math.round(x * 10000) / 10000;
  function change(more, label, merge = '') { const next = list.map((z, n) => { if (n !== chosen) return z; const y = { ...z, ...more }; for (const k of Object.keys(y)) if (y[k] === null) delete y[k]; return y; }); hooks.change(next, label, merge); }
  function moved(cut, done) { change({ at: round(cut.from), length: round(cut.to - cut.from), loop: cut.loop ? cut.loop.map((x) => round(Math.max(0, x - cut.from))) : null }, t('trim'), `trim ${chosen}`); if (done) near = true; }
  const piece = () => { const c = cutOf(zone()), { data, rate } = sound; return { data: data.slice(Math.round(c.from * rate), Math.round(c.to * rate)), rate }; };
  async function listen() { if (playing) { playing.stop(); playing = null; return; } const c = cutOf(zone()); playing = await engine.playData(sound.data, sound.rate, c.from, c.to, c.loop); buttons(); }
  async function findNote() { const p = await engine.work('pitch', piece()); if (!p) { toast(t('noPitch'), { bad: true }); return; } change({ note: Math.round(p.midi * 100) / 100 }, t('findNote')); toast(`${t('noteHeard')}: ${noteName(p.note)} ${p.cents > 0 ? '+' : ''}${p.cents}`); }
  async function loopOn(on) {
    if (!on) { change({ loop: null }, t('loopOff')); return; }
    const found = await engine.work('loop', piece()); if (!found) { toast(t('noLoop'), { bad: true }); buttons(); return; }
    const file = await app.source.putSample(`${app.instrument.id}-${Math.round(zone().note)}-loop.wav`, writeWav([found.data], sound.rate));
    change({ file, at: 0, length: round(found.data.length / sound.rate), loop: found.loop.map(round) }, t('findLoop'));
  }
  function buttons() {
    const z = zone(); if (!z) { tools.replaceChildren(); return; }
    refill(tools, drum ? null : h('button.plain.listen', { type: 'button', onclick: listen }, icon(playing ? 'stop' : 'play', 20), h('span', {}, t('listen'))),
      drum ? null : h('div.field.inline', {}, h('span', {}, t('rootNote')), stepper(t('rootNote'), z.note, 0, 127, (v) => change({ note: v }, t('rootNote'), `note ${chosen}`), (v) => { const n = Math.round(v), c = Math.round((v - n) * 100); return `${noteName(n)}${c ? ` ${c > 0 ? '+' : ''}${c}` : ''}`; })),
      drum ? null : h('button.plain', { type: 'button', onclick: findNote }, icon('search', 18), h('span', {}, t('findNote'))),
      drum ? null : segments(t('loop'), [['on', t('loop'), 'loop'], ['off', t('loopOff')]], z.loop ? 'on' : 'off', (v) => loopOn(v === 'on')).el,
      drum ? null : slider({ label: t('level'), min: 0, max: 4, value: z.gain ?? 1, start: 1, compact: true, oninput: (v) => change({ gain: v === 1 ? null : v }, t('level'), `gain ${chosen}`) }).el,
      h('button.plain', { type: 'button', 'aria-pressed': String(near), onclick: () => { near = !near; wave.look(near); buttons(); } }, icon('fit', 18), h('span', {}, t('fit'))),
      drum ? null : h('button.plain', { type: 'button', onclick: async () => { const more = await sampleNew(app, null, app.instrument.doc); if (more?.length) hooks.change([...list.filter((z) => !more.some((m) => Math.round(m.note) === Math.round(z.note))), ...more].sort((a, b) => a.note - b.note), t('addRecording')); } }, icon('plus', 18), h('span', {}, t('addRecording'))),
      drum || list.length < 2 ? null : iconButton('trash', t('removeZone'), () => { const next = list.filter((_, n) => n !== chosen); chosen = Math.max(0, chosen - 1); hooks.change(next, t('removeZone')); }));
  }
  function drawStrip() {
    strip.hidden = drum; if (drum) return;
    const [low, high] = [Math.min(reach[0], ...list.map((z) => z.note)) - 1, Math.max(reach[1], ...list.map((z) => z.note)) + 1], x = (m) => (m - low) / (high - low) * 100;
    refill(strip, list.map((z, n) => { const a = n ? (list[n - 1].note + z.note) / 2 : low, b = n < list.length - 1 ? (z.note + list[n + 1].note) / 2 : high, el_ = h('button.zone', { type: 'button', role: 'tab', 'aria-selected': String(n === chosen), style: { left: `${x(a)}%`, width: `calc(${x(b) - x(a)}% - 2px)` }, title: `${noteName(Math.round(a))} – ${noteName(Math.round(b))}`, onclick: () => { chosen = n; show(); engine.touch(app.instrument.id, Math.round(z.note), 0.7, 'zone').then((off) => setTimeout(off, 700)); } }, h('i', { style: { left: `${(z.note - a) / (b - a) * 100}%` } }), h('b', {}, noteName(Math.round(z.note)))); el_.style.background = veil(colour, n === chosen ? 0.42 : 0.16); return el_; }));
  }
  let asked = 0;
  async function show() {
    drawStrip(); buttons(); const z = zone(); if (!z) return; const mine = ++asked;
    try { const s = await soundOf(z.file); if (mine !== asked) return; const now = `${id}/${chosen}/${z.file}`, other = now !== shown; sound = s; shown = now; wave.set(s, cutOf(z), colour); if (other) wave.look(near); } catch (e) { toast(e.message, { bad: true }); }
  }
  return {
    el, get chosen() { return chosen; },
    set(next) { const fresh = next.id !== id; id = next.id; list = next.list; colour = next.colour; reach = next.reach || [36, 84]; drum = !!next.drum; if (fresh) { chosen = 0; near = true; playing?.stop(); playing = null; } chosen = clamp(chosen, 0, Math.max(0, list.length - 1)); show(); },
    tick() { const at = playing?.position(); if (playing && at === null) { playing = null; wave.needle(null); buttons(); } else if (playing) { const c = wave.cut, x = c.loop && at > c.loop[1] ? c.loop[0] + (at - c.loop[0]) % (c.loop[1] - c.loop[0]) : at; wave.needle(x); } },
    end() { playing?.stop(); wave.end(); },
  };
}
