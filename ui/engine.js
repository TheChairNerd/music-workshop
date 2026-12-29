// The sound of the page: the band, the room and the limiter of the game out of audio nodes, a clock, and one channel per layer.
import { perform, voice } from '../core/perform.js';
import { layersOf, mixOf, resolve, stepsOf } from '../core/layers.js';
import { neededBy } from '../core/bank.js';
import { ROOM, roomEcho } from '../core/render.js';
import { emitter } from './dom.js';

export function createEngine(workspace) {
  const post = emitter(), worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), asked = new Map();
  let count = 0;
  worker.onmessage = ({ data }) => { const a = asked.get(data.id); if (!a) return; if ('progress' in data) { a.progress?.(data.progress); return; } asked.delete(data.id); if (data.error !== undefined) a.fail(new Error(data.error)); else a.done(data.result); };
  worker.onerror = (e) => { console.error('worker', e.message); };
  /** Work for the worker. */
  const work = (job, args, { progress } = {}) => new Promise((done, fail) => { const id = ++count; asked.set(id, { done, fail, progress }); worker.postMessage({ id, job, args }); });

  // ── Instruments ──
  const bank = new Map(), pending = new Map(), bytes = new Map();                    // id → { doc, zones, mark }
  const markOf = (doc) => JSON.stringify([doc.zones, doc.drums, doc.recipe, doc.roots]);
  async function sampleBytes(name) { if (!bytes.has(name)) { const p = workspace.source.sample(name); bytes.set(name, p); p.catch(() => bytes.delete(name)); } return bytes.get(name); }
  /** Makes an instrument ready to play; known ones come back at once. */
  async function fetchInstrument(id) {
    const doc = workspace.instrument(id);
    if (!doc) return null;
    const mark = markOf(doc), have = bank.get(id);
    if (have?.mark === mark) { have.doc = doc; return have; }
    if (pending.get(id)?.mark === mark) return pending.get(id).promise;
    const promise = (async () => {
      const files = {};
      for (const z of [...(doc.zones || []), ...(doc.drums || [])]) if (z.file && !files[z.file]) files[z.file] = await sampleBytes(z.file);
      const { zones } = await work('prepare', { doc, files, mark }), entry = { doc, zones, mark };
      if (pending.get(id)?.mark === mark) { bank.set(id, entry); pending.delete(id); post.emit('ready', id); }
      return entry;
    })();
    pending.set(id, { mark, promise });
    promise.catch((e) => { console.warn(`instrument ${id}: ${e.message}`); if (pending.get(id)?.mark === mark) pending.delete(id); });
    return promise;
  }

  // ── The desk ──
  let ctx = null, desk = null, hall = null, knob = null, meter = null, tryout = null, volume = 0.9;
  const lanes = new Map(), voices = new Set();
  /** Must be called from a tap. */
  async function wake() {
    if (!ctx) build();
    if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    return ctx.state === 'running';
  }
  function build() {
    const Context = window.AudioContext || window.webkitAudioContext;
    try { ctx = new Context({ latencyHint: 'interactive' }); } catch { ctx = new Context(); }
    if (navigator.audioSession) try { navigator.audioSession.type = 'playback'; } catch { /* older */ }
    const filters = ROOM.shelves.map(([kind, f, { q, gain }]) => { const b = ctx.createBiquadFilter(); b.type = kind === 'peak' ? 'peaking' : kind; b.frequency.value = f; if (q) b.Q.value = q; b.gain.value = gain; return b; });
    const limiter = ctx.createDynamicsCompressor(), top = ctx.createGain(), wet = ctx.createGain(), L = ROOM.limiter;
    limiter.threshold.value = L.threshold; limiter.knee.value = L.knee; limiter.ratio.value = L.ratio; limiter.attack.value = L.attack; limiter.release.value = L.release; top.gain.value = L.top;
    knob = ctx.createGain(); knob.gain.value = ROOM.knob * volume; meter = ctx.createAnalyser(); meter.fftSize = 1024;
    desk = filters[0]; filters[0].connect(filters[1]); filters[1].connect(filters[2]); filters[2].connect(knob); knob.connect(limiter); limiter.connect(top); top.connect(meter); meter.connect(ctx.destination);
    const echo = roomEcho(ctx.sampleRate), ir = ctx.createBuffer(2, echo[0].length, ctx.sampleRate);
    ir.getChannelData(0).set(echo[0]); ir.getChannelData(1).set(echo[1]);
    hall = ctx.createConvolver(); hall.buffer = ir; wet.gain.value = ROOM.echo; hall.connect(wet); wet.connect(desk);
    ctx.onstatechange = () => post.emit('context', ctx.state);
    if (song) mix();
  }
  function lane(id) {
    if (lanes.has(id)) return lanes.get(id);
    const into = ctx.createGain(), side = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain(), send = ctx.createGain(), look = ctx.createAnalyser();
    look.fftSize = 512; into.connect(side); into.connect(look); side.connect(desk); side.connect(send); send.connect(hall);
    const l = { into, side, send, look, wave: new Float32Array(512) };
    lanes.set(id, l);
    return l;
  }
  const glide = (param, value) => { if (!param) return; param.cancelScheduledValues(ctx.currentTime); param.setTargetAtTime(value, ctx.currentTime, 0.015); };

  // ── One note ──
  const buffers = new WeakMap();
  function bufferOf(zone) { let b = buffers.get(zone); if (!b) { b = ctx.createBuffer(1, zone.data.length, zone.rate); b.getChannelData(0).set(zone.data); buffers.set(zone, b); } return b; }
  function sound(entry, event, at, into) {
    const v = voice(entry, event);
    if (!v || !(v.gain > 0.003)) return null;
    const s = ctx.createBufferSource(), g = ctx.createGain(), t = Math.max(at, ctx.currentTime);
    s.buffer = bufferOf(v.zone); s.playbackRate.value = v.rate;
    if (v.looped) { s.loop = true; [s.loopStart, s.loopEnd] = v.zone.loop; }
    g.gain.setValueAtTime(v.gain, t);
    if (v.fades) { g.gain.setValueAtTime(v.gain, t + Math.max(0.01, v.stop - v.release)); g.gain.linearRampToValueAtTime(0.0001, t + v.stop); }
    s.connect(g); g.connect(into); s.start(t); s.stop(t + v.stop + 0.02);
    const one = { s, g, at: t, layer: event.layer };
    voices.add(one); s.onended = () => { voices.delete(one); g.disconnect(); };
    return one;
  }
  function quiet(one, seconds = 0.12) { const now = ctx.currentTime; try { if (one.at > now + 0.02) { one.s.stop(now); one.s.disconnect(); return; } one.g.gain.cancelScheduledValues(now); one.g.gain.setTargetAtTime(0.0001, now, seconds / 4); one.s.stop(now + seconds); } catch { /* it had ended */ } }

  // ── Playing a song: a position that runs, and notes handed out a little ahead ──
  let song = null, show = null, playing = false, place = 0, loop = null, cursor = null, spans = [], timer = null;
  const solo = new Set();
  function setSong(next) {
    const other = next?.id !== song?.id;
    if (other) { stop(); place = 0; loop = null; solo.clear(); }
    song = next;
    show = song ? perform(song, { instruments: workspace.instrument }) : null;
    if (loop && song) setLoopSteps(loop.steps);
    if (place > (show?.seconds ?? 0)) place = 0;
    if (ctx && song) mix();
    if (other && song) load();
    else if (song) for (const id of neededBy(song)) if (!bank.has(id) || bank.get(id).mark !== (workspace.instrument(id) && markOf(workspace.instrument(id)))) fetchInstrument(id);
    post.emit('song');
  }
  /** Brings in every instrument the song needs. */
  async function load() {
    const mine = song, ids = neededBy(song).filter((id) => workspace.instrument(id));
    let done = 0;
    if (ids.every((id) => bank.has(id))) { post.emit('loading', 1); return; }
    post.emit('loading', 0);
    await Promise.all(ids.map((id) => fetchInstrument(id).catch(() => null).then(() => { done++; if (song === mine || song?.id === mine.id) post.emit('loading', done / ids.length); })));
  }
  function mix() {
    const ids = new Set();
    for (const l of layersOf(song)) {
      ids.add(l.id);
      const m = mixOf(song, l.id, workspace.instrument(resolve(song, l.i))), c = lane(l.id), on = solo.size ? solo.has(l.id) : !m.mute;
      glide(c.into.gain, on ? m.level : 0); glide(c.side.pan, m.pan); glide(c.send.gain, m.wet);
    }
    for (const [id, c] of lanes) if (!ids.has(id) && !id.startsWith('~')) { c.side.disconnect(); c.into.disconnect(); lanes.delete(id); }
  }
  const endOf = () => (loop ? loop.to : show.seconds);
  async function play(from) {
    if (!song || !(await wake())) { post.emit('blocked'); return false; }
    await load();
    if (from !== undefined) place = from;
    if (loop && (place < loop.from - 0.01 || place >= loop.to - 0.02)) place = loop.from;
    if (place >= show.seconds - 0.05) place = loop ? loop.from : 0;
    if (playing) hush(0.1);
    begin(place, ctx.currentTime + 0.06);
    playing = true;
    clearInterval(timer); timer = setInterval(hand, 40);
    hand(); post.emit('playing', true);
    return true;
  }
  function begin(at, when) {
    cursor = { at, when }; spans = [{ at, when }];
    for (const e of show.events) if (e.t < at - 0.01 && e.t + e.len > at + 0.25 && e.slow) handOver({ ...e, len: e.t + e.len - at }, when);     // held notes that began earlier
  }
  const handOver = (e, when) => { const entry = bank.get(e.i); if (entry) sound(entry, e, when, lane(e.layer).into); };
  function hand() {
    const ahead = document.hidden ? 1.6 : 0.18, until = ctx.currentTime + ahead;
    if (cursor.when < ctx.currentTime) cursor.when = ctx.currentTime + 0.01;
    for (let round = 0; cursor.when < until && round < 50; round++) {
      const end = endOf(), part = Math.min(until - cursor.when, Math.max(0, end - cursor.at)), to = cursor.at + part;
      for (const e of show.events) { if (e.t >= to) break; if (e.t >= cursor.at) handOver(loop ? { ...e, len: Math.min(e.len, Math.max(0.05, loop.to - e.t + 0.1)) } : e, cursor.when + e.t - cursor.at); }
      cursor = { at: to, when: cursor.when + part };
      if (to >= end - 1e-6) {
        if (loop) { cursor.at = loop.from; spans.push({ ...cursor }); if (loop.to - loop.from < 0.05) return; } else { const left = cursor.when - ctx.currentTime; clearInterval(timer); timer = setTimeout(() => { stop(0); }, Math.max(0, left * 1000 + 40)); return; }
      }
    }
    while (spans.length > 1 && spans[1].when <= ctx.currentTime) spans.shift();
  }
  function hush(seconds = 0.25) { for (const v of [...voices]) if (v.layer) quiet(v, seconds); }
  function stop(at) { const was = playing; if (playing) place = at ?? position(); else if (at !== undefined) place = at; playing = false; clearInterval(timer); clearTimeout(timer); if (ctx) hush(); if (was) post.emit('playing', false); }
  function position() { if (!playing || !ctx) return place; const now = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0), s = [...spans].reverse().find((x) => x.when <= now) || spans[0]; return Math.min(show.seconds, Math.max(s.at, s.at + now - s.when)); }
  function seek(seconds) { const to = Math.max(0, Math.min(seconds, (show?.seconds ?? 0) - 0.01)); if (playing) { hush(0.1); place = to; begin(to, ctx.currentTime + 0.05); hand(); } else place = to; post.emit('moved'); }
  function setLoopSteps(steps) {
    const all = song ? stepsOf(song) : [], first = all[steps?.[0]], last = all[steps?.[1] ?? steps?.[0]];
    loop = first && last ? { from: first.at, to: last.at + last.seconds, steps } : null;
    if (loop && playing && (position() < loop.from || position() > loop.to)) seek(loop.from);
    post.emit('loop', loop);
  }

  // ── Trying instruments out ──
  const held = new Map();
  /** entry: { doc, zones }, or the id of an instrument. Returns a function that lets the key go. */
  async function touch(source, note, velocity = 0.7, key = note) {
    if (!(await wake())) return () => {};
    const entry = typeof source === 'string' ? await fetchInstrument(source) : source;
    if (!entry) return () => {};
    release(key);
    tryout ||= lane('~try');
    const { play } = entry.doc, l = tryout;
    glide(l.into.gain, 1); glide(l.side.pan, play.pan ?? 0); glide(l.send.gain, play.wet ?? 0.3);
    const drum = !!entry.doc.drums, one = sound(entry, { ...(drum ? { skin: note } : { m: note }), len: play.held ? 30 : 1.6, v: velocity }, ctx.currentTime, l.into);
    if (one) held.set(key, { one, play, drum });
    return () => release(key);
  }
  function release(key) { const v = held.get(key); if (!v) return; held.delete(key); if (!v.drum) quiet(v.one, v.play.held ? Math.max(0.12, (v.play.release ?? 0.13) * 1.5) : 1.2); }
  /** Plays a plain piece of sound (from the sample editor). Returns { stop, position }. */
  async function playData(data, rate, from = 0, to = data.length / rate, loopAt = null) {
    if (!(await wake())) return null;
    const b = ctx.createBuffer(1, data.length, rate), s = ctx.createBufferSource(), g = ctx.createGain(); b.getChannelData(0).set(data); s.buffer = b; g.gain.value = 0.7; s.connect(g); tryout ||= lane('~try'); glide(tryout.into.gain, 1); glide(tryout.send.gain, 0.15); g.connect(tryout.into);
    if (loopAt) { s.loop = true; [s.loopStart, s.loopEnd] = loopAt; s.start(0, from); } else s.start(0, from, to - from);
    const began = ctx.currentTime; let over = false; s.onended = () => { over = true; g.disconnect(); };
    return { stop() { try { s.stop(); } catch { /* over */ } }, position: () => (over ? null : from + ctx.currentTime - began) };
  }

  const loudest = (look, wave) => { look.getFloatTimeDomainData(wave); let p = 0; for (let i = 0; i < wave.length; i++) { const a = Math.abs(wave[i]); if (a > p) p = a; } return p; };
  const masterWave = new Float32Array(1024);
  const refresh = (id) => { if (song && neededBy(song).includes(id)) setSong(song); };
  workspace.on('instrument', refresh);
  workspace.on('doc', (d) => { if (d.kind === 'instruments') refresh(d.id); });
  /** Renders the song beside the page. options as in core/render.js. */
  async function render(which, options, progress) {
    const ids = neededBy(which).filter((id) => workspace.instrument(id));
    await Promise.all(ids.map((id) => fetchInstrument(id).catch(() => null)));
    return work('render', { song: which, docs: Object.fromEntries(ids.map((id) => [id, workspace.instrument(id)])), options }, { progress });
  }
  workspace.on('sample', (name) => { bytes.delete(name); });
  return {
    on: post.on, work, render, wake, fetchInstrument, setSong, play, stop, seek, position, setLoopSteps, touch, release, playData, mix, sampleBytes,
    get playing() { return playing; }, get seconds() { return show?.seconds ?? 0; }, get loop() { return loop; }, get show() { return show; }, get song() { return song; }, get context() { return ctx; }, get voices() { return voices.size; },
    toggle() { if (playing) stop(); else return play(); return undefined; },
    solo, setSolo(id, on) { if (on) solo.add(id); else solo.delete(id); if (ctx && song) mix(); post.emit('solo'); },
    get volume() { return volume; }, set volume(v) { volume = v; if (knob) glide(knob.gain, ROOM.knob * v); },
    /** Loudness of a layer right now, 0 to 1. */
    levelOf: (id) => { const l = lanes.get(id); return ctx && l ? loudest(l.look, l.wave) : 0; }, masterLevel: () => (ctx ? loudest(meter, masterWave) : 0),
  };
}
