// The sound models: every instrument is calculated from the physics it imitates. A model says what can be turned (params, as data:
// the page builds its sliders from it, the MCP explains it), brings a few starting points (presets) and makes one note (make).
import { biquad, run, lowpass, highpass, between, whiteNoise, wander, peakOf, rmsOf, scale, normalise, mixInto } from './dsp.js';

const TAU = Math.PI * 2;

// ── How parameters are described ────────────────────────────────────────
/** A slider: key, group, names (English, Spanish), from, to, start, unit, more = { log, step, hint: [en, es] } */
const num = (key, group, en, es, min, max, start, unit = '', more = {}) => ({ key, group, label: { en, es }, min, max, default: start, unit, ...more, ...(more.hint ? { hint: { en: more.hint[0], es: more.hint[1] } } : {}) });
const pick = (key, group, en, es, choices, start) => ({ key, group, label: { en, es }, choices: choices.map(([id, a, b]) => ({ id, label: { en: a, es: b } })), default: start });

export const GROUPS = {
  tone: { en: 'Tone', es: 'Timbre' }, string: { en: 'String', es: 'Cuerda' }, strike: { en: 'Attack', es: 'Ataque' }, body: { en: 'Body', es: 'Cuerpo' },
  breath: { en: 'Breath', es: 'Aire' }, motion: { en: 'Motion', es: 'Movimiento' }, players: { en: 'Players', es: 'Músicos' }, filter: { en: 'Filter', es: 'Filtro' },
  time: { en: 'Time', es: 'Tiempo' }, finish: { en: 'Finish', es: 'Acabado' },
};
/** Every model ends with the same small finish. */
const finish = (seconds, longest = 8) => [
  num('seconds', 'finish', 'Length', 'Duración', 0.1, longest, seconds, 's', { hint: ['Length of the calculated sample', 'Duración de la muestra calculada'] }),
  num('low', 'finish', 'Bass', 'Graves', -12, 12, 0, 'dB'),
  num('high', 'finish', 'Treble', 'Agudos', -12, 12, 0, 'dB'),
  num('warmth', 'finish', 'Warmth', 'Calidez', 0, 1, 0, '', { hint: ['Soft saturation, like a valve', 'Saturación suave, como una válvula'] }),
];
const vibrato = (depth, speed, after) => [
  num('vibrato', 'motion', 'Vibrato', 'Vibrato', 0, 60, depth, 'cents'),
  num('speed', 'motion', 'Vibrato speed', 'Velocidad del vibrato', 2, 9, speed, 'Hz'),
  num('after', 'motion', 'Vibrato begins after', 'El vibrato empieza tras', 0, 2, after, 's'),
  num('drift', 'motion', 'Unsteadiness', 'Inestabilidad', 0, 1, 0.3, '', { hint: ['Slow wandering of pitch and loudness', 'Deriva lenta de la afinación y del volumen'] }),
];

// ── Building blocks ─────────────────────────────────────────────────────
/** Bodies as resonances: [frequency, width, gain]. */
const BODIES = {
  none: [], lute: [[120, 40, 1.0], [215, 50, 1.3], [400, 90, 0.9], [720, 160, 0.7], [1500, 500, 0.5]],
  harp: [[160, 70, 0.9], [330, 120, 0.8], [800, 400, 0.5]], box: [[260, 80, 0.7], [540, 140, 0.9], [1200, 400, 0.8], [2600, 900, 0.7]],
  grand: [[110, 60, 0.7], [260, 140, 0.8], [620, 300, 0.7], [1500, 900, 0.5]], bull: [[70, 30, 1.2], [130, 45, 1.1], [260, 90, 0.8], [600, 260, 0.4]],
  plank: [[200, 200, 0.4], [900, 600, 0.5], [2400, 900, 0.8]], fiddle: [[280, 70, 1.1], [470, 110, 1.0], [720, 180, 0.6], [1050, 260, 0.7], [2600, 900, 0.9]],
  gourd: [[180, 60, 1.4], [520, 120, 1.0], [980, 200, 0.6]],
};
const BODY_CHOICES = [['none', 'None', 'Ninguno'], ['lute', 'Lute', 'Laúd'], ['harp', 'Harp', 'Arpa'], ['box', 'Flat box', 'Caja plana'], ['grand', 'Soundboard', 'Tabla armónica'], ['bull', 'Double bass', 'Contrabajo'], ['plank', 'Solid plank', 'Tabla maciza'], ['fiddle', 'Fiddle', 'Violín'], ['gourd', 'Gourd', 'Calabaza']];
const bodyGain = (f, peaks, floor) => peaks.reduce((s, [c, w, g]) => s + g / (1 + ((f - c) / w) ** 2), floor);

/** Adds one ringing partial that dies away: a turning, shrinking pointer. `decay` is the time to 1/e. */
function ring(out, rate, frequency, amplitude, decay, phase = 0, from = 0) {
  if (frequency <= 0 || frequency > rate * 0.46 || !amplitude) return;
  const w = TAU * frequency / rate, shrink = Math.exp(-1 / (decay * rate)), c = Math.cos(w) * shrink, s = Math.sin(w) * shrink;
  const end = Math.min(out.length, from + Math.ceil(decay * rate * Math.log(Math.abs(amplitude) / 1e-5 + 1)));
  let re = Math.cos(phase) * amplitude, im = Math.sin(phase) * amplitude;
  for (let i = from; i < end; i++) {
    out[i] += im;
    const x = re * c - im * s;
    im = re * s + im * c;
    re = x;
  }
}

/** Frequency over time, as cycles per sample: vibrato, drift, and a small slide up into the note. */
function track({ f0, n, rate, luck }, { vibrato: cents = 0, speed = 5, after = 0.4, drift = 0.3, scoop = 0 }) {
  const f = new Float32Array(n), walk = wander(n, 4, luck, rate), depth = 2 ** (cents / 1200) - 1, phase = luck.between(0, TAU), wobble = drift * 0.004;
  for (let i = 0; i < n; i++) {
    const t = i / rate, grown = Math.min(1, Math.max(0, (t - after) / 0.5));
    f[i] = f0 * (1 + depth * grown * Math.sin(TAU * speed * t + phase) + wobble * walk[i] - scoop * Math.exp(-t / 0.045)) / rate;
  }
  return f;
}
/** Loudness over time of something that is blown or bowed: it swells in and dies at the end. */
function swell({ n, rate, luck }, attack, release, unsteady = 0) {
  const env = new Float32Array(n), walk = unsteady ? wander(n, 6, luck, rate) : null, length = n / rate;
  for (let i = 0; i < n; i++) {
    const t = i / rate, a = Math.min(1, t / Math.max(0.001, attack)) ** 0.8, z = Math.min(1, Math.max(0, (length - t) / release));
    env[i] = Math.max(0, a * z * (walk ? 1 + unsteady * walk[i] : 1));
  }
  return env;
}
/** A tone out of harmonics 1, 2, 3 …; `bright` lets the upper ones follow later and die earlier than the lower ones. */
function harmonics(n, luck, cycles, amps, env, bright) {
  const out = new Float32Array(n);
  let highest = 0;
  for (let i = 0; i < n; i += 64) highest = Math.max(highest, cycles[i]);
  const K = Math.min(amps.length, Math.floor(0.45 / highest)), cos = new Float64Array(K), sin = new Float64Array(K);
  for (let k = 0; k < K; k++) { const p = luck.between(0, TAU); cos[k] = Math.cos(p) * amps[k]; sin[k] = Math.sin(p) * amps[k]; }
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += cycles[i];
    if (phase > 1) phase -= 1;
    const e = env[i];
    if (e <= 0) continue;
    const c = Math.cos(TAU * phase), s = Math.sin(TAU * phase), less = e < 1 ? e ** bright : 1;
    let re = c, im = s, g = e, sum = 0;
    for (let k = 0; k < K; k++) {
      sum += g * (im * cos[k] + re * sin[k]);
      const x = re * c - im * s;
      im = re * s + im * c;
      re = x;
      g *= less;
    }
    out[i] = sum;
  }
  return out;
}
/** Noise that follows a loudness curve. */
const airy = (ctx, env, low, high) => { const x = between(whiteNoise(ctx.n, ctx.luck), low, high, ctx.rate), top = 1 / (rmsOf(x) * 3 + 1e-9); for (let i = 0; i < x.length; i++) x[i] *= top * env[i]; return x; };
/** A burst that dies within `decay` seconds. */
function burst(ctx, decay, low, high) {
  const x = between(whiteNoise(ctx.n, ctx.luck), low, high, ctx.rate), top = 1 / (rmsOf(x) * 3 + 1e-9);
  for (let i = 0; i < x.length; i++) x[i] *= top * Math.exp(-i / ctx.rate / decay);
  return x;
}
/** A filter whose edge moves (state-variable form), for sweeps. edge(i) in Hz, asked every 16 samples. mode: low, band, high. */
function sweep(x, rate, edge, resonance = 0, mode = 'low') {
  let s1 = 0, s2 = 0, g = 0, h = 0;
  const damp = 2 - 1.92 * resonance;
  for (let i = 0; i < x.length; i++) {
    if (i % 16 === 0) { g = Math.tan(Math.PI * Math.min(0.45, Math.max(20, edge(i)) / rate)); h = 1 / (1 + damp * g + g * g); }
    const high = (x[i] - (damp + g) * s1 - s2) * h, band = g * high + s1, low = g * band + s2;
    s1 = g * high + band;
    s2 = g * band + low;
    x[i] = mode === 'low' ? low : mode === 'band' ? band * damp : high;
  }
  return x;
}
/** Smooths the jump of a saw or square wave, so that it does not mirror into the audible range. */
function smooth(t, dt) {
  if (t < dt) { const x = t / dt; return x + x - x * x - 1; }
  if (t > 1 - dt) { const x = (t - 1) / dt; return x * x + x + x + 1; }
  return 0;
}

