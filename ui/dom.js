// Building the page out of nodes. Text always goes in as text, never as markup: names come from files.

/** h('button.small', { onclick, title, 'aria-label': … }, child, 'text', [more]) */
export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.'), el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  set(el, props);
  put(el, ...children);
  return el;
}
export function set(el, props) {
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [name, value] of Object.entries(v)) el.style.setProperty(name, value);
    else if (k === 'class') el.classList.add(...String(v).split(' ').filter(Boolean));
    else if (k === 'data') Object.assign(el.dataset, v);
    else if (k in el && !k.startsWith('aria') && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v);
  }
  return el;
}
export function put(el, ...children) {
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
export function refill(el, ...children) { el.replaceChildren(); return put(el, ...children); }

const SVG = 'http://www.w3.org/2000/svg';
/** Small drawings, 24 × 24, drawn as lines. A name maps to path data; "f:" marks a filled shape. */
const DRAWINGS = {
  play: ['f:M7 4.5v15l12.5-7.5z'], pause: ['f:M6.5 5h4v14h-4zM13.5 5h4v14h-4z'], stop: ['f:M6 6h12v12H6z'], start: ['M6 5v14', 'f:M19 5v14l-10-7z'], loop: ['M5 12V9.5A3.5 3.5 0 0 1 8.5 6H18', 'M15 3l3 3-3 3', 'M19 12v2.5A3.5 3.5 0 0 1 15.5 18H6', 'M9 21l-3-3 3-3'],
  undo: ['M9 7H15a5 5 0 0 1 0 10H8', 'M12 3.5L8.5 7 12 10.5'], redo: ['M15 7H9a5 5 0 0 0 0 10h7', 'M12 3.5L15.5 7 12 10.5'], plus: ['M12 5v14M5 12h14'], minus: ['M5 12h14'], close: ['M6 6l12 12M18 6L6 18'], down: ['M6 9.5l6 6 6-6'], up: ['M6 14.5l6-6 6 6'], left: ['M14.5 6l-6 6 6 6'], right: ['M9.5 6l6 6-6 6'], check: ['M5 12.5l4.5 4.5L19 7'],
  pencil: ['M5 19l1-4L16 5l3 3L9 18z', 'M14 7l3 3'], copy: ['M9 9h10v10H9z', 'M15 9V5H5v10h4'], trash: ['M5 7h14', 'M9 7V4.5h6V7', 'M7 7l1 12.5h8L17 7'], menu: ['M4 7h16M4 12h16M4 17h16'], more: ['f:M5 10.5h3v3H5zM10.5 10.5h3v3h-3zM16 10.5h3v3h-3z'], search: ['M10.5 5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z', 'M15 15l4.5 4.5'], save: ['M12 4v11', 'M7.5 11l4.5 4.5 4.5-4.5', 'M5 19.5h14'], open: ['M12 15.5V4.5', 'M7.5 9L12 4.5 16.5 9', 'M5 19.5h14'], braces: ['M9 4.5c-3 0-2 3-2 5s-2 2.5-2 2.5 2 .5 2 2.5-1 5 2 5', 'M15 4.5c3 0 2 3 2 5s2 2.5 2 2.5-2 .5-2 2.5 1 5-2 5'],
  mic: ['M12 4a2.5 2.5 0 0 0-2.5 2.5v5a2.5 2.5 0 0 0 5 0v-5A2.5 2.5 0 0 0 12 4z', 'M6.5 11.5a5.5 5.5 0 0 0 11 0', 'M12 17v3'], record: ['f:M12 6.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z'], file: ['M7 4h7l4 4v12H7z', 'M14 4v4h4'], speaker: ['f:M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M15 9.5a3.5 3.5 0 0 1 0 5', 'M17.5 7a7 7 0 0 1 0 10'], warn: ['M12 4.5L21 19.5H3z', 'M12 10v4.5', 'M12 17v.5'], link: ['M4 12h4l2-5 4 10 2-5h4'], plug: ['M9 4v5M15 4v5', 'M6.5 9h11v2a5.5 5.5 0 0 1-11 0z', 'M12 16.5V20'], fit: ['M4 6v12M20 6v12', 'M7 12h10', 'M9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5'], dice: ['M5 5h14v14H5z', 'f:M8 8h2v2H8zM14 14h2v2h-2zM11 11h2v2h-2z'], turn: ['M4 14c2-6 5-6 8-2s6 4 8-2'], split: ['M12 4v16', 'M8 9l-3 3 3 3M16 9l3 3-3 3'], layers: ['M12 4l8 4-8 4-8-4z', 'M4 12l8 4 8-4', 'M4 16l8 4 8-4'], grid: ['M4 4h16v16H4z', 'M4 9.3h16M4 14.7h16M9.300 4v16M14.700 4v16'],
  // families
  plucked: ['M10 13.5a4.200 4.200 0 1 0 .1 0z', 'M13 14.5L19.5 5', 'M17.5 4l3 2', 'M10 16.5v2.5'], keys: ['M4 6h16v12H4z', 'M9.300 12v6M14.700 12v6', 'f:M8 6h2.600v6.5H8zM13.400 6H16v6.5h-2.600z'], bowed: ['M8 4c4 1 3 5 1.5 6.5C8 12 8 13 9.5 14.5 11 16 12 19 8 20', 'M16 4c-4 1-3 5-1.5 6.5 1.5 1.5 1.5 2.5 0 4C13 16 12 19 16 20', 'M12 2.5v19'], wind: ['M3.5 14.5L18 6.5l2.5 4L6 18.5z', 'f:M9 13.7h1.600v1.600H9zM12 12h1.600v1.600H12zM15 10.3h1.600v1.600H15z'], brass: ['M4 10.5h6c3 0 6-1.5 9.5-5v13c-3.5-3.5-6.5-5-9.5-5H4z', 'M7 13.5v3.5h4v-3.5'], voice: ['M12 4a3.5 3.5 0 1 0 .1 0z', 'M5 20c0-4.5 3-7 7-7s7 2.5 7 7'], bell: ['M12 4c-4 0-5 4-5 8 0 2.5-2 4-2 4h14s-2-1.5-2-4c0-4-1-8-5-8z', 'M10.5 19h3'], synth: ['M3 15l4-7v7l4-7v7l4-7v7l4-7v7'], drums: ['M4.5 8.5c0-1.700 3.400-3 7.5-3s7.5 1.300 7.5 3-3.400 3-7.5 3-7.5-1.300-7.5-3z', 'M4.5 8.5v7c0 1.700 3.400 3 7.5 3s7.5-1.300 7.5-3v-7'],
};
export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', size); svg.setAttribute('height', size); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('icon');
  for (const d of DRAWINGS[name] || DRAWINGS.warn) {
    const p = document.createElementNS(SVG, 'path'), filled = d.startsWith('f:');
    p.setAttribute('d', filled ? d.slice(2) : d);
    if (filled) p.setAttribute('class', 'filled');
    svg.append(p);
  }
  return svg;
}

