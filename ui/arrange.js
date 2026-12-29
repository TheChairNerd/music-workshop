// The whole song at a glance: columns are the form, rows are the layers, every block shows its notes. Tap a block and the layer plays or rests there.
import { layersOf, byEntry, stepsOf, layerState, mixOf, resolve } from '../core/layers.js';
import { splitChords } from '../core/notation.js';
import { chordName, chordNumber } from '../core/theory.js';
import { h, set, icon, refill, clock, clamp, perFrame } from './dom.js';
import { slider, dial, popover, choose, closePopover, short, toast } from './widgets.js';
import { notesOf, drawBlock } from './draw.js';
import { colourOf, veil } from './colour.js';
import { t, nameOf } from './words.js';

const GAP = 3;

export function createArrange(app) {
  const { engine, workspace } = app, instrument = workspace.instrument;
  let doc = null, order = [], layers = [], steps = [], notes = new Map(), zoom = 0, pps = 10, selected = null, drawn = new Map(), tapped = null;

  const heads = h('div.heads'), ruler = h('div.ruler', { role: 'slider', tabIndex: 0, 'aria-label': t('position'), 'aria-valuemin': 0 }), corner = h('div.corner'), side = h('div.side'), rows = h('div.rows'), loopMark = h('div.loop-mark', { hidden: true }), needleTop = h('div.needle.of-ruler'), needle = h('div.needle');
  const top = h('div.columns', {}, heads, ruler, loopMark, needleTop), field = h('div.lanes', {}, rows, needle), el = h('div.arrange', { 'aria-label': t('arrangement') }, corner, top, side, field);
  const headOf = new Map(), blocks = new Map();
  const inst = (layer) => instrument(resolve(doc, layer.i)), look = (layer) => { const i = inst(layer); return colourOf(resolve(doc, layer.i), i?.family || (layer.kinds.includes('d') ? 'drums' : 'synth')); };
  const labelOf = (layer) => { const i = inst(layer); return i ? nameOf(i) : resolve(doc, layer.i); };
  const act = (edits, label, merge) => { try { app.song.edit(edits, label, merge); return true; } catch (e) { toast(e.message, { bad: true }); return false; } };

  // ── Rows ──
  function head(layer) {
    const id = layer.id, colour = look(layer), m = mixOf(doc, id, inst(layer));
    const mute = h('button.key', { type: 'button', 'aria-label': t('mute'), title: t('mute'), onclick: () => act({ op: 'set_layer_mix', layer: id, mute: !mixOf(doc, id, null).mute }, t('mute')) }, 'M');
    const solo = h('button.key', { type: 'button', 'aria-label': t('solo'), title: t('solo'), onclick: () => engine.setSolo(id, !engine.solo.has(id)) }, 'S');
    const level = slider({ label: t('level'), min: 0, max: 1.6, value: m.level, start: 1, compact: true, text: (v) => short(v), oninput: (v) => act({ op: 'set_layer_mix', layer: id, level: v }, t('level'), `level ${id}`) });
    const pan = dial({ label: t('pan'), min: -1, max: 1, value: m.pan, start: inst(layer)?.play.pan ?? 0, text: placeText, oninput: (v) => act({ op: 'set_layer_mix', layer: id, pan: v }, t('pan'), `pan ${id}`) });
    const wet = dial({ label: t('echo'), min: 0, max: 1.2, value: m.wet, start: inst(layer)?.play.wet ?? 0.3, oninput: (v) => act({ op: 'set_layer_mix', layer: id, wet: v }, t('echo'), `wet ${id}`) });
    const name = h('button.who', { type: 'button', onclick: () => sheet(layer.id, name) }, h('span.badge', {}, icon(inst(layer)?.family || 'warn', 20)), h('span.names', {}, h('b'), h('small')));
    const meter = h('i.meter');
    level.el.append(meter);
    const row = h('div.head', { data: { layer: id } }, name, mute, solo, level.el, pan.el, wet.el);
    row.style.setProperty('--c', colour);
    return { row, mute, solo, level, pan, wet, name, meter, shown: 0 };
  }
  const placeText = (v) => (Math.abs(v) < 0.02 ? t('middle') : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? t('left') : t('right')}`);
  function freshHead(layer) {
    const hd = headOf.get(layer.id), i = inst(layer), m = mixOf(doc, layer.id, i), label = labelOf(layer), [b, small] = hd.name.querySelectorAll('b, small');
    b.textContent = label; small.textContent = i ? layer.tag : t('unknownInstrument'); hd.row.classList.toggle('unknown', !i);
    hd.row.style.setProperty('--c', look(layer));
    if (hd.family !== i?.family) { hd.family = i?.family; refill(hd.name.querySelector('.badge'), icon(i?.family || 'warn', 20)); }
    hd.name.title = `${label} · ${layer.tag}`;
    hd.level.set(m.level); hd.pan.set(m.pan); hd.wet.set(m.wet);
    hd.mute.setAttribute('aria-pressed', String(m.mute));
    freshSolo();
  }
  function freshSolo() {
    for (const [id, hd] of headOf) {
      const on = engine.solo.size ? engine.solo.has(id) : hd.mute.getAttribute('aria-pressed') !== 'true';
      hd.solo.setAttribute('aria-pressed', String(engine.solo.has(id))); hd.row.classList.toggle('silent', !on);
      rows.querySelector(`[data-row="${CSS.escape(id)}"]`)?.classList.toggle('silent', !on);
    }
  }
  /** Everything about one layer, for narrow screens and for changing the instrument. */
  function sheet(id, anchor) {
    const layer = layers.find((l) => l.id === id), i = inst(layer), m = mixOf(doc, id, i), kit = layer.kinds.includes('d'), families = new Map();
    for (const x of workspace.instruments.values()) if (!!x.drums === kit) { if (!families.has(x.family)) families.set(x.family, []); families.get(x.family).push([x.id, nameOf(x)]); }
    const change = (key) => (v) => act({ op: 'set_layer_mix', layer: id, [key]: v }, t(key === 'wet' ? 'echo' : key), `${key} ${id}`);
    const list = [...families].map(([f, options]) => ({ group: t(`family.${f}`), options })); if (!i) list.unshift([layer.i, layer.i]);
    const box = h('div.layer-sheet', {}, h('header', {}, h('span.badge', {}, icon(i?.family || 'warn', 24)), h('div', {}, h('b', {}, labelOf(layer)), h('small', {}, layer.tag))),
      h('div.pair', {}, h('button.wide-key', { type: 'button', 'aria-pressed': String(m.mute), onclick: (e) => { const on = !mixOf(doc, id, null).mute; act({ op: 'set_layer_mix', layer: id, mute: on }, t('mute')); e.currentTarget.setAttribute('aria-pressed', String(on)); } }, t('mute')), h('button.wide-key', { type: 'button', 'aria-pressed': String(engine.solo.has(id)), onclick: (e) => { engine.setSolo(id, !engine.solo.has(id)); e.currentTarget.setAttribute('aria-pressed', String(engine.solo.has(id))); } }, t('solo'))),
      h('label.field', {}, h('span', {}, t('instrumentOf')), choose(t('instrumentOf'), list, i ? resolve(doc, layer.i) : layer.i, (v) => { closePopover(); act({ op: 'set_instrument', layer: id, i: v }, t('instrumentOf')); })),
      slider({ label: t('level'), min: 0, max: 1.6, value: m.level, start: 1, oninput: change('level') }).el, slider({ label: t('pan'), min: -1, max: 1, value: m.pan, start: i?.play.pan ?? 0, text: placeText, oninput: change('pan') }).el, slider({ label: t('echo'), min: 0, max: 1.2, value: m.wet, start: i?.play.wet ?? 0.3, oninput: change('wet') }).el,
      h('footer', {}, h('button.plain', { type: 'button', onclick: () => { closePopover(); act({ op: 'set_layer_mix', layer: id, level: null, pan: null, wet: null, mute: null }, t('resetMix')); } }, t('resetMix')), i ? h('button.plain', { type: 'button', onclick: () => { closePopover(); app.go('instruments', resolve(doc, layer.i)); } }, icon('right', 18), t('instruments')) : null));
    box.style.setProperty('--c', look(layer));
    popover(anchor, box, { label: labelOf(layer) });
  }

  // ── Blocks ──
  const keyOf = (id, n) => `${id}@${n}`;
  function block(layer, step) {
    const key = keyOf(layer.id, step.index), face = h('canvas'), press = h('button.press', { type: 'button', data: { layer: layer.id, step: step.index } }, face), pen = h('button.pen', { type: 'button', tabIndex: -1, title: t('editNotes'), 'aria-label': t('editNotes'), onclick: () => edit(layer.id, step.index) }, icon('pencil', 18));
    press.addEventListener('click', () => tap(layer.id, step.index));
    press.addEventListener('keydown', (e) => { const d = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key]; if (d) { e.preventDefault(); const r = layers.findIndex((l) => l.id === layer.id) + d[0], c = step.index + d[1], next = layers[r] && blocks.get(keyOf(layers[r].id, c)); next?.press.focus(); } else if (e.key === 'e') edit(layer.id, step.index); });
    const box = h('div.block', {}, press, pen);
    return { key, box, press, pen, face };
  }
  /** One tap switches; a second one right after it takes that back and opens the notes. */
  function tap(id, n) {
    const layer = layers.find((l) => l.id === id), step = steps[n], state = layerState(layer, step), now = performance.now();
    if (state === 'none') { select(n); app.editSection(step.section, { create: layer }); return; }
    if (tapped && tapped.key === keyOf(id, n) && now - tapped.at < 420) { tapped = null; app.song.undo(); edit(id, n); return; }
    select(n);
    if (act({ op: 'set_layer_on', step: n, layer: id, on: state === 'off' }, t(state === 'off' ? 'playsHere' : 'restsHere', { x: labelOf(layer), n: n + 1 }))) tapped = { key: keyOf(id, n), at: now };
  }
  function edit(id, n) { select(n); const layer = layers.find((l) => l.id === id); app.editSection(steps[n].section, layer?.sections[steps[n].section] ? { part: layer.sections[steps[n].section][0] } : { create: layer }); }
  function select(n) { selected = n === null || !steps.length ? null : clamp(n, 0, steps.length - 1); for (const b of heads.children) b.setAttribute('aria-pressed', String(+b.dataset.step === selected)); for (const [, b] of blocks) b.box.classList.toggle('in-step', b.step === selected); app.selected(selected); }

  // ── Drawing everything ──
  function measure() {
    const width = el.clientWidth - side.offsetWidth - 10, whole = steps.length ? steps.at(-1).at + steps.at(-1).seconds : 1;
    const shortest = Math.min(...steps.map((s) => s.seconds)), finger = matchMedia('(pointer: coarse)').matches || width < 420 ? 42 / shortest : 0, fit = Math.max(2, width / whole, Math.min(finger, 40));      // a finger needs room
    pps = zoom ? Math.max(fit, zoom) : fit;
    if (zoom && zoom <= fit) zoom = 0;
    return whole * pps;
  }
  function update(next, { fresh = false } = {}) {
    const other = !doc || next.id !== doc.id || fresh, before = doc;
    doc = next; steps = stepsOf(doc);
    const all = layersOf(doc);
    if (other) { order = byEntry(doc, all).map((l) => l.id); selected = null; zoom = 0; el.scrollTo(0, 0); }
    else for (const l of all) if (!order.includes(l.id)) { const old = before && layersOf(before).find((x) => x.tag === l.tag || x.i === l.i), at = old ? order.indexOf(old.id) : -1; if (at >= 0 && !all.some((x) => x.id === old.id)) order[at] = l.id; else order.splice(at < 0 ? order.length : at + 1, 0, l.id); }
    layers = order.map((id) => all.find((l) => l.id === id)).filter(Boolean);
    notes = notesOf(doc, layers, instrument);
    if (selected !== null && selected >= steps.length) selected = steps.length - 1;
    build();
  }
  /** Rows grow into the room there is. */
  function stretch() { el.style.removeProperty('--row'); const least = parseFloat(getComputedStyle(el).getPropertyValue('--row')) || 52, room = (el.clientHeight - top.offsetHeight - 2) / Math.max(1, layers.length); el.style.setProperty('--row', `${Math.floor(clamp(room, least, 76))}px`); }
  function build() {
    stretch();
    // names and controls on the left
    for (const [id, hd] of headOf) if (!layers.some((l) => l.id === id)) { hd.row.remove(); headOf.delete(id); }
    layers.forEach((layer, n) => { if (!headOf.has(layer.id)) headOf.set(layer.id, head(layer)); const { row } = headOf.get(layer.id); if (side.children[n] !== row) side.insertBefore(row, side.children[n] || null); freshHead(layer); });
    // steps on top
    const total = measure(), focused = heads.contains(document.activeElement) ? document.activeElement.dataset.step : null;
    set(field, { style: { width: `${total}px` } }); set(top, { style: { width: `${total}px` } });
    heads.replaceChildren(...steps.map((s) => h(`button.step${s.seconds * pps < 62 ? '.tight' : ''}`, { type: 'button', data: { step: s.index }, 'aria-pressed': String(s.index === selected), 'aria-label': `${t('stepOf', { n: s.index + 1, m: steps.length })}, ${t('sectionX', { x: s.section })}, ${clock(s.at)}`, style: { left: `${s.at * pps}px`, width: `${s.seconds * pps - GAP}px` }, onclick: () => { select(s.index); engine.seek(s.at); }, ondblclick: () => app.editSection(s.section, {}) }, h('b', {}, s.section), h('small', {}, clock(s.at)))));
    if (focused !== null) heads.children[focused]?.focus({ preventScroll: true });
    drawRuler(total);
    // blocks
    const alive = new Set();
    layers.forEach((layer, n) => {
      let row = [...rows.children].find((r) => r.dataset.row === layer.id);
      if (!row) row = h('div.row', { data: { row: layer.id } });
      if (rows.children[n] !== row) rows.insertBefore(row, rows.children[n] || null);
      const colour = look(layer);
      row.style.setProperty('--c', colour); row.style.setProperty('--fill', veil(colour, 0.17)); row.style.setProperty('--edge', veil(colour, 0.42));
      for (const s of steps) {
        const key = keyOf(layer.id, s.index); alive.add(key);
        if (!blocks.has(key)) { const b = block(layer, s); blocks.set(key, b); row.append(b.box); }
        const b = blocks.get(key), state = layerState(layer, s), wide = Math.max(3, s.seconds * pps - GAP), text = t(state === 'none' ? 'writeHere' : state === 'on' ? 'playsHere' : 'restsHere', { x: labelOf(layer), n: s.index + 1, s: s.section });
        b.step = s.index;
        b.box.className = `block ${state}${s.index === selected ? ' in-step' : ''}${wide < 96 ? ' narrow' : ''}`; set(b.box, { style: { left: `${s.at * pps}px`, width: `${wide}px` } });
        b.press.setAttribute('aria-pressed', String(state === 'on')); b.press.setAttribute('aria-label', text); b.press.title = text;
        b.layer = layer; b.state = state; b.wide = wide; b.colour = colour;
      }
    });
    for (const r of [...rows.children]) if (!layers.some((l) => l.id === r.dataset.row)) r.remove();
    for (const [key, b] of blocks) if (!alive.has(key)) { b.box.remove(); blocks.delete(key); drawn.delete(key); }
    freshSolo(); paintBlocks(); markLoop(); tick();
  }
  function paintBlocks() {
    const high = rows.firstElementChild?.clientHeight - 6 || 44;
    for (const [key, b] of blocks) {
      if (b.state === 'none') { if (drawn.get(key) !== 'none') { drawn.set(key, 'none'); b.face.hidden = true; } continue; }
      b.face.hidden = false;
      const data = notes.get(`${b.layer.id}@${steps[b.step].section}`), span = notes.get(b.layer.id), mark = [b.wide | 0, high, b.state, b.colour, span.low, span.high, span.loud, span.drums, data.notes.map((n) => `${n.at},${n.len},${n.m ?? n.skin},${n.v.toFixed(2)}`)].join('|');
      if (drawn.get(key) === mark) continue;
      drawn.set(key, mark);
      drawBlock(b.face, { width: b.wide, height: high, notes: data.notes, steps: data.steps, span, colour: b.colour, on: b.state === 'on', bar: doc.bar });
    }
  }
  function drawRuler(total) {
    const parts = [], every = [1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 54) || 60, whole = total / pps;
    const wide = doc.bar * doc.step * pps, ways = [(r) => chordName(doc.mode, doc.key, r), (r) => chordNumber(doc.mode, r), String];
    const all = steps.flatMap((s) => splitChords(doc.sections[s.section]?.chords || '').flatMap((c, b) => c.map((r, half) => ({ r, x: s.at * pps + (b + half / c.length) * wide, room: wide / c.length }))));
    const way = ways.find((f) => all.every(({ r, room }) => f(r).length * 6.8 + (f === String ? 2 : 8) <= room));      // names, numerals or plain numbers: whatever fits everywhere
    if (way) for (const { r, x } of all) parts.push(h('span.chord', { style: { left: `${x}px` } }, way(r)));
    for (let x = 0; x < whole - every * 0.4; x += every) parts.push(h('span.time', { style: { left: `${x * pps}px` } }, clock(x)));
    refill(ruler, parts);
  }
  function markLoop() { const l = engine.loop; loopMark.hidden = !l || engine.song?.id !== doc?.id; if (l) set(loopMark, { style: { left: `${l.from * pps}px`, width: `${(l.to - l.from) * pps - GAP}px` } }); }

  /** Shows which row the editor is working on. */
  function mark(id) {
    for (const [other, hd] of headOf) hd.row.classList.toggle('current', other === id);
    const row = headOf.get(id)?.row; if (!row || !el.clientHeight) return;
    const above = top.offsetHeight, y = row.offsetTop, high = row.offsetHeight;
    if (y < el.scrollTop) el.scrollTop = y; else if (y + high > el.scrollTop + el.clientHeight - above) el.scrollTop = y + high - el.clientHeight + above;
  }

  // ── Moving ──
  function tick() {
    if (!doc || engine.song?.id !== doc.id) return;
    const x = engine.position() * pps;
    needle.style.transform = needleTop.style.transform = `translateX(${x}px)`;
    ruler.setAttribute('aria-valuenow', Math.round(engine.position())); ruler.setAttribute('aria-valuetext', clock(engine.position())); ruler.setAttribute('aria-valuemax', Math.round(engine.seconds));
    if (engine.playing && zoom && !fingers) { const view = el.clientWidth - side.offsetWidth, at = x - el.scrollLeft; if (at > view * 0.86 || at < 0) el.scrollLeft = Math.max(0, x - view * 0.12); }
    for (const [id, hd] of headOf) { const now = engine.playing ? Math.min(1, engine.levelOf(id) * 2.4) : 0; hd.shown = Math.max(now, hd.shown * 0.86); hd.meter.style.setProperty('--m', hd.shown < 0.004 ? 0 : hd.shown.toFixed(3)); }
  }
  let scrub = false;
  const toTime = (e) => (e.clientX - ruler.getBoundingClientRect().left) / pps;
  ruler.addEventListener('pointerdown', (e) => { if (e.button) return; scrub = true; ruler.setPointerCapture(e.pointerId); engine.seek(toTime(e)); });
  ruler.addEventListener('pointermove', (e) => { if (scrub) engine.seek(toTime(e)); });
  for (const k of ['pointerup', 'pointercancel']) ruler.addEventListener(k, () => { scrub = false; });
  ruler.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); engine.seek(engine.position() + d * doc.step * doc.bar); } });

  // zoom: the wheel with Ctrl, two fingers, the buttons
  function zoomTo(next, atX = (el.clientWidth - side.offsetWidth) / 2) {
    const time = (el.scrollLeft + atX) / pps;
    zoom = clamp(next, 1, 240); build();
    el.scrollLeft = time * pps - atX;
  }
  el.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoomTo(pps * Math.exp(-e.deltaY * 0.004), e.clientX - side.getBoundingClientRect().right); }, { passive: false });
  let fingers = null;
  const spread = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY), centre = (e) => (e.touches[0].clientX + e.touches[1].clientX) / 2;
  el.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { e.preventDefault(); fingers = { spread: spread(e), pps, x: centre(e) }; } }, { passive: false });
  el.addEventListener('touchmove', (e) => { if (fingers && e.touches.length === 2) { e.preventDefault(); const x = centre(e); zoomTo(fingers.pps * spread(e) / Math.max(30, fingers.spread), x - side.getBoundingClientRect().right); el.scrollLeft += fingers.x - x; fingers.x = x; } }, { passive: false });
  for (const k of ['touchend', 'touchcancel']) el.addEventListener(k, (e) => { if (e.touches.length < 2) fingers = null; });

  const resized = new ResizeObserver(perFrame(() => { if (doc && el.clientWidth) build(); }));
  resized.observe(el);
  const off = [engine.on('solo', freshSolo), engine.on('loop', markLoop), engine.on('moved', tick), workspace.on('library', () => { if (doc) update(doc); }), workspace.on('instrument', () => { if (doc) update(doc); })];
  return {
    el, update, tick, select, edit, mark, get selected() { return selected; }, get steps() { return steps; }, get layers() { return layers; }, labelOf, look,
    zoomIn: () => zoomTo(pps * 1.5), zoomOut: () => zoomTo(pps / 1.5), fit() { zoom = 0; build(); el.scrollLeft = 0; },
    end() { resized.disconnect(); off.forEach((f) => f()); },
  };
}
