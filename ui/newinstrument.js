// Making a new instrument: from a model, from recordings, or a drum kit.
import { MODELS } from '../core/models.js';
import { fromPreset } from '../core/synth.js';
import { toId, FAMILIES } from '../core/format.js';
import { noteName } from '../core/theory.js';
import { writeWav, toMono } from '../core/wav.js';
import { decodeSample } from '../core/bank.js';
import { h, icon, paint, refill, clock, perFrame } from './dom.js';
import { dialog, field, choose, toggle, segments, toast, pickFile } from './widgets.js';
import { outline, drawWave } from './scope.js';
import { familyColour, veil } from './colour.js';
import { language, t } from './words.js';

const say = (x) => x[language()] || x.en;
const KIT = [['D', 'drum', 'dum'], ['t', 'drum', 'tek'], ['B', 'drum', 'kick'], ['S', 'drum', 'snare'], ['h', 'metal', 'hat'], ['H', 'metal', 'open'], ['C', 'metal', 'crash'], ['s', 'noise', 'shaker']];

/** The three ways, side by side. Returns the id of the new instrument, or null. */
export async function newInstrument(app) {
  const way = await dialog(t('newInstrument'), (done) => h('main.ways', {}, [['compose', 'synth'], ['sample', 'mic'], ['kit', 'drums']].map(([id, pic]) => h('button.way', { type: 'button', data: { way: id }, onclick: () => done(id) }, icon(pic, 34), h('b', {}, t(id)), h('small', {}, t(`${id}Hint`))))));
  return way === 'compose' ? composeNew(app) : way === 'sample' ? sampleNew(app) : way === 'kit' ? kitNew(app) : null;
}
const taken = (app) => app.workspace.ids('instruments');

function composeNew(app) {
  let chosen = [MODELS[0].id, MODELS[0].presets[0].id];
  return dialog(t('compose'), (done) => {
    const name = h('input', { type: 'text', maxLength: 60, required: true, placeholder: t('name') }), list = h('div.model-list');
    const fill = () => refill(list, MODELS.filter((m) => !m.drum).map((m) => h('section', { style: { '--c': familyColour(m.family) } }, h('h3', {}, icon(m.family, 22), say(m.name)), h('div.presets', {}, m.presets.map((p) => h('button.chip', { type: 'button', data: { model: m.id, preset: p.id }, 'aria-pressed': String(chosen[0] === m.id && chosen[1] === p.id), onclick: () => { chosen = [m.id, p.id]; if (!name.dataset.own) name.value = say(p.name); fill(); const doc = fromPreset(m.id, p.id, { id: 'try', name: 'try' }); app.tryOut(doc, 60); } }, say(p.name)))))));
    name.addEventListener('input', () => { name.dataset.own = name.value ? '1' : ''; }); name.value = say(MODELS[0].presets[0].name);
    fill();
    const make = async () => { const text = name.value.trim(); if (!text) { name.focus(); return; } try { const d = await app.workspace.create('instruments', fromPreset(chosen[0], chosen[1], { id: toId(text, taken(app)), name: text })); done(d.id); } catch (e) { toast(e.message, { bad: true }); } };
    return [h('main', {}, list), h('footer', {}, field(t('name'), name, '.inline.grow'), h('button.primary', { type: 'button', onclick: make }, t('create')))];
  }, { wide: true });
}
function kitNew(app) {
  return dialog(t('kit'), (done) => {
    const name = h('input', { type: 'text', maxLength: 60, autofocus: true, value: t('kit') });
    const make = async () => { const text = name.value.trim(); if (!text) { name.focus(); return; } const drums = KIT.map(([sign, id, preset], n) => { const p = MODELS.find((m) => m.id === id).presets.find((x) => x.id === preset); return { sign, n, name: p.name.en, names: { es: p.name.es }, recipe: { model: id, seed: 1, params: { ...p.params } } }; }); try { const d = await app.workspace.create('instruments', { id: toId(text, taken(app)), name: text, family: 'drums', play: { held: false, ring: 4, pan: 0, wet: 0.2 }, drums }); done(d.id); } catch (e) { toast(e.message, { bad: true }); } };
    return [h('main', {}, field(t('name'), name)), h('footer', {}, h('button.primary', { type: 'button', onclick: make }, t('create')))];
  });
}

