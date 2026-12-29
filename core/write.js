// Song → notes. This gives exactly the notes the game plays (test/core.check.mjs compares every section with the game's own `write()`).
import { degree } from './theory.js';
import { SKINS, splitBars, splitChords, kindOf, readHits } from './notation.js';

/** What each instrument of the game can play well, as midi numbers. Instruments of the library bring their own. */
export const REACH = {
  lute: [42, 80], oud: [35, 67], dulcimer: [51, 90], harp: [39, 84], flute: [64, 92], ney: [52, 79], reed: [54, 81], horn: [42, 69],
  fiddle: [52, 84], viols: [35, 69], drone: [35, 53], choir: [42, 64], hum: [42, 63], bell: [54, 76], piano: [30, 89], brass: [43, 79],
  clarinet: [50, 84], bass: [27, 52], guitar: [40, 77], drive: [36, 57], lead: [55, 84], pluck: [46, 82], sub: [26, 50], pad: [40, 68], glass: [60, 88],
};

/** Moves a part by whole octaves until it fits the instrument; single notes that still stick out are folded in. Returns the shift. */
function seat(notes, reach) {
  if (!reach) return 0;
  const [low, high] = reach;
  const outside = (shift) => notes.reduce((n, o) => n + (o.m + shift < low || o.m + shift > high ? 1 : 0), 0);
  let best = 0;
  for (const shift of [0, -12, 12, -24, 24]) if (outside(shift) < outside(best)) best = shift;
  for (const o of notes) {
    o.m += best;
    while (o.m > high) o.m -= 12;
    while (o.m < low) o.m += 12;
  }
  return best;
}

/** How hard a step of a bar is struck. */
const drumAccent = (k, bar) => (k === 0 ? 1.1 : k % (bar === 6 ? 3 : 4) ? 0.72 : 0.92);
const lineAccent = (k) => (k === 0 ? 1.06 : k % 2 ? 0.86 : 0.95);
/** Chords on the fifth degree and above stand below the key note, so that harmony stays together. */
const rootOf = (r) => (r > 4 ? r - 7 : r);

/**
 * Writes one section out as notes { at, len (steps), i, m (midi) or skin, v, … }, ordered in time.
 * options: hands (instrument swaps), reach(name) → [low, high], signs(kit) → { sign: number }, detail: true adds `part` to every note.
 */
export function write(song, name, tags, options = {}) {
  const { hands = {}, reach = (i) => REACH[i], signs = () => SKINS, detail = false } = options;
  const section = song.sections[name], chords = splitChords(section.chords), bars = chords.length, bar = song.bar;
  const all = [], shifts = {};

  section.parts.forEach((part, index) => {
    if (!tags.includes(part.tag)) return;
    const swap = hands[part.i] && !(part.i === 'fiddle' && tags.includes('reed'));
    const i = part.i && (swap ? hands[part.i] : part.i);
    const kind = kindOf(part), keyNote = song.key + 12 * part.oct;
    const notes = kind === 'd' ? drums(part, i, bars, bar, signs)
      : kind === 'p' ? pad(part, i, chords, bar, song, keyNote)
        : line(part, i, kind, chords, bar, song, keyNote);
    if (kind !== 'd') shifts[index] = seat(notes, reach(i));
    if (detail) for (const n of notes) n.part = index;
    all.push(...notes);
  });
  const written = { notes: all.sort((a, b) => a.at - b.at), steps: bars * bar };
  if (detail) written.shifts = shifts;
  return written;
}

function drums(part, i, bars, bar, signs) {
  const notes = [], pattern = splitBars(part.d), numbers = i ? signs(i) : SKINS;
  for (let b = 0; b < bars; b++) {
    pattern[b % pattern.length].forEach((sign, k) => {
      for (const hit of readHits(sign)) {
        const note = { at: b * bar + k, len: 1, skin: numbers[hit], v: part.v * drumAccent(k, bar) };
        if (i) note.i = i;
        notes.push(note);
      }
    });
  }
  return notes;
}

function pad(part, i, chords, bar, song, keyNote) {
  const notes = [], degrees = part.p.split(' ').map(Number), longest = Math.floor(5.2 / song.step);      // a bow or a breath lasts about five seconds
  let last = null;
  chords.forEach((written, b) => {
    const roots = part.root ? [part.root] : written, len = bar / roots.length;
    roots.forEach((r, half) => {
      const at = b * bar + half * len;
      if (last && last.root === r && last.len + len <= last.max) {                    // the same chord again: the notes stay down
        for (const n of last.notes) n.len += len;
        last.len += len;
        return;
      }
      const held = degrees.map((d) => ({ at, len, i, m: keyNote + degree(song.mode, rootOf(r) + d - 1), v: part.v, slow: true }));
      notes.push(...held);
      last = { root: r, len, max: longest, notes: held };
    });
  });
  return notes;
}

function line(part, i, kind, chords, bar, song, keyNote) {
  const notes = [], pattern = kind === 'a';
  const written = pattern ? chords.map(() => part.a.trim().split(/\s+/)) : splitBars(part.n);
  let open = [];
  written.forEach((signs, b) => signs.forEach((sign, k) => {
    if (sign === '_') { for (const n of open) n.len++; return; }
    open = [];
    if (sign === '.') return;
    const turn = sign[0] === '~';
    let root = 0;
    if (pattern) { const chord = chords[b]; root = rootOf(chord[Math.floor(k / bar * chord.length)]) - 1; }
    for (const word of (turn ? sign.slice(1) : sign).split('+')) {
      const n = parseInt(word, 10) - (word.endsWith(',') ? 7 : 0) + root;
      const note = {
        at: b * bar + k, len: 1, i, m: keyNote + degree(song.mode, n), v: part.v * lineAccent(k),
        turn: turn || undefined, up: degree(song.mode, n + 1) - degree(song.mode, n), may: part.turn, ring: pattern,
      };
      open.push(note);
      notes.push(note);
    }
  }));
  return notes;
}