// ── The models ──────────────────────────────────────────────────────────
const STRING_PARAMS = (d) => [
  num('position', 'string', 'Plucking point', 'Punto de pulsación', 0.03, 0.5, d.position, '', { hint: ['0.5 is the middle of the string (round), 0.05 near the bridge (nasal)', '0,5 es la mitad de la cuerda (redondo), 0,05 junto al puente (nasal)'] }),
  num('ring', 'time', 'Ring', 'Resonancia', 0.2, 12, d.ring, 's', { log: true, hint: ['Time until the string has died away', 'Tiempo hasta que la cuerda se apaga'] }),
  num('damping', 'string', 'Damping of the highs', 'Apagado de los agudos', 0.05, 2.5, d.damping, '', { log: true }),
  num('stiffness', 'string', 'Stiffness', 'Rigidez', 0, 1, d.stiffness, '', { hint: ['Thick stiff strings sound slightly out of tune with themselves, like a piano', 'Las cuerdas gruesas suenan algo desafinadas consigo mismas, como en un piano'] }),
  num('brightness', 'tone', 'Brightness', 'Brillo', 500, 12000, d.brightness, 'Hz', { log: true }),
  num('strings', 'string', 'Strings per note', 'Cuerdas por nota', 1, 4, d.strings, '', { step: 1 }),
  num('detune', 'string', 'Detune', 'Desafinación', 0, 15, d.detune, 'cents'),
  pick('body', 'body', 'Body', 'Cuerpo', BODY_CHOICES, d.body),
  num('knock', 'body', 'Knock on the wood', 'Golpe en la madera', 0, 0.6, d.knock),
  num('nail', 'strike', 'Nail', 'Uña', 0, 0.6, d.nail, '', { hint: ['The click of nail, plectrum or hammer', 'El chasquido de la uña, el plectro o el martillo'] }),
];
function pluckedString(ctx, p) {
  const { f0, n, rate, luck } = ctx, out = new Float32Array(n), wood = BODIES[p.body], count = Math.max(4, Math.min(70, Math.floor(12500 / f0))), stiff = p.stiffness ** 2 * 1.2e-3;
  for (let c = 0; c < p.strings; c++) {
    const g = f0 * 2 ** ((c === 0 ? 0 : (c % 2 ? 1 : -1) * p.detune * Math.ceil(c / 2)) / 1200), late = Math.round(c * 0.004 * rate), quiet = c ? 0.8 : 1;
    for (let k = 1; k <= count; k++) {
      const f = k * g * Math.sqrt(1 + stiff * k * k);
      if (f > 14000) break;
      const a = quiet * Math.abs(Math.sin(Math.PI * k * (p.position + 0.004 * c))) / k ** 0.9 * Math.exp(-f / p.brightness) * bodyGain(f, wood, wood.length ? 0.35 : 1) * Math.exp(luck.normal() * 0.18);
      const speed = 6.9 / p.ring * (f0 / 220) ** 0.35 * (1 + p.damping * (f / 1000) ** 1.15), phase = luck.between(0, 0.6);
      ring(out, rate, f, 0.72 * a, 1 / (speed * 1.7), phase, late);                                  // a string dies fast first …
      ring(out, rate, f + 0.11 * Math.sqrt(k), 0.28 * a, 1 / (speed * 0.55), phase + 0.4, late);     // … and slowly afterwards
    }
  }
  for (let i = 0, soft = Math.round(0.0012 * rate); i < soft; i++) out[i] *= i / soft;
  const top = peakOf(out);
  mixInto(out, burst(ctx, 0.0035, 2400, 16000), top * p.nail * 1.6);
  if (wood.length) for (const [c, , g] of wood.slice(0, 3)) ring(out, rate, c, top * p.knock * g, 0.035, luck.between(0, 6));
  return out;
}

const VOWELS = [                                                                                      // u, o, a, e, i: [frequency, width, gain]
  [[330, 90, 1], [700, 130, 0.32], [2400, 240, 0.06], [3200, 300, 0.04]], [[450, 110, 1], [800, 140, 0.5], [2600, 250, 0.10], [3200, 300, 0.06]],
  [[660, 130, 1], [1080, 170, 0.6], [2550, 260, 0.22], [3300, 350, 0.12]], [[480, 110, 1], [1750, 200, 0.42], [2500, 260, 0.28], [3300, 350, 0.14]], [[300, 90, 1], [2200, 220, 0.34], [2900, 280, 0.26], [3500, 350, 0.16]],
];
function vowel(x) {
  const a = Math.min(3, Math.floor(x)), u = x - a;
  return VOWELS[a].map((f, k) => f.map((v, j) => v + (VOWELS[a + 1][k][j] - v) * u));
}
const formants = (f0, count, peaks, slope, floor) => Array.from({ length: count }, (_, j) => { const f = (j + 1) * f0; return peaks.reduce((s, [c, w, g]) => s + g * Math.exp(-(((f - c) / w) ** 2)), floor) / (j + 1) ** slope; });
const countTo = (top, f0, most = 80) => Math.max(1, Math.min(most, Math.floor(top / f0)));