// ── Recordings ──────────────────────────────────────────────────────────
/** Any sound file → one channel. Own readers for WAV and FLAC, the browser for the rest. */
export async function readSound(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try { return decodeSample(bytes); } catch { /* the browser knows more kinds */ }
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext, b = await new Offline(1, 1, 44100).decodeAudioData(bytes.buffer.slice(0));
  return { rate: b.sampleRate, data: toMono(Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c))) };
}
/** Records from the microphone until stop() is called. */
async function record(onlevel) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }), pieces = [], recorder = new MediaRecorder(stream), Context = window.AudioContext || window.webkitAudioContext, ctx = new Context(), look = ctx.createAnalyser(), wave = new Float32Array(1024), began = performance.now();
  ctx.createMediaStreamSource(stream).connect(look); look.fftSize = 1024;
  recorder.ondataavailable = (e) => pieces.push(e.data);
  let on = true; const tick = () => { if (!on) return; look.getFloatTimeDomainData(wave); let p = 0; for (const v of wave) p = Math.max(p, Math.abs(v)); onlevel(p, (performance.now() - began) / 1000); requestAnimationFrame(tick); };
  recorder.start(); tick();
  return { stop: () => new Promise((done) => { on = false; recorder.onstop = () => { for (const tr of stream.getTracks()) tr.stop(); ctx.close(); done(new Blob(pieces, { type: recorder.mimeType })); }; recorder.stop(); }) };
}

