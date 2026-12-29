// The section editor: one section, its chords, its parts; the chosen part as notes and as text, both always the same.
import { write } from '../core/write.js';
import { degree, degreeOf, chordName, chordNumber, noteName, usesFlats } from '../core/theory.js';
import { splitBars, splitChords, readEvents, writeEvents, kindOf, instrumentOf, barsOf, KINDS } from '../core/notation.js';
import { layerId, resolve, stepsOf } from '../core/layers.js';
import { h, icon, iconButton, refill, clamp, perFrame } from './dom.js';
import { slider, segments, choose, stepper, toggle, popover, closePopover, toast, menu, field } from './widgets.js';
import { createRoll } from './roll.js';
import { createDrumGrid } from './drumgrid.js';
import { writing } from './draw.js';
import { colourOf } from './colour.js';
import { t, nameOf } from './words.js';

const rootOf = (r) => (r > 4 ? r - 7 : r);
const coarse = () => matchMedia('(pointer: coarse)').matches;

export function createSection(app) {
  const { engine, workspace } = app, instrument = workspace.instrument;
  let doc = null, name = '', part = 0, stepWidth = 0, others = true, allDrums = false, typing = false, wanted = true, shape = '';

  const title = h('div.section-tabs', { role: 'tablist', 'aria-label': t('section') }), tabs = h('div.part-tabs', { role: 'tablist', 'aria-label': t('parts') }), settings = h('div.part-settings'), chords = h('div.chord-cells'), scroller = h('div.grid-box'), tools = h('div.note-tools'), text = h('textarea.signs', { spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': t('notation') }), wrong = h('p.wrong', { role: 'alert', hidden: true });
  const loopButton = iconButton('loop', t('loopSection'), () => loopHere()), playButton = iconButton('play', t('play'), () => playHere());
  const nothing = h('button.first-part', { type: 'button', onclick: (e) => createSheet(e.currentTarget) }, icon('plus', 20), t('addPart'));                    // a section without parts
  const el = h('section.editor', { 'aria-label': t('section') }, h('header.editor-head', {}, title, tabs, h('div.group', {}, playButton, loopButton, iconButton('close', t('closeEditor'), () => app.closeSection()))), settings, h('div.grid-frame', {}, scroller, nothing), h('div.editor-foot', {}, tools, h('label.signs-line', {}, h('span', {}, t('notation')), text), wrong));

  const section = () => doc.sections[name], current = () => section()?.parts[part];
  const tint = (p) => { const id = resolve(doc, instrumentOf(p)), i = instrument(id); return colourOf(id, i?.family || (kindOf(p) === 'd' ? 'drums' : 'synth')); };
  const partName = (p) => { const i = instrument(resolve(doc, instrumentOf(p))); return i ? nameOf(i) : instrumentOf(p); };
  function edit(op, label, merge) { try { app.song.edit({ section: name, part, ...op }, label, merge); wrong.hidden = true; text.classList.remove('bad'); return true; } catch (e) { return e; } }
  function must(op, label, merge) { const r = edit(op, label, merge); if (r !== true) toast(r.message, { bad: true }); return r === true; }

  const roll = createRoll({
    change(events) { const p = current(), kind = kindOf(p), count = kind === 'a' ? 1 : barsOf(section()); must({ op: 'update_part', set: { [kind]: writeEvents(events, count, doc.bar) } }, t('editNotes')); },
    toggleTone(k, n) { const p = current(), b = Math.floor(k / doc.bar), c = p.root ? [p.root] : splitChords(section().chords)[b], r = rootOf(c[Math.floor(k % doc.bar / doc.bar * c.length)]), d = n - r + 1; if (d < 1 || d > 21) return; const now = p.p.split(' ').map(Number), next = now.includes(d) ? now.filter((x) => x !== d) : [...now, d].sort((a, z) => a - z); if (next.length) must({ op: 'update_part', set: { p: next.join(' ') } }, t('editNotes')); },
    audition(midi) { app.audition(resolve(doc, instrumentOf(current())), midi); },
    select() { drawTools(); }, zoomed(w) { stepWidth = w; draw(); },
  });
  const grid = createDrumGrid({ change(d) { must({ op: 'update_part', set: { d } }, t('editNotes')); }, audition(drum) { app.audition(resolve(doc, instrumentOf(current())), drum.n); }, zoomed(w) { stepWidth = w; draw(); } });
  const body = h('div.grid-body', {}, h('div.grid-corner'), chords);
  scroller.append(body);

  // ── Text ──
  text.addEventListener('input', () => {
    const p = current(), kind = kindOf(p), value = text.value.replace(/\n/g, ' ').trim();
    if (!value) { say(t('needsNotes')); return; }
    typing = true; const r = edit({ op: 'update_part', set: { [kind]: value } }, t('notation'), `text ${name}${part}`); typing = false;
    if (r !== true) say(r.message.replace(/^sections\.\w+\.parts\[\d+\]\.\w+: /, ''));
  });
  text.addEventListener('blur', () => { if (!wrong.hidden) { wrong.hidden = true; text.classList.remove('bad'); } fillText(true); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } });
  function say(message) { wrong.textContent = message; wrong.hidden = false; text.classList.add('bad'); }
  function fillText(always) { const p = current(); if (!p || (typing && !always)) return; const v = p[kindOf(p)]; if (text.value !== v) text.value = v; wrong.hidden = true; text.classList.remove('bad'); }

  // ── Playing ──
  function stepHere() { const steps = stepsOf(doc), chosen = steps[app.view.arrange.selected]; return chosen?.section === name ? chosen : steps.find((s) => s.section === name); }
  function loopHere() { const s = stepHere(); if (!s) return; if (engine.loop?.steps?.[0] === s.index) engine.setLoopSteps(null); else engine.setLoopSteps([s.index]); }
  function playHere() { if (engine.playing) { engine.stop(); return; } const s = stepHere(); if (s) { app.view.arrange.select(s.index); engine.play(s.at); } }

  // ── Building ──
  function drawTabs() {
    title.replaceChildren(...Object.keys(doc.sections).map((s) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(s === name), title: t('sectionX', { x: s }), onclick: () => (s === name ? renameMenu() : open(s, { like: current() })) }, s)), iconButton('plus', t('newSection'), (e) => newSection(e.currentTarget)));
    tabs.replaceChildren(...section().parts.map((p, n) => { const b = h('button.part-tab', { type: 'button', role: 'tab', 'aria-selected': String(n === part), onclick: () => { part = n; wanted = true; refresh(); } }, icon(instrument(resolve(doc, instrumentOf(p)))?.family || 'warn', 18), h('span', {}, partName(p)), h('small', {}, p.tag)); b.style.setProperty('--c', tint(p)); return b; }), h('button.part-tab.add', { type: 'button', onclick: (e) => createSheet(e.currentTarget, null) }, icon('plus', 18), h('span', {}, t('addPart'))));
    tabs.querySelector('[aria-selected=true]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function renameMenu() {
    const button = title.querySelector('[aria-selected=true]'), input = h('input', { type: 'text', value: name, maxLength: 12, spellcheck: false });
    popover(button, h('form.small-form', { onsubmit: (e) => { e.preventDefault(); const to = input.value.trim(); closePopover(); if (to && to !== name) { const old = name; name = to; try { app.song.edit({ op: 'rename_section', name: old, to }, t('renameSection')); } catch (x) { name = old; toast(x.message, { bad: true }); } } } }, field(t('renameSection'), input), h('footer', {}, h('button.plain.danger', { type: 'button', disabled: Object.keys(doc.sections).length < 2, onclick: () => { closePopover(); const gone = name; try { app.song.edit({ op: 'remove_section', name: gone }, t('remove')); } catch (x) { toast(x.message, { bad: true }); } } }, icon('trash', 18), t('remove')), h('button.primary', { type: 'submit' }, t('apply')))), { label: t('renameSection') });
    input.select();
  }
  function newSection(anchor) {
    const free = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !doc.sections[c]) || 'S2', make = (copy) => { const at = app.view.arrange.selected; try { app.song.edit([{ op: 'add_section', name: free, ...(copy ? { copy_of: name } : { chords: section().chords }) }, { op: 'add_form_step', section: free, at: at === null ? doc.form.length : at + 1 }], t('newSection')); open(free, {}); } catch (e) { toast(e.message, { bad: true }); } };
    menu(anchor, [{ icon: 'copy', text: t('copyOfSection', { x: name }), run: () => make(true) }, { icon: 'plus', text: t('emptySection'), run: () => make(false) }], t('newSection'));
  }
  function drawSettings() {
    const p = current();
    if (!p) { settings.replaceChildren(); return; }
    const kind = kindOf(p), kit = kind === 'd', families = new Map(), id = instrumentOf(p), known = instrument(resolve(doc, id));
    for (const x of workspace.instruments.values()) if (!!x.drums === kit) { if (!families.has(x.family)) families.set(x.family, []); families.get(x.family).push([x.id, nameOf(x)]); }
    const list = [...families].map(([f, options]) => ({ group: t(`family.${f}`), options })); if (!known) list.unshift([id, id]);
    refill(settings,
      h('span.kind', {}, icon({ n: 'turn', a: 'grid', p: 'layers', d: 'drums' }[kind], 18), t(`kind.${kind}`)),
      choose(t('instrumentOf'), list, known ? resolve(doc, id) : id, (v) => must({ op: 'update_part', set: { i: v === 'skin' && kit ? null : v } }, t('instrumentOf'))),
      kit ? null : field(t('octave'), stepper(t('octave'), p.oct, -4, 4, (v) => must({ op: 'update_part', set: { oct: v } }, t('octave'), `oct ${name}${part}`), (v) => (v > 0 ? `+${v}` : String(v))), '.inline'),
      slider({ label: t('loudness'), min: 0.02, max: 1, value: p.v, compact: true, oninput: (v) => edit({ op: 'update_part', set: { v: Math.round(v * 100) / 100 } }, t('loudness'), `v ${name}${part}`) }).el,
      kind === 'n' ? slider({ label: t('turns'), min: 0, max: 1, value: p.turn ?? 0, compact: true, oninput: (v) => edit({ op: 'update_part', set: { turn: v < 0.02 ? null : Math.round(v * 100) / 100 } }, t('turns'), `turn ${name}${part}`) }).el : null,
      kind === 'p' ? toggle(t('keepRoot'), p.root === 1, (on) => must({ op: 'update_part', set: { root: on ? 1 : null } }, t('keepRoot'))) : null,
      kit ? toggle(t('allDrums'), allDrums, (on) => { allDrums = on; wanted = true; draw(); }) : toggle(t('others'), others, (on) => { others = on; draw(); }),
      h('span.grow'), iconButton('trash', t('removePart'), () => { must({ op: 'remove_part' }, t('removePart')); }));
  }
  function drawTools() {
    const p = current(); if (!p) { tools.replaceChildren(); return; }
    const kind = kindOf(p), on = roll.picked, { act } = roll, b = (pic, label, run, off = !on) => { const x = iconButton(pic, label, run); x.disabled = off; return x; };
    if (kind === 'd') { const count = splitBars(p.d).length, bars = barsOf(section()); refill(tools, h('span.info', {}, t(count === 1 ? 'oneBar' : 'patternBars', { n: count })), b('minus', t('removeBar'), () => must({ op: 'update_part', set: { d: splitBars(p.d).slice(0, -1).map((x) => x.join(' ')).join(' | ') } }, t('removeBar')), count < 2), b('plus', t('addBar'), () => must({ op: 'update_part', set: { d: [...splitBars(p.d), splitBars(p.d).at(-1)].map((x) => x.join(' ')).join(' | ') } }, t('addBar')), count >= bars)); return; }
    if (kind === 'p') { refill(tools, h('span.info', {}, t('chordNotes')), ...[1, 3, 5, 8, 10, 12, 15].map((d) => h('button.tone', { type: 'button', 'aria-pressed': String(p.p.split(' ').includes(String(d))), onclick: () => { const now = p.p.split(' ').map(Number), next = now.includes(d) ? now.filter((x) => x !== d) : [...now, d].sort((x, y) => x - y); if (next.length) must({ op: 'update_part', set: { p: next.join(' ') } }, t('chordNotes')); } }, String(d)))); return; }
    const turn = b('turn', t('turnMark'), act.turn); turn.setAttribute('aria-pressed', String(!!on?.turn));
    const where = on ? `${t('noteAt', { b: Math.floor(on.at / doc.bar) + 1, k: on.at % doc.bar + 1 })}` : t(kind === 'a' ? 'oneBar' : 'selectNote');
    refill(tools, h('span.info', {}, where), b('minus', t('shorter'), () => act.longer(-1)), b('plus', t('longer'), () => act.longer(1)), b('down', t('lower'), () => act.raise(-1)), b('up', t('higher'), () => act.raise(1)), turn, h('button.tone', { type: 'button', disabled: !on, title: t('addThird'), 'aria-label': t('addThird'), onclick: () => act.add(2) }, '+3'), h('button.tone', { type: 'button', disabled: !on, title: t('addFifth'), 'aria-label': t('addFifth'), onclick: () => act.add(4) }, '+5'), b('trash', t('remove'), act.remove));
  }
  function drawChords() {
    const list = splitChords(section().chords), wide = doc.bar * stepWidth;
    chords.replaceChildren(...list.map((c, b) => h('button', { type: 'button', style: { width: `${wide}px` }, 'aria-label': `${t('chord')} ${b + 1}: ${c.map((r) => chordName(doc.mode, doc.key, r)).join(', ')}`, onclick: (e) => chordSheet(e.currentTarget, b) }, h('i', {}, String(b + 1)), h('b', {}, c.map((r) => chordName(doc.mode, doc.key, r)).join(' / ')), wide > 90 ? h('small', {}, c.map((r) => chordNumber(doc.mode, r)).join(' / ')) : null)));
  }
  function chordSheet(anchor, b) {
    const list = splitChords(section().chords); let half = list[b].length > 1, pair = [...list[b]];
    const save = () => { const next = list.map((c, n) => (n === b ? pair : c)).map((c) => c.join('/')).join(' '); must({ op: 'set_chords', chords: next }, t('chords')); }, box = h('div.chord-sheet');
    const line = (n) => h('div.chord-line', { role: 'radiogroup', 'aria-label': t('chord') }, [1, 2, 3, 4, 5, 6, 7].map((r) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(pair[n] === r), onclick: () => { pair[n] = r; save(); app.auditionChord(name, r); fill(); } }, h('b', {}, chordName(doc.mode, doc.key, r)), h('small', {}, chordNumber(doc.mode, r)))));
    function fill() { refill(box, h('h3', {}, `${t('bar')} ${b + 1}`), line(0), half ? line(1) : null, toggle(t('halfBar'), half, (on) => { half = on; pair = on ? [pair[0], pair[0]] : [pair[0]]; save(); fill(); }), h('footer', {}, h('button.plain', { type: 'button', onclick: () => { closePopover(); must({ op: 'set_chords', chords: [...list.slice(0, b + 1), list[b], ...list.slice(b + 1)].map((c) => c.join('/')).join(' ') }, t('addBar')); } }, icon('plus', 18), t('addBar')), h('button.plain.danger', { type: 'button', disabled: list.length < 2, onclick: () => { closePopover(); removeBar(b); } }, icon('trash', 18), t('removeBar')))); }
    fill(); popover(anchor, box, { label: t('chord') });
  }
  /** Takes one bar out of the chords and out of every line. */
  function removeBar(b) {
    const s = section(), cut = (x) => splitBars(x).filter((_, n) => n !== b).map((q) => q.join(' ')).join(' | '), edits = s.parts.flatMap((p, n) => (kindOf(p) === 'n' ? [{ op: 'update_part', section: name, part: n, set: { n: cut(p.n) } }] : []));
    try { app.song.edit([...edits, { op: 'set_chords', section: name, chords: s.chords.split(' ').filter((_, n) => n !== b).join(' ') }], t('removeBar')); } catch (e) { toast(e.message, { bad: true }); }
  }

  function draw() {
    const p = current(); if (!doc || !section()) return;
    const bars = barsOf(section()), room = scroller.clientWidth - 92 - 2, fit = room / (bars * doc.bar), least = coarse() ? 26 : 13;
    const wide = stepWidth ? Math.max(6, stepWidth) : Math.max(least, fit); if (!stepWidth || wide < fit) stepWidth = 0;
    const sw = Math.max(wide, Math.min(fit, 40));
    const useWidth = (f) => { const keep = stepWidth; stepWidth = sw; f(); stepWidth = keep; };
    useWidth(drawChords);
    const piece = p && kindOf(p) === 'd' ? grid : roll;
    if (!p) { roll.el.remove(); grid.el.remove(); return; }
    if (piece.el.parentNode !== body) { roll.el.remove(); grid.el.remove(); body.append(piece.el); }
    const colour = tint(p), titleText = `${partName(p)}, ${t('sectionX', { x: name })}, ${t(`kind.${kindOf(p)}`)}`;
    if (kindOf(p) === 'd') {
      const kit = instrument(resolve(doc, instrumentOf(p))), signs = new Set(splitBars(p.d).flat().flatMap((x) => x.split('+'))), list = (kit?.drums || []).map((d, n) => ({ ...d, n: d.n ?? n, name: nameOf(d) })), used = list.filter((d) => signs.has(d.sign)), common = used.length >= 5 ? used : list.filter((d) => signs.has(d.sign) || nearDrums(used, list).has(d.sign));
      grid.set({ id: `${doc.id}/${name}/${part}`, text: p.d, drums: allDrums || !used.length ? list : common, bar: doc.bar, bars, colour, rowHeight: coarse() ? 34 : 26, stepWidth: sw, title: titleText });
    } else rollSet(p, bars, sw, colour, titleText);
    if (wanted) { wanted = false; const y = piece.centre(); requestAnimationFrame(() => { scroller.scrollTop = Math.max(0, y - (scroller.clientHeight - 44) / 2); scroller.scrollLeft = 0; }); }
    drawTools();
  }
  /** A few drums that usually stand beside the used ones, so that there is always something to add. */
  function nearDrums(used, list) { const set = new Set(), late = used.some((d) => /[BSghHrCobREex]/.test(d.sign)); for (const s of late ? 'BSghHr' : 'DtTkWw') if (list.some((d) => d.sign === s)) set.add(s); return set; }
  function rollSet(p, bars, sw, colour, titleText) {
    const kind = kindOf(p), list = splitChords(section().chords), flats = usesFlats(doc.mode, doc.key), how = writing(doc, instrument), every = [...new Set(section().parts.map((x) => x.tag))], written = write(doc, name, every, how), moved = written.shifts[part] || 0, base = doc.key + 12 * p.oct + moved, reach = instrument(resolve(doc, instrumentOf(p)))?.play?.reach || [0, 127];
    const chordAt = (b, k) => { const c = list[b] || [1]; return c[Math.min(c.length - 1, Math.floor(k / doc.bar * c.length))]; }, midi = (n) => base + degree(doc.mode, n);
    const row = (m) => { const d = degreeOf(doc.mode, m - base); return d.n + (d.exact ? 0 : 0.5); };
    const ghosts = others ? written.notes.filter((n) => n.part !== part && n.m !== undefined).map((n) => ({ at: n.at, len: n.len, n: row(n.m), colour: tint(section().parts[n.part]) })).filter((q) => q.n >= -6 && q.n <= 21) : [];
    let tones = null;
    if (kind === 'p') { tones = []; const held = p.p.split(' ').map(Number); let last = null; list.forEach((c, b) => (p.root ? [p.root] : c).forEach((r, half, all) => { const len = doc.bar / all.length, x = b * doc.bar + half * len; if (last && last.r === r) { for (const q of last.list) q.len += len; return; } last = { r, list: held.map((d) => ({ x, len, n: rootOf(r) + d - 1, e: 0, tone: d, b })) }; tones.push(...last.list); })); }
    roll.set({
      id: `${doc.id}/${name}/${part}/${kind}`, kind, tones, events: kind === 'p' ? [] : readEvents(splitBars(p[kind]), doc.bar), bar: doc.bar, bars, colour, ghosts, stepWidth: sw, rowHeight: coarse() ? 20 : 15, title: titleText,
      shift: (b, k) => (kind === 'a' ? rootOf(chordAt(b, k)) - 1 : 0), midi, label: (n) => noteName(midi(n), flats), degree: (n) => (kind === 'n' ? (n < 1 ? `${n + 7},` : n) : ((n - 1) % 7 + 7) % 7 + 1), key: (n) => ((n - 1) % 7 + 7) % 7 === 0,
      chordTone: (b, k, n) => { const r = chordAt(b, k); return [0, 2, 4].includes(((n - r) % 7 + 7) % 7); }, inReach: (n) => midi(n) >= reach[0] && midi(n) <= reach[1],
    });
  }

  function refresh() {
    if (!section()) { name = Object.keys(doc.sections)[0]; part = 0; }
    part = clamp(part, 0, Math.max(0, section().parts.length - 1));
    drawTabs();
    const p = current(), next = `${name}|${part}|${p && [p.i, p.oct, kindOf(p), p.root, p.tag].join()}|${workspace.instruments.size}`;
    if (next !== shape || !settings.matches(':focus-within')) { shape = next; drawSettings(); }
    el.style.setProperty('--c', p ? tint(p) : ''); app.view.arrange.mark(p ? layerId(p) : null);
    draw(); fillText(); text.parentNode.hidden = tools.hidden = settings.hidden = !p; nothing.hidden = !!p; el.classList.toggle('empty', !p);
  }
  /** what: { part } a number, { like } a part to look for, { create } a layer that has nothing here yet */
  function open(section_, what = {}) {
    const other = section_ !== name; name = section_; wanted = true;
    if (what.part !== undefined) part = what.part;
    else if (what.like) { const n = doc.sections[name].parts.findIndex((p) => layerId(p) === layerId(what.like)); part = Math.max(0, n); } else if (other) part = 0;
    if (other) stepWidth = 0;
    refresh(); loopState();
    if (what.create) requestAnimationFrame(() => createSheet(tabs.querySelector('.add') || tabs, what.create));
  }
  /** Adding a part: which way of writing, which instrument, from where. */
  function createSheet(anchor, layer) {
    let kind = layer?.kinds[0] || 'n', id = layer?.i || (kind === 'd' ? 'skin' : 'harp'), from = '';
    const box = h('div.create-part'), step = app.view.arrange.selected;
    const other = () => Object.entries(doc.sections).filter(([s, x]) => s !== name && x.parts.some((p) => instrumentOf(p) === id && kindOf(p) === kind)).map(([s]) => s);
    function make() {
      const start = { n: Array(barsOf(section())).fill(Array(doc.bar).fill('.').join(' ')).join(' | '), a: Array.from({ length: doc.bar }, (_, k) => ['1', '.', '5', '.', '8', '.', '5', '.'][k % 8]).join(' '), p: '1 5', d: Array.from({ length: doc.bar }, (_, k) => (k === 0 ? firstDrum() : '.')).join(' ') }[kind], model = from ? doc.sections[from].parts.find((p) => instrumentOf(p) === id && kindOf(p) === kind) : null, tags = new Set(Object.values(doc.sections).flatMap((s) => s.parts.map((p) => p.tag)));
      let tag = layer?.tag; if (!tag) { const base = id.replace(/[^A-Za-z0-9-]/g, '').slice(0, 20) || 'part'; tag = base; const taken = (x) => tags.has(x) && Object.values(doc.sections).some((s) => s.parts.some((p) => p.tag === x && (instrumentOf(p) !== id || s === section()))); for (let n = 2; taken(tag); n++) tag = `${base}${n}`; }
      const same = Object.values(doc.sections).flatMap((s) => s.parts).find((p) => layerId(p) === `${tag}/${id}`), reach = instrument(id)?.play?.reach, oct = same?.oct ?? (reach ? clamp(Math.round(((reach[0] + reach[1]) / 2 - doc.key - 5) / 12), -3, 3) : 0);
      let written = model?.[kind] ?? start; if (model && kind === 'n') { const b = splitBars(written).slice(0, barsOf(section())).map((x) => x.join(' ')); while (b.length < barsOf(section())) b.push(Array(doc.bar).fill('.').join(' ')); written = b.join(' | '); }
      const made = { tag, ...(kind === 'd' && id === 'skin' ? {} : { i: id }), ...(kind === 'd' ? {} : { oct }), v: same?.v ?? (kind === 'p' ? 0.26 : 0.38), [kind]: written }, chosen = stepsOf(doc)[step];
      closePopover(); part = section().parts.length; wanted = true;
      try { app.song.edit({ op: 'add_part', section: name, part: made, ...(layer && chosen?.section === name ? { steps: [step] } : {}) }, t('addPart')); } catch (e) { toast(e.message, { bad: true }); }
    }
    const firstDrum = () => { const kit = instrument(id)?.drums; return kit?.find((d) => ['D', 'B'].includes(d.sign))?.sign || kit?.[0]?.sign || 'D'; };
    function fill() {
      const kit = kind === 'd', families = new Map(); for (const x of workspace.instruments.values()) if (!!x.drums === kit) { if (!families.has(x.family)) families.set(x.family, []); families.get(x.family).push([x.id, nameOf(x)]); }
      if (!!instrument(id)?.drums !== kit) id = kit ? 'skin' : 'harp';
      const copies = other(); if (from && !copies.includes(from)) from = '';
      refill(box, h('h3', {}, t('addPart')), h('div.kinds', { role: 'radiogroup' }, Object.keys(KINDS).map((k) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === kind), onclick: () => { kind = k; fill(); } }, icon({ n: 'turn', a: 'grid', p: 'layers', d: 'drums' }[k], 22), h('span', {}, h('b', {}, t(`kind.${k}`)), h('small', {}, t(`kindHint.${k}`)))))),
        field(t('instrumentOf'), choose(t('instrumentOf'), [...families].map(([f, options]) => ({ group: t(`family.${f}`), options })), id, (v) => { id = v; app.audition(v, kit ? instrument(v).drums[0].n ?? 0 : 60); fill(); })),
        copies.length ? field(t('starter'), choose(t('starter'), [['', t('emptySection')], ...copies.map((s) => [s, t('copyOfSection', { x: s })])], from, (v) => { from = v; })) : null,
        h('footer', {}, h('button.primary', { type: 'button', onclick: make }, t('createPart'))));
    }
    fill(); popover(anchor, box, { label: t('addPart') });
  }
  function loopState() { if (!doc) return; const s = engine.loop?.steps?.[0]; loopButton.setAttribute('aria-pressed', String(s !== undefined && stepsOf(doc)[s]?.section === name)); refill(playButton, icon(engine.playing ? 'pause' : 'play', 20)); }

  const resized = new ResizeObserver(perFrame(() => { if (doc && scroller.clientWidth) draw(); })); resized.observe(scroller);
  scroller.addEventListener('wheel', (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const now = chords.firstElementChild ? chords.firstElementChild.offsetWidth / doc.bar : 20; stepWidth = clamp(now * Math.exp(-e.deltaY * 0.004), 6, 90); draw(); }, { passive: false });
  const off = [engine.on('loop', loopState), engine.on('playing', loopState), workspace.on('instrument', () => { if (doc) refresh(); })];
  return {
    el, open, get section() { return name; }, get part() { return part; }, roll, grid,
    update(next, undone) { doc = next; if (undone) typing = false; if (name) refresh(); },
    tick() { if (!doc || !name || !section()) return; const at = engine.position(), s = stepsOf(doc).find((x) => at >= x.at && at < x.at + x.seconds), here = s && s.section === name && (engine.playing || at > 0), p = current(); (p && kindOf(p) === 'd' ? grid : roll).needle(here && p ? (at - s.at) / doc.step : null); },
    end() { resized.disconnect(); off.forEach((f) => f()); },
  };
}
