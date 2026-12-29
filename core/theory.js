// Scales, degrees and names of notes. No sound, no files.

/** Half tones above the key note for the seven degrees of each scale. */
export const MODES = {
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixo: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  lydian: [0, 2, 4, 6, 7, 9, 11],
};

/** Degree of the scale (1 = key note, 8 = an octave above, 0 = one step below) → half tones above the key note. */
export function degree(mode, n) {
  const scale = MODES[mode], i = n - 1, octave = Math.floor(i / 7);
  return scale[i - octave * 7] + 12 * octave;
}

/** Half tones above the key note → the nearest degree at or below, and whether it is exactly a note of the scale. */
export function degreeOf(mode, semitones) {
  const octave = Math.floor(semitones / 12), rest = semitones - octave * 12, scale = MODES[mode];
  let i = 6;
  while (i > 0 && scale[i] > rest) i--;
  return { n: i + 1 + octave * 7, exact: scale[i] === rest };
}

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

/** Would this key be written with flats? Decided by the major scale with the same notes. */
export function usesFlats(mode, key) {
  const parent = { dorian: 10, mixo: 5, aeolian: 3, ionian: 0, lydian: 7 }[mode] ?? 0;
  return [5, 10, 3, 8, 1].includes((key + parent) % 12);
}
export function pitchClass(midi, flats = true) {
  return (flats ? FLAT : SHARP)[((midi % 12) + 12) % 12];
}
/** 62 → "D4" */
export function noteName(midi, flats = true) {
  const m = Math.round(midi);
  return pitchClass(m, flats) + (Math.floor(m / 12) - 1);
}
/** "D4", "Eb3", "F#5" or "62" → midi number, or null. */
export function noteNumber(text) {
  const s = String(text).trim();
  if (/^\d{1,3}$/.test(s)) return +s <= 127 ? +s : null;
  const m = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(s);
  if (!m) return null;
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()];
  const n = base + (/[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0) + 12 * (+m[3] + 1);
  return n >= 0 && n <= 127 ? n : null;
}

/** The triad that stands on a degree of the scale: its name ("Dm") and its Roman number ("i"). */
export function chordName(mode, key, root) {
  const base = degree(mode, root), third = degree(mode, root + 2) - base, fifth = degree(mode, root + 4) - base;
  const kind = third === 3 ? (fifth === 6 ? '°' : 'm') : fifth === 8 ? '+' : '';
  return pitchClass(key + base, usesFlats(mode, key)) + kind;
}
export function chordNumber(mode, root) {
  const base = degree(mode, root), third = degree(mode, root + 2) - base, fifth = degree(mode, root + 4) - base;
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][(root - 1) % 7];
  return third === 3 ? roman.toLowerCase() + (fifth === 6 ? '°' : '') : roman;
}

export const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
export const midiOf = (frequency) => 69 + 12 * Math.log2(frequency / 440);