/** Drop or record, see what was found, name it, keep it. With `into` (an instrument) the pieces are added to it: the answer is a list of zones. */
export function sampleNew(app, first = null, into = null) {
  let sound = null, cuts = [], split = true, loop = false, recorder = null, file = '';
  return dialog(t(into ? 'addRecording' : 'sample'), (done) => {
    const canvas = h('canvas'), marks = h('div.cut-marks'), wave = h('div.wave-box.new', { hidden: true }, canvas, marks), found = h('p.found', { 'aria-live': 'polite' }), name = h('input', { type: 'text', maxLength: 60 }), family = choose(t('family'), FAMILIES.filter((f) => f !== 'drums').map((f) => [f, t(`family.${f}`)]), 'plucked', () => {}), keep = h('button.primary', { type: 'button', disabled: true, onclick: save }, t(into ? 'keepZones' : 'keepAs'));
    const time = h('span'), meter = h('i.meter'), recordButton = h('button.plain.record', { type: 'button', onclick: () => toggleRecord() }, icon('record', 20), h('span', {}, t('record')), meter), drop = h('div.drop', { ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); } }, icon('file', 30), h('b', {}, t('dropFile')), h('div.pair', {}, h('button.plain.choose', { type: 'button', autofocus: true, onclick: async () => { const [f] = await pickFile('audio/*,.wav,.flac'); if (f) take(f); } }, icon('open', 20), h('span', {}, t('chooseFile'))), navigator.mediaDevices?.getUserMedia && window.MediaRecorder ? recordButton : null), time);
    let held = false; const how = segments(t('playing'), [['rings', t('rings')], ['held', t('held')]], 'rings', (v) => { held = v === 'held'; });
    const options = h('div.sample-options', { hidden: true }, toggle(t('splitNotes'), split, (on) => { split = on; look(); }), into?.drums ? null : toggle(t('findLoop'), loop, (on) => { loop = held = on; how.set(on ? 'held' : 'rings'); }), into ? null : how.el);
    const draw = perFrame(() => {
      if (!sound || !wave.clientWidth) return; const w = wave.clientWidth, high = wave.clientHeight, tint = familyColour(family.value), g = paint(canvas, w, high), all = sound.data.length / sound.rate;
      drawWave(g, outline(sound.data, w), w, high, tint);
      refill(marks, cuts.map((c) => h('button', { type: 'button', style: { left: `${c.at / all * 100}%`, width: `${c.length / all * 100}%`, background: veil(tint, 0.18) }, title: t('listen'), onclick: () => app.engine.playData(sound.data, sound.rate, c.at, c.at + c.length) }, h('b', {}, c.found ? noteName(Math.round(c.note)) : '?'))));
    });
    family.addEventListener('change', draw);
    async function look() { if (!sound) return; cuts = await app.engine.work('cuts', { data: sound.data, rate: sound.rate, split }); cuts = cuts.slice(0, 40); keep.disabled = !cuts.length; found.textContent = cuts.length ? cuts.length === 1 ? (cuts[0].found ? `${t('noteHeard')}: ${noteName(Math.round(cuts[0].note))}` : t('noPitch')) : t('zonesFound', { n: cuts.length }) : t('silent'); draw(); }
    async function take(f) {
      try { sound = await readSound(f); } catch { toast(t('cannotRead'), { bad: true }); return; }
      if (sound.data.length > sound.rate * 180) sound.data = sound.data.slice(0, sound.rate * 180);
      file = f.name || ''; if (!name.value) name.value = file ? file.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()).slice(0, 40) : t('sampleOf');
      wave.hidden = false; options.hidden = false; drop.classList.add('small'); await look();
    }
    async function toggleRecord() {
      if (recorder) { const r = await recorder; recorder = null; refill(recordButton, icon('record', 20), h('span', {}, t('record')), meter); meter.style.setProperty('--m', 0); time.textContent = ''; const blob = await r.stop(); await take(blob); return; }
      try { recorder = record((p, s) => { meter.style.setProperty('--m', Math.min(1, p * 1.5)); time.textContent = t('recording', { x: clock(s) }); }); await recorder; refill(recordButton, icon('stop', 20), h('span', {}, t('stopRecording')), meter); } catch { recorder = null; toast(t('micRefused'), { bad: true }); }
    }
    async function save() {
      const text = into ? into.id : name.value.trim(); if (!text) { name.focus(); return; } keep.disabled = true;
      try {
        const id = into ? into.id : toId(text, taken(app)), r = (x) => Math.round(x * 10000) / 10000, zones = [], seen = new Set(); let whole = null; const original = async () => { whole ||= await app.source.putSample(`${id}.wav`, writeWav([sound.data], sound.rate)); return whole; };
        for (const c of cuts) {
          const note = Math.round(c.note); if (seen.has(note) && !into?.drums) continue; seen.add(note);
          let zone = { note: c.found ? c.note : 60, file: '', at: r(c.at), length: r(c.length), gain: Math.round(Math.min(8, 0.85 / c.peak) * 100) / 100 };
          if (loop && !into?.drums) { const l = await app.engine.work('loop', { data: sound.data.slice(Math.round(c.at * sound.rate), Math.round((c.at + c.length) * sound.rate)), rate: sound.rate }); if (l) { const own = await app.source.putSample(`${id}-${note}.wav`, writeWav([l.data], sound.rate)); zone = { note: zone.note, file: own, length: r(l.data.length / sound.rate), gain: zone.gain, loop: l.loop.map(r) }; } }
          zone.file ||= await original(); zones.push(zone);
        }
        if (into) { done(zones); return; }
        const notes = zones.map((z) => Math.round(z.note)), d = await app.workspace.create('instruments', { id, name: text, family: family.value, play: { held, ...(held ? {} : { ring: 1 }), reach: [Math.max(0, Math.min(...notes) - 12), Math.min(127, Math.max(...notes) + 12)], pan: 0, wet: 0.3 }, zones });
        done(d.id);
      } catch (e) { keep.disabled = false; toast(e.message, { bad: true }); }
    }
    if (first) take(first); new ResizeObserver(draw).observe(wave);
    return [h('main.sampler', {}, drop, wave, found, options), h('footer', {}, into ? null : field(t('name'), name, '.inline.grow'), into ? null : field(t('family'), family, '.inline'), keep)];
  }, { wide: true });
}
