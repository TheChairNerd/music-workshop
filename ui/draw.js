// Notes as pictures: the small piano rolls in the blocks of the arrangement.
import { write } from '../core/write.js';
import { signsOf } from '../core/perform.js';
import { resolve } from '../core/layers.js';
import { barsOf } from '../core/notation.js';
import { paint, clamp } from './dom.js';
import { veil } from './colour.js';

/** How the instruments of the library are asked while writing. */
export const writing = (song, instrument) => ({ detail: true, reach: (name) => instrument(resolve(song, name))?.play?.reach, signs: (name) => signsOf(instrument(resolve(song, name))) });

/** Notes of one layer in one section, and what it spans. Everything the pictures need, worked out once per version of the song. */
export function notesOf(song, layers, instrument) {
  const how = writing(song, instrument), out = new Map();
  for (const layer of layers) {
    const all = [];
    for (const [name, parts] of Object.entries(layer.sections)) {
      const notes = write(song, name, [layer.tag], how).notes.filter((n) => parts.includes(n.part));
      out.set(`${layer.id}@${name}`, { notes, steps: barsOf(song.sections[name]) * song.bar });
      all.push(...notes);
    }
    const drums = [...new Set(all.filter((n) => n.skin !== undefined).map((n) => n.skin))].sort((a, b) => a - b), high = all.filter((n) => n.m !== undefined).map((n) => n.m);
    out.set(layer.id, { drums, low: Math.min(...high), high: Math.max(...high), loud: Math.max(...all.map((n) => n.v), 0.01) });
  }
  return out;
}

export function drawBlock(canvas, { width, height, notes, steps, span, colour, on, bar }) {
  const g = paint(canvas, width, height), px = width / steps, top = 5, room = height - 10;
  g.fillStyle = veil(colour, on ? 0.12 : 0.05);
  for (let x = bar; x < steps; x += bar) g.fillRect(Math.round(x * px), 0, 1, height);
  if (span.drums.length) {
    const lane = Math.min(9, room / span.drums.length), y0 = top + (room - lane * span.drums.length) / 2;
    for (const n of notes) { const y = y0 + (span.drums.length - 1 - span.drums.indexOf(n.skin)) * lane, w = clamp(px * 0.55, 1.5, 5); g.fillStyle = veil(colour, on ? 0.45 + 0.55 * n.v / span.loud : 0.22); g.fillRect(n.at * px + 0.5, y + lane * 0.12, w, Math.max(1.5, lane * 0.76)); }
    return;
  }
  const rows = Math.max(7, span.high - span.low + 1), size = clamp(room / rows, 2, 6), usable = room - size;
  for (const n of notes) {
    const y = top + usable * (1 - (n.m - span.low) / Math.max(1, rows - 1)) - (rows > span.high - span.low + 1 ? usable * (rows - (span.high - span.low + 1)) / 2 / Math.max(1, rows - 1) : 0);
    g.fillStyle = veil(colour, on ? 0.5 + 0.5 * n.v / span.loud : 0.22);
    g.fillRect(n.at * px + 0.5, y, Math.max(1.5, n.len * px - 1), size);
  }
}