export const MODELS = [
  {
    id: 'string', family: 'plucked', play: { held: false, ring: 1.1 },
    name: { en: 'Plucked or struck string', es: 'Cuerda pulsada o percutida' },
    about: { en: 'Lutes, harps, zithers, pianos: partials that ring and die on a wooden body.', es: 'Laúdes, arpas, cítaras, pianos: armónicos que resuenan y mueren sobre un cuerpo de madera.' },
    params: [...STRING_PARAMS({ position: 0.17, ring: 3.4, damping: 0.5, stiffness: 0.22, brightness: 3800, strings: 2, detune: 0.5, body: 'lute', knock: 0.1, nail: 0.1 }), ...finish(3)],
    presets: [
      { id: 'lute', name: { en: 'Lute', es: 'Laúd' }, params: {} },
      { id: 'oud', name: { en: 'Oud', es: 'Ud' }, params: { position: 0.12, ring: 2.4, damping: 0.75, brightness: 3000, nail: 0.16, knock: 0.18 } },
      { id: 'dulcimer', name: { en: 'Hammered dulcimer', es: 'Salterio' }, params: { position: 0.09, stiffness: 0.37, ring: 5, damping: 0.3, brightness: 7200, body: 'box', strings: 3, nail: 0.2, knock: 0.05, seconds: 3.6 } },
      { id: 'harp', name: { en: 'Harp', es: 'Arpa' }, params: { position: 0.34, stiffness: 0.16, ring: 5, damping: 0.62, brightness: 2600, body: 'harp', strings: 1, nail: 0.03, knock: 0.06, seconds: 3.6 } },
      { id: 'piano', name: { en: 'Parlour piano', es: 'Piano de salón' }, params: { position: 0.125, stiffness: 0.45, ring: 6.5, damping: 0.42, brightness: 4700, body: 'grand', strings: 3, detune: 0.7, nail: 0.03, knock: 0.14, seconds: 4 } },
      { id: 'bass', name: { en: 'Double bass', es: 'Contrabajo' }, params: { position: 0.2, stiffness: 0.27, ring: 2.6, damping: 1.5, brightness: 1500, body: 'bull', strings: 1, nail: 0.05, knock: 0.22, seconds: 2.4 }, play: { ring: 0.12 } },
      { id: 'kora', name: { en: 'Gourd harp', es: 'Arpa de calabaza' }, params: { position: 0.24, stiffness: 0.12, ring: 3, damping: 0.8, brightness: 3400, body: 'gourd', strings: 1, nail: 0.07, knock: 0.16 } },
    ],
    make: pluckedString,
  },
  {
    id: 'electric', family: 'plucked', play: { held: false, ring: 0.7 },
    name: { en: 'Electric string', es: 'Cuerda eléctrica' },
    about: { en: 'A plucked string through a valve amplifier: from clean with tremolo to far too loud.', es: 'Una cuerda pulsada por un amplificador de válvulas: de limpia con trémolo a demasiado fuerte.' },
    params: [
      ...STRING_PARAMS({ position: 0.1, ring: 5.5, damping: 0.36, stiffness: 0.2, brightness: 5200, strings: 1, detune: 2, body: 'plank', knock: 0, nail: 0.06 }),
      num('drive', 'tone', 'Drive', 'Saturación', 1, 14, 1.9, '×', { log: true }), num('cabinet', 'filter', 'Loudspeaker', 'Altavoz', 1500, 12000, 7000, 'Hz', { log: true }),
      num('tremolo', 'motion', 'Tremolo', 'Trémolo', 0, 0.8, 0.32), num('tremoloSpeed', 'motion', 'Tremolo speed', 'Velocidad del trémolo', 1, 12, 5.2, 'Hz'),
      num('sustain', 'time', 'Sustain', 'Sostén', 0, 2, 0, '', { hint: ['Makes the dying string louder before the amplifier', 'Refuerza la cuerda que se apaga antes del amplificador'] }), ...finish(4),
    ],
    presets: [{ id: 'clean', name: { en: 'Clean with tremolo', es: 'Limpia con trémolo' }, params: {} }, { id: 'drive', name: { en: 'Heavy', es: 'Pesada' }, params: { position: 0.08, ring: 9, damping: 0.3, strings: 2, drive: 9, cabinet: 3600, tremolo: 0, sustain: 0.9, nail: 0.1, seconds: 3.6 }, play: { ring: 0.05 } }],
    make(ctx, p) {
      const x = normalise(pluckedString(ctx, p), 1), { rate } = ctx;
      for (let i = 0; i < x.length; i++) { const t = i / rate, v = x[i] * Math.exp(t * p.sustain) * p.drive; x[i] = Math.tanh(v + 0.18 * (p.drive > 3 ? Math.tanh(v) ** 2 : 0)) * (1 - p.tremolo / 2 * (1 + Math.sin(TAU * p.tremoloSpeed * t)) * Math.min(1, t / 0.3)); }
      return highpass(lowpass(lowpass(x, p.cabinet, rate), p.cabinet * 1.4, rate), 75, rate);
    },
  },
  {
    id: 'bow', family: 'bowed', play: { held: true },
    name: { en: 'Bowed string', es: 'Cuerda frotada' },
    about: { en: 'One fiddle, a consort of viols or a hurdy-gurdy.', es: 'Un violín, un conjunto de violas o una zanfona.' },
    params: [
      num('brightness', 'tone', 'Brightness', 'Brillo', 800, 9000, 4200, 'Hz', { log: true }), pick('body', 'body', 'Body', 'Cuerpo', BODY_CHOICES, 'fiddle'), num('scratch', 'breath', 'Rosin', 'Resina', 0, 0.4, 0.05, '', { hint: ['The noise of the hair on the string', 'El roce de las cerdas en la cuerda'] }),
      num('attack', 'strike', 'Attack', 'Ataque', 0.01, 1.5, 0.09, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.05, 2, 0.35, 's', { log: true }), ...vibrato(9, 5.4, 0.35),
      num('players', 'players', 'Players', 'Músicos', 1, 8, 1, '', { step: 1 }), num('spread', 'players', 'Spread', 'Dispersión', 0, 25, 6, 'cents'), num('buzz', 'tone', 'Buzz', 'Zumbido', 0, 0.6, 0, '', { hint: ['The loose bridge of a hurdy-gurdy', 'El puente suelto de una zanfona'] }), ...finish(4),
    ],
    presets: [
      { id: 'fiddle', name: { en: 'Fiddle', es: 'Violín' }, params: {} }, { id: 'viols', name: { en: 'Consort of viols', es: 'Conjunto de violas' }, params: { brightness: 2600, attack: 0.45, release: 0.8, players: 5, vibrato: 7, scratch: 0.02, seconds: 6 } },
      { id: 'drone', name: { en: 'Hurdy-gurdy drone', es: 'Bordón de zanfona' }, params: { brightness: 3000, attack: 0.7, release: 0.9, players: 2, spread: 4, vibrato: 0, buzz: 0.2, seconds: 7 } },
    ],
    make(ctx, p) {
      const { f0, n, rate, luck } = ctx, out = new Float32Array(n), wood = BODIES[p.body], count = countTo(11000, f0, 70);
      for (let v = 0; v < p.players; v++) {
        const cents = p.players > 1 ? p.spread * (2 * v / (p.players - 1) - 1) + luck.normal() : 0, env = swell(ctx, p.attack * (p.players > 1 ? luck.between(0.8, 1.35) : 1), p.release, 0.07 * Math.min(1, p.drift * 3));
        const cycles = track({ ...ctx, f0: f0 * 2 ** (cents / 1200) }, { ...p, speed: p.speed * luck.between(0.92, 1.08), scoop: 0.006 });
        const amps = Array.from({ length: count }, (_, j) => { const k = j + 1; return bodyGain(k * f0, wood, wood.length ? 0.3 : 1) / k ** 1.05 * Math.exp(-k * f0 / p.brightness) * Math.exp(luck.normal() * 0.15); });
        mixInto(out, harmonics(n, luck, cycles, amps, env, 0.12));
      }
      const top = peakOf(out);
      if (p.scratch) mixInto(out, airy(ctx, swell(ctx, p.attack, p.release), 900, 5000), top * p.scratch * 1.5);
      if (p.buzz) { const b = normalise(highpass(out.slice(), 700, rate), 3); for (let i = 0; i < n; i++) out[i] += Math.tanh(b[i]) * p.buzz * top * (0.8 + 0.2 * Math.sin(TAU * 1.55 * i / rate)); }
      return out;
    },
  },
  {
    id: 'pipe', family: 'wind', play: { held: true },
    name: { en: 'Flute or whistle', es: 'Flauta o silbato' },
    about: { en: 'Air against an edge: flutes, recorders, neys, whistles.', es: 'Aire contra un filo: flautas, flautas dulces, neys, silbatos.' },
    params: [
      num('brightness', 'tone', 'Brightness', 'Brillo', 0, 1, 0.35), num('hollow', 'tone', 'Hollow', 'Hueco', 0, 1, 0.1, '', { hint: ['A closed pipe has only odd partials', 'Un tubo cerrado solo tiene armónicos impares'] }), num('breath', 'breath', 'Breath', 'Aire', 0, 1, 0.25), num('chiff', 'strike', 'Chiff', 'Soplo inicial', 0, 1, 0.35, '', { hint: ['The spit of air before the tone speaks', 'El soplo antes de que hable el tono'] }),
      num('attack', 'strike', 'Attack', 'Ataque', 0.01, 0.6, 0.07, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.05, 2, 0.35, 's', { log: true }), num('scoop', 'motion', 'Slide into the note', 'Deslizamiento inicial', 0, 0.08, 0.018), ...vibrato(11, 5, 0.45), ...finish(3.4),
    ],
    presets: [{ id: 'flute', name: { en: 'Wooden flute', es: 'Flauta de madera' }, params: {} }, { id: 'ney', name: { en: 'Ney', es: 'Ney' }, params: { brightness: 0.6, breath: 0.55, vibrato: 16, speed: 4.4, seconds: 4 } }, { id: 'recorder', name: { en: 'Recorder', es: 'Flauta dulce' }, params: { brightness: 0.25, hollow: 0.6, breath: 0.08, chiff: 0.5, vibrato: 5 } }, { id: 'whistle', name: { en: 'Tin whistle', es: 'Silbato de hojalata' }, params: { brightness: 0.75, breath: 0.12, chiff: 0.6, attack: 0.03, vibrato: 4 } }],
    make(ctx, p) {
      const { f0, n, rate, luck } = ctx, env = swell(ctx, p.attack, p.release, 0.06), amps = Array.from({ length: 10 }, (_, j) => (j === 0 ? 1 : (0.12 + 0.55 * p.brightness) ** (0.75 * j + 0.25) * (j % 2 ? 1 - 0.9 * p.hollow : 1)));
      const out = harmonics(n, luck, track(ctx, p), amps, env, 0.35), top = peakOf(out);
      mixInto(out, airy(ctx, env, f0 * 0.9, f0 * 1.15), top * p.breath * 0.5); mixInto(out, airy(ctx, env, f0 * 1.6, f0 * 5), top * p.breath * 0.35); mixInto(out, airy(ctx, env, 3500, 14000), top * p.breath * 0.12);
      const spit = burst(ctx, 0.03, f0 * 2.5, f0 * 6);
      for (let i = 0; i < n; i++) spit[i] *= Math.min(1, i / rate / 0.004);
      return mixInto(out, spit, top * p.chiff * 0.6);
    },
  },
  {
    id: 'reed', family: 'wind', play: { held: true },
    name: { en: 'Reed', es: 'Lengüeta' },
    about: { en: 'Shawms, bagpipes, oboes and clarinets.', es: 'Chirimías, gaitas, oboes y clarinetes.' },
    params: [
      num('nasal', 'tone', 'Nasal', 'Nasal', 400, 2400, 1050, 'Hz', { log: true, hint: ['Where the bore of the instrument resonates most', 'Dónde resuena más el tubo'] }), num('edge', 'tone', 'Edge', 'Filo', 0, 1, 0.5), num('hollow', 'tone', 'Hollow', 'Hueco', 0, 1, 0, '', { hint: ['1 = a straight tube like a clarinet: only odd partials', '1 = tubo recto como el clarinete: solo armónicos impares'] }), num('breath', 'breath', 'Breath', 'Aire', 0, 1, 0.12),
      num('attack', 'strike', 'Attack', 'Ataque', 0.01, 0.5, 0.045, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.05, 1.5, 0.2, 's', { log: true }), num('scoop', 'motion', 'Slide into the note', 'Deslizamiento inicial', 0, 0.08, 0.03), ...vibrato(14, 5.6, 0.3), ...finish(3),
    ],
    presets: [{ id: 'shawm', name: { en: 'Shawm', es: 'Chirimía' }, params: {} }, { id: 'clarinet', name: { en: 'Clarinet', es: 'Clarinete' }, params: { hollow: 0.95, nasal: 700, edge: 0.18, breath: 0.06, vibrato: 4, scoop: 0.01, attack: 0.055, seconds: 3.2 } }, { id: 'bagpipe', name: { en: 'Bagpipe', es: 'Gaita' }, params: { nasal: 1300, edge: 0.85, vibrato: 0, drift: 0.1, attack: 0.02, scoop: 0 } }, { id: 'oboe', name: { en: 'Oboe', es: 'Oboe' }, params: { nasal: 1250, edge: 0.35, breath: 0.05, scoop: 0.01, vibrato: 10 } }],
    make(ctx, p) {
      const { f0, n, luck } = ctx, env = swell(ctx, p.attack, p.release, 0.05), count = countTo(12000, f0);
      const conical = formants(f0, count, [[p.nasal, p.nasal * 0.45, 1], [p.nasal * 2.6, p.nasal * 0.75, 0.25 + 0.7 * p.edge], [p.nasal * 4, p.nasal, 0.4 * p.edge]], 0.35, 0.1), straight = Array.from({ length: count }, (_, j) => Math.exp(-(j + 1) * f0 / (1200 + 7000 * p.edge)) / (j + 1) ** 1.05);
      const amps = conical.map((a, j) => (a * (1 - p.hollow) + straight[j] * p.hollow) * (j % 2 ? 1 - p.hollow * 0.93 * Math.max(0, 1 - ((j + 1) * f0) / 4500) : 1));
      const out = harmonics(n, luck, track(ctx, p), amps, env, 0.12);
      return mixInto(out, airy(ctx, env, 1500, 6000), peakOf(out) * p.breath * 0.25);
    },
  },
  {
    id: 'brass', family: 'brass', play: { held: true },
    name: { en: 'Horn or brass', es: 'Trompa o metal' },
    about: { en: 'Lips on a mouthpiece: old horns, trumpets, a whole section.', es: 'Labios en una boquilla: cuernos antiguos, trompetas, toda una sección.' },
    params: [
      num('brass', 'tone', 'Blare', 'Estridencia', 1.5, 12, 4.2, '', { hint: ['How many upper partials the bell throws out', 'Cuántos armónicos superiores lanza la campana'] }), num('bell', 'tone', 'Bell', 'Campana', 300, 2500, 520, 'Hz', { log: true }), num('burst', 'strike', 'Tongue', 'Golpe de lengua', 0, 1, 0.3),
      num('attack', 'strike', 'Attack', 'Ataque', 0.01, 0.6, 0.09, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.05, 1.5, 0.4, 's', { log: true }), num('scoop', 'motion', 'Slide into the note', 'Deslizamiento inicial', 0, 0.08, 0.022), ...vibrato(5, 4.8, 0.7),
      num('players', 'players', 'Players', 'Músicos', 1, 6, 1, '', { step: 1 }), num('spread', 'players', 'Spread', 'Dispersión', 0, 20, 5, 'cents'), ...finish(3.2),
    ],
    presets: [{ id: 'horn', name: { en: 'Old horn', es: 'Cuerno antiguo' }, params: { players: 2 } }, { id: 'section', name: { en: 'Brass section', es: 'Sección de metales' }, params: { brass: 6.2, bell: 1150, attack: 0.045, release: 0.22, players: 3, scoop: 0.03, vibrato: 6, seconds: 3 } }, { id: 'low', name: { en: 'Deep horn', es: 'Cuerno grave' }, params: { brass: 3, bell: 380, attack: 0.14, players: 2, low: 3 } }],
    make(ctx, p) {
      const { f0, n, luck } = ctx, out = new Float32Array(n), amps = Array.from({ length: countTo(12000, f0, 36) }, (_, j) => Math.exp(-j / p.brass) * (0.58 + 0.85 * Math.exp(-((((j + 1) * f0 - p.bell) / (p.bell * 0.7)) ** 2)) + 0.05 * p.brass * Math.exp(-((((j + 1) * f0 - p.bell * 2.2) / (p.bell * 0.8)) ** 2))));
      for (let v = 0; v < p.players; v++) {
        const cycles = track({ ...ctx, f0: f0 * 2 ** ((v ? luck.normal() * p.spread : 0) / 1200) }, p), env = swell(ctx, p.attack * (v ? luck.between(0.9, 1.3) : 1), p.release, 0.03);
        for (let i = 0; i < n; i++) env[i] *= 0.82 + 0.18 * Math.exp(-i / ctx.rate / 0.12);
        mixInto(out, harmonics(n, luck, cycles, amps, env, 0.18), v ? 0.8 : 1);
      }
      return mixInto(out, burst(ctx, 0.04, 300, 2400), peakOf(out) * p.burst * 0.8);
    },
  },
  {
    id: 'voice', family: 'voice', play: { held: true },
    name: { en: 'Voices', es: 'Voces' },
    about: { en: 'A singer or a choir, on any vowel from u to i.', es: 'Un cantante o un coro, en cualquier vocal de la u a la i.' },
    params: [
      num('vowel', 'tone', 'Vowel', 'Vocal', 0, 4, 2, '', { hint: ['0 u, 1 o, 2 a, 3 e, 4 i; anything between is possible', '0 u, 1 o, 2 a, 3 e, 4 i; todo lo intermedio es posible'] }), num('size', 'body', 'Size of the throat', 'Tamaño de la garganta', 0.8, 1.35, 1, '×', { hint: ['Below 1 larger (deeper), above 1 smaller', 'Menos de 1 más grande (grave), más de 1 más pequeña'] }), num('softness', 'tone', 'Softness', 'Suavidad', 0.2, 1.6, 0.55), num('breath', 'breath', 'Breath', 'Aire', 0, 1, 0.12),
      num('attack', 'strike', 'Attack', 'Ataque', 0.03, 1.5, 0.45, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.1, 2, 0.8, 's', { log: true }), ...vibrato(11, 5, 0.6), num('players', 'players', 'Singers', 'Cantantes', 1, 10, 8, '', { step: 1 }), num('spread', 'players', 'Spread', 'Dispersión', 0, 25, 7, 'cents'), ...finish(6),
    ],
    presets: [{ id: 'choir', name: { en: 'Choir', es: 'Coro' }, params: {} }, { id: 'hum', name: { en: 'Humming', es: 'Boca cerrada' }, params: { vowel: 0.4, softness: 0.8, high: -4 } }, { id: 'soloist', name: { en: 'Soloist', es: 'Solista' }, params: { players: 1, attack: 0.12, release: 0.3, vibrato: 22, vowel: 2, softness: 0.5, seconds: 4 } }],
    make(ctx, p) {
      const { f0, n, luck } = ctx, out = new Float32Array(n), shape = vowel(p.vowel), count = countTo(7000, f0);
      for (let v = 0; v < p.players; v++) {
        const s = p.size * (p.players > 1 ? luck.between(0.94, 1.07) : 1), amps = formants(f0, count, shape.map(([c, w, g]) => [c * s, w * s, g]), p.softness, 0.012), many = p.players > 1;
        const cycles = track({ ...ctx, f0: f0 * 2 ** ((many ? luck.normal() * p.spread : 0) / 1200) }, { ...p, vibrato: p.vibrato * (many ? luck.between(0.6, 1.4) : 1), speed: p.speed * (many ? luck.between(0.88, 1.13) : 1), after: p.after * luck.between(0.6, 1.4), scoop: 0.012 });
        mixInto(out, harmonics(n, luck, cycles, amps, swell(ctx, p.attack * (many ? luck.between(0.7, 1.5) : 1), p.release * (many ? luck.between(0.75, 1.25) : 1), 0.03), 0.05));
      }
      if (p.breath) { const top = peakOf(out), env = swell(ctx, p.attack, p.release); for (const [c, , g] of shape) mixInto(out, airy(ctx, env, c - 120, c + 120), top * g * p.breath * 0.35); }
      return out;
    },
  },
  {
    id: 'bell', family: 'bell', play: { held: false, ring: 2 },
    name: { en: 'Bell, bar or bowl', es: 'Campana, lámina o cuenco' },
    about: { en: 'Struck metal, wood and glass with their own crooked partials.', es: 'Metal, madera y vidrio percutidos con sus propios armónicos torcidos.' },
    params: [
      pick('kind', 'body', 'Shape', 'Forma', [['church', 'Church bell', 'Campana de iglesia'], ['bar', 'Wooden bar', 'Lámina de madera'], ['tube', 'Tube', 'Tubo'], ['bowl', 'Bowl', 'Cuenco'], ['glass', 'Glass', 'Vidrio'], ['tongue', 'Tongue', 'Lengüeta']], 'church'),
      num('ring', 'time', 'Ring', 'Resonancia', 0.05, 8, 2.2, 's', { log: true }), num('hardness', 'strike', 'Hardness of the mallet', 'Dureza de la baqueta', 0, 1, 0.6), num('strike', 'strike', 'Strike noise', 'Ruido del golpe', 0, 1, 0.12), num('beating', 'motion', 'Beating', 'Batido', 0, 8, 1, 'Hz', { hint: ['Two almost equal tones that swell against each other', 'Dos tonos casi iguales que ondulan entre sí'] }), num('hum', 'tone', 'Hum tone', 'Tono grave', 0, 1, 0.55), ...finish(5),
    ],
    presets: [{ id: 'bell', name: { en: 'Church bell', es: 'Campana de iglesia' }, params: {} }, { id: 'marimba', name: { en: 'Wooden bars', es: 'Láminas de madera' }, params: { kind: 'bar', ring: 0.32, hardness: 0.35, hum: 0, beating: 0, strike: 0.2, seconds: 1.4 }, play: { ring: 1.4 } }, { id: 'tubes', name: { en: 'Tubular bells', es: 'Campanas tubulares' }, params: { kind: 'tube', ring: 2.6, hardness: 0.7 } }, { id: 'bowl', name: { en: 'Singing bowl', es: 'Cuenco tibetano' }, params: { kind: 'bowl', ring: 5, hardness: 0.15, beating: 2.4, strike: 0.02, seconds: 7 } }, { id: 'glass', name: { en: 'Glass', es: 'Vidrio' }, params: { kind: 'glass', ring: 1.6, hardness: 0.5, hum: 0, seconds: 4 } }, { id: 'thumb', name: { en: 'Thumb piano', es: 'Sanza' }, params: { kind: 'tongue', ring: 0.7, hardness: 0.4, hum: 0, beating: 0, seconds: 2 }, play: { ring: 1.6 } }],
    make(ctx, p) {
      const { f0, n, rate, luck } = ctx, out = new Float32Array(n);
      const partials = { church: [[1, 1, 0.8], [1.2, 0.77, 0.65], [1.5, 0.5, 0.35], [2, 0.6, 0.8], [2.5, 0.32, 0.3], [2.67, 0.27, 0.35], [3, 0.23, 0.3], [4.1, 0.16, 0.25], [5.4, 0.09, 0.18]], bar: [[1, 1, 1], [3.93, 0.34, 0.32], [9.24, 0.12, 0.14], [16.3, 0.05, 0.06]], tube: [[1, 1, 0.55], [1.51, 0.85, 0.7], [2.01, 0.8, 0.9], [2.52, 0.6, 0.5], [3.03, 0.5, 0.4], [4.05, 0.3, 0.25]], bowl: [[1, 1, 1], [2.71, 0.62, 0.55], [5.1, 0.34, 0.28], [8.05, 0.18, 0.14], [11.4, 0.1, 0.06]], glass: [[1, 1, 1], [2.32, 0.45, 0.3], [4.25, 0.28, 0.22], [6.63, 0.16, 0.13], [9.38, 0.08, 0.08]], tongue: [[1, 1, 1], [6.27, 0.12, 0.25], [17.5, 0.04, 0.1]] }[p.kind];
      const all = p.hum ? [[0.5, 1.6, p.hum], ...partials] : partials;
      for (const [q, d, g] of all) {
        const f = f0 * q, a = g * Math.exp(-(1 - p.hardness) * 2.6 * Math.max(0, q - 1) / 3), low = (300 / Math.max(300, f)) ** 0.25;
        if (p.beating) { ring(out, rate, f - p.beating / 2 * Math.min(1, q), a * 0.6, p.ring * d * low, luck.between(0, 6)); ring(out, rate, f + p.beating / 2 * Math.min(1, q), a * 0.4, p.ring * d * low, luck.between(0, 6)); } else ring(out, rate, f, a, p.ring * d * low, luck.between(0, 1));
      }
      for (let i = 0, soft = Math.round((0.0008 + 0.004 * (1 - p.hardness)) * rate); i < soft; i++) out[i] *= i / soft;
      return mixInto(out, burst(ctx, 0.004, 1200 + 2500 * p.hardness, 15000), peakOf(out) * p.strike);
    },
  },
  {
    id: 'drum', family: 'drums', play: { held: false, ring: 9 }, drum: true,
    name: { en: 'Drum', es: 'Tambor' },
    about: { en: 'A skin over a shell, with or without snares: from the war drum to the electric kick.', es: 'Un parche sobre un casco, con o sin bordones: del tambor de guerra al bombo eléctrico.' },
    params: [
      num('tune', 'tone', 'Tuning', 'Afinación', 30, 1500, 78, 'Hz', { log: true }), num('follow', 'tone', 'Follow the keys', 'Seguir las teclas', 0, 1, 0, '', { step: 1, hint: ['1 = the tuning belongs to middle C and moves with the note', '1 = la afinación corresponde al do central y sigue a la nota'] }), num('ring', 'time', 'Ring', 'Resonancia', 0.03, 4, 0.55, 's', { log: true }), num('drop', 'motion', 'Drop', 'Caída', 0, 5, 0.25, '', { hint: ['How far the pitch falls after the stroke', 'Cuánto cae el tono tras el golpe'] }), num('dropTime', 'motion', 'Drop time', 'Tiempo de caída', 0.005, 0.15, 0.028, 's', { log: true }),
      num('modes', 'tone', 'Skin', 'Parche', 0, 1, 0.6, '', { hint: ['0 a pure tone, 1 all the crooked modes of a skin', '0 un tono puro, 1 todos los modos del parche'] }), num('slap', 'strike', 'Slap', 'Palmada', 0, 1.5, 0.3), num('slapTone', 'strike', 'Slap tone', 'Tono de la palmada', 500, 12000, 6000, 'Hz', { log: true }), num('snares', 'body', 'Snares', 'Bordones', 0, 1.5, 0), num('snareRing', 'body', 'Snare ring', 'Resonancia de bordones', 0.02, 0.6, 0.11, 's', { log: true }), num('punch', 'finish', 'Punch', 'Pegada', 1, 4, 1, '×'), ...finish(0.9, 4),
    ],
    presets: [{ id: 'dum', name: { en: 'Hand drum', es: 'Tambor de mano' }, params: {} }, { id: 'war', name: { en: 'War drum', es: 'Tambor de guerra' }, params: { tune: 52, ring: 1.7, drop: 0.45, slap: 0.35, slapTone: 2600, seconds: 2.2 } }, { id: 'tek', name: { en: 'Rim', es: 'Aro' }, params: { tune: 620, ring: 0.16, drop: 0, slap: 0.6, slapTone: 9000, modes: 1, seconds: 0.28 } }, { id: 'kick', name: { en: 'Bass drum', es: 'Bombo' }, params: { tune: 48, ring: 0.75, drop: 3.4, dropTime: 0.022, modes: 0, slap: 0.35, punch: 1.7, seconds: 0.55 } }, { id: 'snare', name: { en: 'Snare', es: 'Caja' }, params: { tune: 190, ring: 0.3, drop: 0, modes: 0.25, slap: 0.7, snares: 1, punch: 1.3, seconds: 0.42 } }, { id: 'tom', name: { en: 'Tom', es: 'Tom' }, params: { tune: 98, ring: 0.5, drop: 0.35, seconds: 0.8 } }],
    make(ctx, p) {
      const { n, rate, luck, midi } = ctx, out = new Float32Array(n), f = p.tune * (p.follow >= 0.5 ? 2 ** ((midi - 60) / 12) : 1), modes = [[1, 1], [1.593, 0.7], [2.136, 0.5], [2.296, 0.42], [2.653, 0.34], [2.918, 0.28], [3.5, 0.2]];
      const phase = new Float64Array(n);
      for (let i = 0, ph = 0; i < n; i++) { ph += f * (1 + p.drop * Math.exp(-i / rate / p.dropTime)) / rate; phase[i] = ph; }
      modes.forEach(([q, g], j) => {
        const a = j ? g * p.modes : 1, start = j ? luck.between(0, 1) : 0, speed = 6.9 / p.ring * (1 + 0.8 * j) / rate;
        if (a > 0.001 && f * q < rate * 0.45) for (let i = 0; i < n; i++) { const e = Math.exp(-i * speed); if (e < 1e-4) break; out[i] += a * e * Math.sin(TAU * phase[i] * q + start); }
      });
      const top = peakOf(out);
      if (p.slap) { mixInto(out, lowpass(burst(ctx, 0.007, 40, 14000), p.slapTone, rate), top * p.slap * 1.6); mixInto(out, burst(ctx, 0.035, 200, 1800), top * p.slap * 0.4); }
      if (p.snares) mixInto(out, burst(ctx, p.snareRing, 1500, 9500), top * p.snares * 1.3);
      if (p.punch > 1) { const s = p.punch / (peakOf(out) + 1e-9); for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * s); }
      return out;
    },
  },
  {
    id: 'metal', family: 'drums', play: { held: false, ring: 9 }, drum: true,
    name: { en: 'Cymbal or jingles', es: 'Platillo o cascabeles' },
    about: { en: 'Hi-hats, rides, crashes, finger cymbals, sleigh bells.', es: 'Charles, platillos, crótalos, cascabeles.' },
    params: [
      num('edge', 'tone', 'Lowest tone', 'Tono más grave', 300, 9000, 2400, 'Hz', { log: true }), num('density', 'tone', 'Partials', 'Parciales', 3, 60, 40, '', { step: 1 }), num('ring', 'time', 'Ring', 'Resonancia', 0.008, 4, 0.55, 's', { log: true }), num('sizzle', 'breath', 'Sizzle', 'Siseo', 0, 1.5, 0.7), num('sizzleRing', 'breath', 'Sizzle ring', 'Resonancia del siseo', 0.004, 2, 0.3, 's', { log: true }), num('ping', 'strike', 'Ping', 'Ping', 0, 1.5, 0.4), num('hits', 'strike', 'Strokes', 'Golpes', 1, 12, 1, '', { step: 1, hint: ['Several small strokes make jingles', 'Varios golpes pequeños hacen cascabeles'] }), num('gap', 'strike', 'Time between strokes', 'Tiempo entre golpes', 0.004, 0.08, 0.011, 's', { log: true }), ...finish(1.4, 5),
    ],
    presets: [{ id: 'ride', name: { en: 'Ride', es: 'Ride' }, params: {} }, { id: 'hat', name: { en: 'Closed hat', es: 'Charles cerrado' }, params: { edge: 5200, ring: 0.02, sizzle: 1.1, sizzleRing: 0.022, ping: 0, seconds: 0.1 } }, { id: 'open', name: { en: 'Open hat', es: 'Charles abierto' }, params: { edge: 5200, ring: 0.15, sizzle: 1, sizzleRing: 0.16, ping: 0, seconds: 0.5 } }, { id: 'crash', name: { en: 'Crash', es: 'Crash' }, params: { ring: 1.1, sizzle: 0.9, sizzleRing: 0.6, ping: 0, density: 56, seconds: 2.6 } }, { id: 'zill', name: { en: 'Finger cymbals', es: 'Crótalos' }, params: { density: 5, ring: 0.5, sizzle: 0.05, ping: 1, seconds: 1.2 } }, { id: 'jingle', name: { en: 'Jingles', es: 'Cascabeles' }, params: { edge: 4200, density: 24, ring: 0.045, sizzle: 0.1, ping: 0, hits: 7, seconds: 0.42 } }],
    make(ctx, p) {
      const { n, rate, luck } = ctx, out = new Float32Array(n), each = Math.max(1, Math.round(p.density / p.hits)), top = Math.min(15000, p.edge * 5);
      for (let h = 0; h < p.hits; h++) {
        const from = Math.round(h * p.gap * (h ? luck.between(0.7, 1.3) : 0) * rate);
        for (let k = 0; k < each; k++) ring(out, rate, luck.between(p.edge, top), luck.between(0.3, 1) / Math.sqrt(each), p.ring * luck.between(0.4, 1.2), luck.between(0, 6), from);
      }
      for (let i = 0, soft = Math.round(0.0008 * rate); i < soft; i++) out[i] *= i / soft;
      const loud = peakOf(out);
      if (p.sizzle) mixInto(out, burst(ctx, p.sizzleRing, p.edge * 1.5, 16000), loud * p.sizzle * 1.4);
      if (p.ping) for (const [f, d, g] of [[1.31, 0.5, 1], [1.97, 0.3, 0.6], [2.87, 0.2, 0.4]]) ring(out, rate, p.edge * f, loud * p.ping * g * 0.6, d * Math.max(0.1, p.ring), luck.between(0, 6));
      return out;
    },
  },
  {
    id: 'organ', family: 'keys', play: { held: true, release: 0.12 },
    name: { en: 'Organ', es: 'Órgano' },
    about: { en: 'Added pipes or tone wheels, stop by stop.', es: 'Tubos o ruedas fónicas sumados, registro a registro.' },
    params: [
      ...[['s16', '16′', 0.3], ['s8', '8′', 1], ['s4', '4′', 0.6], ['s3', '2⅔′', 0.25], ['s2', '2′', 0.35], ['s1', '1′', 0.12]].map(([k, l, v]) => num(k, 'tone', l, l, 0, 1, v)), num('reediness', 'tone', 'Reeds', 'Lengüetas', 0, 1, 0), num('chiff', 'strike', 'Chiff', 'Soplo inicial', 0, 1, 0.3), num('click', 'strike', 'Key click', 'Clic de tecla', 0, 1, 0),
      num('attack', 'strike', 'Attack', 'Ataque', 0.003, 0.4, 0.03, 's', { log: true }), num('release', 'time', 'Dying away', 'Extinción', 0.02, 1, 0.12, 's', { log: true }), num('tremulant', 'motion', 'Tremulant', 'Trémolo', 0, 1, 0.15), num('speed', 'motion', 'Tremulant speed', 'Velocidad del trémolo', 0.5, 9, 5.5, 'Hz'), num('celeste', 'motion', 'Celeste', 'Celeste', 0, 12, 2, 'cents'), ...finish(5),
    ],
    presets: [{ id: 'positive', name: { en: 'Small pipe organ', es: 'Órgano positivo' }, params: {} }, { id: 'full', name: { en: 'Full organ', es: 'Órgano pleno' }, params: { s16: 0.8, s4: 0.9, s3: 0.5, s2: 0.7, s1: 0.4, reediness: 0.35, celeste: 4 } }, { id: 'wheels', name: { en: 'Tone wheels', es: 'Ruedas fónicas' }, params: { s16: 0.7, s4: 0.35, s3: 0.6, s2: 0.1, s1: 0.05, chiff: 0, click: 0.4, attack: 0.005, tremulant: 0.6, speed: 6.4 } }],
    make(ctx, p) {
      const { f0, n, rate, luck } = ctx, out = new Float32Array(n), env = swell(ctx, p.attack, p.release), stops = [[0.5, p.s16], [1, p.s8], [2, p.s4], [3, p.s3], [4, p.s2], [8, p.s1]].filter(([, g]) => g > 0.001), sides = p.celeste ? [-1, 1] : [0], shake = luck.between(0, TAU);
      for (const side of sides) for (const [q, g] of stops) {
        const f = f0 * q * 2 ** (side * p.celeste / 2400 * 1.5);
        if (f > rate * 0.4) continue;
        const cycles = new Float32Array(n).fill(f / rate);
        for (let i = 0; i < n; i++) cycles[i] *= 1 + 0.0035 * p.tremulant * Math.sin(TAU * p.speed * i / rate + shake);
        mixInto(out, harmonics(n, luck, cycles, Array.from({ length: p.reediness ? countTo(9000, f, 24) : 4 }, (_, k) => (k ? Math.max(0.1 ** k * 0.6, p.reediness * 0.8 / (k + 1)) : 1)), env, 0.1), g / sides.length);
      }
      for (let i = 0; i < n; i++) out[i] *= 1 - 0.28 * p.tremulant * (0.5 + 0.5 * Math.sin(TAU * p.speed * i / rate + shake + 1));
      const top = peakOf(out);
      if (p.chiff) mixInto(out, burst(ctx, 0.04, f0 * 2, f0 * 7), top * p.chiff * 0.35);
      if (p.click) mixInto(out, burst(ctx, 0.003, 800, 9000), top * p.click * 0.5);
      return out;
    },
  },
  {
    id: 'fm', family: 'synth', play: { held: false, ring: 1.2 },
    name: { en: 'Frequency modulation', es: 'Modulación de frecuencia' },
    about: { en: 'One tone shakes another: electric pianos, glass, hard basses, strange bells.', es: 'Un tono sacude a otro: pianos eléctricos, vidrio, bajos duros, campanas extrañas.' },
    params: [
      num('ratio', 'tone', 'Ratio', 'Proporción', 0.25, 14, 3.5, '×', { hint: ['Whole numbers sound harmonic, crooked ones like metal', 'Los enteros suenan armónicos; los demás, a metal'] }), num('depth', 'tone', 'Depth', 'Profundidad', 0, 12, 2.4), num('depthRing', 'time', 'Depth dies in', 'La profundidad cae en', 0.02, 6, 0.5, 's', { log: true }), num('floor', 'tone', 'Depth that stays', 'Profundidad que queda', 0, 1, 0), num('second', 'tone', 'Second pair', 'Segundo par', 0, 1, 0.35), num('secondRatio', 'tone', 'Ratio of the second', 'Proporción del segundo', 0.25, 14, 7, '×'), num('feedback', 'tone', 'Feedback', 'Realimentación', 0, 1, 0),
      num('attack', 'strike', 'Attack', 'Ataque', 0.001, 1.5, 0.0015, 's', { log: true }), num('ring', 'time', 'Ring', 'Resonancia', 0.05, 12, 1.4, 's', { log: true }), num('detune', 'motion', 'Detune', 'Desafinación', 0, 20, 5, 'cents'), ...finish(4),
    ],
    presets: [{ id: 'glass', name: { en: 'Glass bells', es: 'Campanas de vidrio' }, params: {} }, { id: 'epiano', name: { en: 'Electric piano', es: 'Piano eléctrico' }, params: { ratio: 1, depth: 1.6, depthRing: 0.7, second: 0.25, secondRatio: 14, ring: 1.6, detune: 3 } }, { id: 'bass', name: { en: 'Hard bass', es: 'Bajo duro' }, params: { ratio: 1, depth: 4.5, depthRing: 0.18, floor: 0.2, second: 0, feedback: 0.4, ring: 0.8, seconds: 2.4 }, play: { ring: 0.1 } }, { id: 'gong', name: { en: 'Gong', es: 'Gong' }, params: { ratio: 1.41, depth: 6, depthRing: 2.4, second: 0.6, secondRatio: 2.76, attack: 0.02, ring: 4, seconds: 7 } }],
    make(ctx, p) {
      const { f0, n, rate } = ctx, out = new Float32Array(n), w = TAU * f0 / rate, d2 = 2 ** (p.detune / 1200) * 2;
      let old = 0;
      for (let i = 0; i < n; i++) {
        const t = i / rate, depth = p.depth * (p.floor + (1 - p.floor) * Math.exp(-t / p.depthRing)), a = Math.sin(w * p.ratio * i + p.feedback * 1.4 * old);
        old = a;
        let y = Math.sin(w * i + depth * a) * Math.exp(-t / p.ring);
        if (p.second) y += p.second * Math.sin(w * d2 * i + depth * 0.42 * Math.sin(w * p.secondRatio * i)) * Math.exp(-t / (p.ring * 0.5));
        out[i] = y * Math.min(1, t / p.attack);
      }
      return out;
    },
  },
  {
    id: 'saw', family: 'synth', play: { held: true },
    name: { en: 'Analogue synthesizer', es: 'Sintetizador analógico' },
    about: { en: 'Rich waves through a moving filter: leads, basses, plucks and wide pads.', es: 'Ondas ricas por un filtro en movimiento: solos, bajos, punteos y colchones.' },
    params: [
      pick('wave', 'tone', 'Wave', 'Onda', [['saw', 'Saw', 'Sierra'], ['square', 'Square', 'Cuadrada'], ['triangle', 'Triangle', 'Triángulo']], 'saw'), num('voices', 'tone', 'Oscillators', 'Osciladores', 1, 7, 3, '', { step: 1 }), num('detune', 'tone', 'Detune', 'Desafinación', 0, 40, 8, 'cents'), num('octave', 'tone', 'Octave above', 'Octava superior', 0, 1, 0), num('sub', 'tone', 'Deep sine', 'Seno grave', 0, 1.5, 0), num('noise', 'tone', 'Noise', 'Ruido', 0, 0.6, 0),
      num('cutoff', 'filter', 'Cutoff', 'Corte', 60, 12000, 1400, 'Hz', { log: true }), num('sweep', 'filter', 'Opening', 'Apertura', 0, 10000, 3000, 'Hz', { hint: ['How far the filter opens at the beginning of the note', 'Cuánto se abre el filtro al empezar la nota'] }), num('sweepTime', 'filter', 'Closing time', 'Tiempo de cierre', 0.02, 4, 0.35, 's', { log: true }), num('resonance', 'filter', 'Resonance', 'Resonancia del filtro', 0, 0.95, 0.1), num('sway', 'filter', 'Sway', 'Vaivén', 0, 1, 0, '', { hint: ['Slow opening and closing', 'Abrir y cerrar despacio'] }),
      num('attack', 'strike', 'Attack', 'Ataque', 0.001, 2, 0.012, 's', { log: true }), num('decay', 'time', 'Decay', 'Caída', 0.03, 8, 8, 's', { log: true, hint: ['Short: plucked. 8 s: stays', 'Corta: punteado. 8 s: se mantiene'] }), num('release', 'time', 'Dying away', 'Extinción', 0.03, 2, 0.15, 's', { log: true }), num('drive', 'finish', 'Drive', 'Saturación', 1, 6, 1, '×'), ...vibrato(0, 5.4, 0.45), ...finish(3),
    ],
    presets: [{ id: 'lead', name: { en: 'Lead', es: 'Solo' }, params: { vibrato: 10 } }, { id: 'pad', name: { en: 'Wide pad', es: 'Colchón amplio' }, params: { voices: 5, detune: 12, octave: 0.5, cutoff: 900, sweep: 0, sway: 0.6, attack: 0.7, release: 1.1, seconds: 6 } }, { id: 'pluck', name: { en: 'Pluck', es: 'Punteo' }, params: { detune: 9, cutoff: 500, sweep: 6500, sweepTime: 0.085, attack: 0.002, decay: 0.34, seconds: 1.3 }, play: { held: false, ring: 0.5 } }, { id: 'sub', name: { en: 'Deep bass', es: 'Bajo profundo' }, params: { voices: 2, detune: 5, sub: 1.2, cutoff: 220, sweep: 900, sweepTime: 0.16, attack: 0.006, drive: 1.5, seconds: 2.4 } }, { id: 'chip', name: { en: 'Square', es: 'Cuadrada' }, params: { wave: 'square', voices: 1, detune: 0, cutoff: 6000, sweep: 0 } }],
    make(ctx, p) {
      const { f0, n, rate, luck } = ctx, out = new Float32Array(n), cycles = track(ctx, { ...p, drift: p.drift * 0.4 }), list = [];
      for (let v = 0; v < p.voices; v++) { const c = p.voices > 1 ? p.detune * (2 * v / (p.voices - 1) - 1) : 0; list.push([2 ** (c / 1200), 1]); if (p.octave) list.push([2.003 * 2 ** (-c / 1200), p.octave]); }
      for (const [q, g] of list) {
        let ph = luck.next(), tri = 0;
        for (let i = 0; i < n; i++) {
          const dt = Math.min(0.49, cycles[i] * q);
          ph += dt; if (ph >= 1) ph -= 1;
          let y;
          if (p.wave === 'saw') y = 2 * ph - 1 - smooth(ph, dt);
          else { const half = ph + 0.5 >= 1 ? ph - 0.5 : ph + 0.5; y = (ph < 0.5 ? 1 : -1) + smooth(ph, dt) - smooth(half, dt); if (p.wave === 'triangle') { tri = tri * 0.9995 + 4 * dt * y; y = tri; } }
          out[i] += y * g;
        }
      }
      scale(out, 1 / Math.sqrt(list.length));
      if (p.noise) mixInto(out, whiteNoise(n, luck), p.noise);
      const key = Math.min(4, f0 / 261) ** 0.5, turn = luck.between(0, TAU);
      sweep(out, rate, (i) => { const t = i / rate; return (p.cutoff * key + p.sweep * Math.exp(-t / p.sweepTime)) * (1 + 0.6 * p.sway * Math.sin(TAU * 0.35 * t + turn)); }, p.resonance);
      for (let i = 0, ph = 0; i < n; i++) { ph += cycles[i]; if (p.sub) out[i] += p.sub * Math.sin(TAU * ph); }
      const env = swell(ctx, p.attack, p.release);
      for (let i = 0; i < n; i++) out[i] *= env[i] * (p.decay < 7.9 ? Math.exp(-i / rate / p.decay) : 1);
      if (p.drive > 1) { const s = p.drive / (peakOf(out) + 1e-9); for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * s); }
      return out;
    },
  },
  {
    id: 'noise', family: 'drums', play: { held: false, ring: 9 }, drum: true,
    name: { en: 'Noise', es: 'Ruido' },
    about: { en: 'Shakers, brushes, claps, wind and waves.', es: 'Maracas, escobillas, palmas, viento y olas.' },
    params: [
      num('centre', 'filter', 'Centre', 'Centro', 80, 12000, 4500, 'Hz', { log: true }), num('width', 'filter', 'Width', 'Anchura', 0.05, 1, 0.6), num('slide', 'filter', 'Slide', 'Deslizamiento', -3, 3, 0, 'oct', { hint: ['How far the centre moves until the end', 'Cuánto se mueve el centro hasta el final'] }), num('attack', 'strike', 'Attack', 'Ataque', 0.0005, 2, 0.02, 's', { log: true }), num('ring', 'time', 'Ring', 'Resonancia', 0.005, 6, 0.09, 's', { log: true }), num('hits', 'strike', 'Strokes', 'Golpes', 1, 8, 1, '', { step: 1 }), num('gap', 'strike', 'Time between strokes', 'Tiempo entre golpes', 0.005, 0.1, 0.011, 's', { log: true }), num('waves', 'motion', 'Waves', 'Oleaje', 0, 1, 0), ...finish(0.3, 8),
    ],
    presets: [{ id: 'brush', name: { en: 'Brush', es: 'Escobilla' }, params: {} }, { id: 'shaker', name: { en: 'Shaker', es: 'Maraca' }, params: { centre: 7500, attack: 0.05, ring: 0.05, seconds: 0.16 } }, { id: 'clap', name: { en: 'Clap', es: 'Palmada' }, params: { centre: 2100, width: 0.8, attack: 0.0006, ring: 0.07, hits: 3, seconds: 0.35 } }, { id: 'wind', name: { en: 'Wind', es: 'Viento' }, params: { centre: 420, width: 0.4, attack: 1.2, ring: 6, waves: 0.8, seconds: 6 } }],
    make(ctx, p) {
      const { n, rate, luck } = ctx, out = whiteNoise(n, luck), centre = (i) => p.centre * 2 ** (p.slide * i / n), walk = p.waves ? wander(n, 1.1, luck, rate) : null;
      sweep(out, rate, (i) => centre(i) * 2 ** (2.2 * p.width), 0, 'low');
      sweep(out, rate, (i) => centre(i) / 2 ** (2.2 * p.width), 0, 'high');
      for (let i = 0; i < n; i++) {
        const t = i / rate, stroke = Math.min(p.hits - 1, Math.floor(t / p.gap)), since = t - stroke * p.gap, last = stroke === p.hits - 1;
        out[i] *= Math.min(1, since / p.attack) * Math.exp(-Math.max(0, since - p.attack) / (last ? p.ring : Math.min(p.ring, p.gap * 0.6))) * (walk ? Math.max(0.05, 1 - p.waves * 0.5 + p.waves * 0.5 * walk[i]) : 1);
      }
      return out;
    },
  },
];

/** The finish every model shares: tone, warmth. */
export function finishSound(x, p, rate) {
  if (p.low) run(biquad('lowshelf', 220, rate, { gain: p.low }), x);
  if (p.high) run(biquad('highshelf', 3200, rate, { gain: p.high }), x);
  if (p.warmth) { const s = (1 + 3 * p.warmth) / (peakOf(x) + 1e-9); for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * s); }
  return x;
}
