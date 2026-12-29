// Something to play on: piano keys for mouse, fingers, the computer keyboard and MIDI. A drum kit is struck on its own list; here it only gets the computer keys (its signs) and MIDI.
import { h, icon, iconButton, clamp, perFrame, refill } from './dom.js';
import { noteName } from '../core/theory.js';
import { t } from './words.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
/** Places on the computer keyboard (not letters, so that it is the same on every layout) → half tones above the lowest C. */
const PLACES = ['KeyA', 'KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyF', 'KeyT', 'KeyG', 'KeyY', 'KeyH', 'KeyU', 'KeyJ', 'KeyK', 'KeyO', 'KeyL', 'KeyP', 'Semicolon'];
const busy = () => { const a = document.activeElement; return a && (a.isContentEditable || /^(TEXTAREA|SELECT)$/.test(a.tagName) || (a.tagName === 'INPUT' && a.type !== 'range')) || document.querySelector('dialog[open], .veil'); };

/** hooks: { down(note, velocity), up(note) }. set({ reach, drums, colour }) */
export function createKeyboard(hooks) {
  const keys = h('div.keys'), midiName = h('span.midi', { hidden: true }), range = h('output'), el = h('div.keyboard', { role: 'group', 'aria-label': t('keyboard') }, h('div.key-tools', {}, iconButton('left', t('octaveDown'), () => move(-12)), range, iconButton('right', t('octaveUp'), () => move(12)), midiName), keys);
  let low = 48, count = 25, set = { reach: [0, 127] }, buttons = new Map();
  const held = new Map();                                                         // finger, key or MIDI note → sounding note
  function press(source, note, velocity) { if (held.get(source) === note) return; lift(source); held.set(source, note); buttons.get(note)?.classList.add('down'); hooks.down(note, velocity); }
  function lift(source) { if (!held.has(source)) return; const note = held.get(source); held.delete(source); if (![...held.values()].includes(note)) { buttons.get(note)?.classList.remove('down'); hooks.up(note); } }
  function move(by) { low = clamp(low + by, 12, 108 - 12); build(); }

  function build() {
    buttons = new Map();
    el.classList.toggle('pads', !!set.drums);
    if (set.drums) {
      return;
    }
    const wide = keys.clientWidth || el.clientWidth || 800, whites = clamp(Math.floor(wide / (matchMedia('(pointer: coarse)').matches ? 42 : 34)), 8, 52), last = low + Math.floor(whites / 7) * 12 + [0, 0, 2, 4, 5, 7, 9][whites % 7];
    count = Math.min(127, last) - low + (whites % 7 ? 1 : 0);
    const list = [], shown = Array.from({ length: count }, (_, k) => low + k), nWhite = shown.filter((m) => !BLACK.has(m % 12)).length, w = 100 / nWhite;
    let x = 0;
    for (const m of shown) {
      const black = BLACK.has(m % 12), c = m % 12 === 0, k = h(`button.${black ? 'black' : 'white'}`, { type: 'button', tabIndex: -1, 'aria-label': noteName(m), data: { note: m }, style: black ? { left: `${x - w * 0.31}%`, width: `${w * 0.62}%` } : { left: `${x}%`, width: `${w}%` } }, c ? h('span', {}, noteName(m)) : null);
      k.classList.toggle('out', m < set.reach[0] || m > set.reach[1]);
      if (!black) x += w;
      list.push(k); buttons.set(m, k);
    }
    refill(keys, list);
    range.textContent = `${noteName(low)} – ${noteName(low + count - 1)}`;
  }
  // fingers slide from key to key
  const under = (e) => { const b = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-note]'); return b && keys.contains(b) ? b : null; };
  const strength = (e, b) => { const r = b.getBoundingClientRect(); return clamp(0.35 + 0.6 * (e.clientY - r.top) / r.height, 0.35, 0.95); };
  keys.addEventListener('pointerdown', (e) => { const b = under(e); if (!b || e.button) return; e.preventDefault(); keys.setPointerCapture(e.pointerId); press(`p${e.pointerId}`, +b.dataset.note, strength(e, b)); });
  keys.addEventListener('pointermove', (e) => { if (!held.has(`p${e.pointerId}`)) return; const b = under(e); if (b) press(`p${e.pointerId}`, +b.dataset.note, strength(e, b)); });
  for (const k of ['pointerup', 'pointercancel']) keys.addEventListener(k, (e) => lift(`p${e.pointerId}`));
  keys.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && e.target.dataset.note) { e.preventDefault(); e.stopPropagation(); press('enter', +e.target.dataset.note, 0.7); } });
  keys.addEventListener('keyup', () => lift('enter'));
  const down = (e) => {
    if (!el.isConnected || e.ctrlKey || e.metaKey || e.altKey || e.repeat || busy()) return;
    if (set.drums) { const d = set.drums.findIndex((x) => x.sign === e.key); if (d >= 0) { e.preventDefault(); press(`k${e.code}`, set.drums[d].n ?? d, 0.8); } return; }
    if (e.code === 'KeyZ' || e.code === 'KeyX') { move(e.code === 'KeyZ' ? -12 : 12); return; }
    const n = PLACES.indexOf(e.code); if (n < 0) return;
    e.preventDefault(); press(`k${e.code}`, Math.ceil(low / 12) * 12 + n + (count > 30 ? 12 : 0), 0.7);
  }, up = (e) => lift(`k${e.code}`), blur = () => { for (const s of [...held.keys()]) lift(s); };
  addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur);
  const sized = new ResizeObserver(perFrame(() => { if (keys.clientWidth) build(); })); sized.observe(keys);

  // MIDI, where the browser has it and the person has already allowed it; otherwise a button asks for it
  let midi = null;
  function listen() { const names = []; for (const input of midi.inputs.values()) { names.push(input.name); input.onmidimessage = ({ data: [status, note, velocity] }) => { const what = status & 0xf0; if (what === 0x90 && velocity) press(`m${note}`, set.drums ? set.drums[note % 12 % set.drums.length].n ?? note % 12 : note, velocity / 127); else if (what === 0x80 || what === 0x90) lift(`m${note}`); }; } midiName.hidden = !names.length; refill(midiName, icon('plug', 16), t('midi', { x: names.join(', ') })); }
  async function askMidi() { try { midi = await navigator.requestMIDIAccess(); midi.onstatechange = listen; listen(); return true; } catch { return false; } }
  if (navigator.requestMIDIAccess) (navigator.permissions?.query({ name: 'midi' }) || Promise.reject()).then((p) => { if (p.state === 'granted') askMidi(); else if (p.state === 'prompt') { const ask = h('button.plain.midi-ask', { type: 'button', onclick: async () => { ask.remove(); await askMidi(); } }, icon('plug', 18), 'MIDI'); el.firstChild.append(ask); } }).catch(() => {});

  return {
    el, get low() { return low; }, get count() { return count; },
    set(next) { const fresh = next.id !== set.id; set = { reach: [0, 127], ...next }; el.style.setProperty('--c', next.colour); if (fresh && !next.drums) { const [a, b] = set.reach; low = clamp(Math.floor(((a + b) / 2 - 16) / 12) * 12, 12, 84); } build(); },
    show(note, on) { buttons.get(note)?.classList.toggle('down', on); },
    end() { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur); sized.disconnect(); if (midi) for (const i of midi.inputs.values()) i.onmidimessage = null; },
  };
}
