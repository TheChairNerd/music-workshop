// The colours on screen belong to the instruments. Every family has its own range of hues; within it, each instrument has its place.
import { hash } from '../core/random.js';

/** family → [first hue, last hue, chroma, lightness] in OKLCH */
const RANGES = { bowed: [20, 42, 0.125, 0.70], plucked: [54, 82, 0.115, 0.77], brass: [94, 108, 0.135, 0.83], keys: [88, 98, 0.038, 0.89], wind: [140, 172, 0.095, 0.77], bell: [196, 216, 0.075, 0.82], synth: [238, 266, 0.10, 0.73], voice: [350, 372, 0.095, 0.76], drums: [66, 76, 0.018, 0.74] };
const ORDER = { bowed: ['drone', 'viols', 'fiddle'], plucked: ['oud', 'drive', 'lute', 'bass', 'guitar', 'harp', 'dulcimer'], brass: ['horn', 'brass'], keys: ['piano'], wind: ['reed', 'clarinet', 'flute', 'ney'], bell: ['bell', 'glass'], synth: ['pluck', 'lead', 'pad', 'sub'], voice: ['hum', 'choir'], drums: ['skin'] };

function toHex(L, C, H) {
  const a = C * Math.cos(H * Math.PI / 180), b = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return `#${linear.map((x) => { const v = Math.min(1, Math.max(0, x)), g = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; return Math.round(g * 255).toString(16).padStart(2, '0'); }).join('')}`;
}
const known = new Map();
/** The colour of an instrument, as #rrggbb. */
export function colourOf(id, family = 'plucked') {
  const key = `${id}/${family}`;
  if (!known.has(key)) {
    const [from, to, chroma, light] = RANGES[family] || RANGES.synth, order = ORDER[family] || [], n = order.indexOf(id), u = n >= 0 ? (order.length > 1 ? n / (order.length - 1) : 0.5) : (hash(id) % 1000) / 1000, shade = n >= 0 ? (n % 2 ? 0.035 : -0.025) : ((hash(id, 'l') % 100) / 100 - 0.5) * 0.09;
    known.set(key, toHex(light + shade, chroma, from + (to - from) * u));
  }
  return known.get(key);
}
export const familyColour = (family) => { const [from, to, chroma, light] = RANGES[family] || RANGES.synth; return toHex(light, chroma, (from + to) / 2); };
/** '#rrggbb' and 0..1 → a colour with transparency */
export function veil(hex, alpha) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`; }