/** A button with an icon; the name is always there for screen readers and as a tooltip. */
export const iconButton = (name, label, onclick, more = {}) => h('button.icon-button', { type: 'button', title: label, 'aria-label': label, onclick, ...more }, icon(name, more.size));

/** Sizes a canvas to its box in real pixels and gives its drawing context, scaled to CSS pixels. */
export function paint(canvas, width, height) {
  const ratio = Math.min(2, window.devicePixelRatio || 1), w = Math.max(1, Math.round(width * ratio)), hh = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; canvas.style.width = `${width}px`; canvas.style.height = `${height}px`; }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  return g;
}
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const clock = (seconds, tenths = false) => { const s = Math.max(0, seconds), m = Math.floor(s / 60), rest = s - m * 60; return `${m}:${tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0')}`; };
/** Runs at most once per frame. */
export function perFrame(run) { let waiting = false; return () => { if (waiting) return; waiting = true; requestAnimationFrame(() => { waiting = false; run(); }); }; }
/** A tiny post office. */
export function emitter() {
  const all = new Map();
  return { on(name, f) { if (!all.has(name)) all.set(name, new Set()); all.get(name).add(f); return () => all.get(name).delete(f); }, emit(name, ...args) { for (const f of [...(all.get(name) || [])]) f(...args); } };
}
