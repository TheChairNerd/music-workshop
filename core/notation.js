// The written signs of the songs. One sign is one step; | marks the bars.
//   1 to 21   a note of the scale (8 is 1 an octave up), a comma behind it = an octave down
//   _         holds the note      .  silence      1+5  notes struck together      ~5  a quick turn before the note

/** Signs of the drums, and the number each has in the kit "skin". */
export const SKINS = {
  D: 0, d: 1, t: 2, T: 3, k: 4, W: 5, w: 6, j: 7, i: 8, s: 9, z: 10, c: 11,
  B: 12, S: 13, g: 14, h: 15, H: 16, r: 17, C: 18, o: 19, b: 20, R: 21, E: 22, e: 23, x: 24,
};

/** Where a realm is from, other hands take over the tune (used by the game while a match runs). */
export const HANDS = {
  river: {},
  timber: { flute: 'fiddle', lute: 'dulcimer' },
  coast: { lute: 'oud', flute: 'reed', fiddle: 'reed' },
  felt: { flute: 'ney', harp: 'dulcimer', lute: 'oud' },
};

/** The four ways a part can be written, by the key that holds its signs. */
export const KINDS = { n: 'line', a: 'pattern', p: 'pad', d: 'drums' };
export const kindOf = (part) => ('d' in part ? 'd' : 'p' in part ? 'p' : 'a' in part ? 'a' : 'n');
/** The instrument of a part; drums use the kit "skin" unless they name another. */
export const instrumentOf = (part) => part.i || (kindOf(part) === 'd' ? 'skin' : '');

export const TOP_DEGREE = 21, LOW_DEGREE = -6;
const NOTE = /^~?\d{1,2},?(\+\d{1,2},?)*$/;
export const isNoteSign = (s) => NOTE.test(s) && s.replace('~', '').split('+').every((w) => parseInt(w, 10) >= 1 && parseInt(w, 10) <= TOP_DEGREE);

/** "1 _ 5 | 4 _ ." → [["1","_","5"],["4","_","."]] */
export const splitBars = (text) => String(text).split('|').map((bar) => bar.trim().split(/\s+/).filter(Boolean));
export const joinBars = (bars) => bars.map((bar) => bar.join(' ')).join(' | ');
/** "1 3/7 5" → [[1],[3,7],[5]] */
export const splitChords = (text) => String(text).trim().split(/\s+/).filter(Boolean).map((c) => c.split('/').map(Number));
export const barsOf = (section) => splitChords(section.chords).length;

/** "5," → -2, "8" → 8 */
export const readDegree = (sign) => parseInt(sign, 10) - (sign.endsWith(',') ? 7 : 0);
/** -2 → "5," */
export const writeDegree = (n) => (n < 1 ? `${n + 7},` : String(n));

/** Signs → events { at, len, degrees, turn }. A hold sign after silence holds nothing. */
export function readEvents(bars, barSteps) {
  const events = [];
  let open = null;
  bars.forEach((bar, b) => bar.forEach((sign, k) => {
    if (sign === '_') { if (open) open.len++; return; }
    open = null;
    if (sign === '.' || !isNoteSign(sign)) return;
    const turn = sign[0] === '~';
    open = { at: b * barSteps + k, len: 1, degrees: (turn ? sign.slice(1) : sign).split('+').map(readDegree), turn };
    events.push(open);
  }));
  return events;
}
/** Events → signs, the way back. Overlaps are cut by whichever starts later. */
export function writeEvents(events, barCount, barSteps) {
  const total = barCount * barSteps, row = new Array(total).fill('.');
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    if (e.at < 0 || e.at >= total || !e.degrees.length) continue;
    row[e.at] = (e.turn ? '~' : '') + [...new Set(e.degrees)].sort((a, b) => a - b).map(writeDegree).join('+');
    for (let k = e.at + 1; k < total; k++) row[k] = k < e.at + e.len ? '_' : '.';
  }
  return joinBars(Array.from({ length: barCount }, (_, b) => row.slice(b * barSteps, (b + 1) * barSteps)));
}

/** Drum signs of one step: "B+h" → ["B","h"], "." → [] */
export const readHits = (sign) => (sign === '.' || !sign ? [] : sign.split('+'));
export const writeHits = (hits) => (hits.length ? [...new Set(hits)].join('+') : '.');

/** "A:lute+drum" → { section: "A", tags: ["lute","drum"] } */
export function readStep(text) {
  const [section, tags = ''] = String(text).split(':');
  return { section, tags: tags.split('+').filter(Boolean) };
}
export const writeStep = ({ section, tags }) => `${section}:${tags.join('+')}`;

/** The help text that the MCP hands out and FORMAT.md repeats. */
export const HELP = `HOW A SONG IS WRITTEN
One sign is one step. Every bar has exactly "bar" steps (6 or 8 is usual), "step" is the length of a step in seconds.

Lines and patterns
  1 .. 7     the notes of the scale "mode" on the key note "key" (a midi number, 62 = D4)
  8 .. 14    the same an octave higher (8 is 1), 15 .. 21 two octaves higher
  5,         a comma: an octave lower
  _          holds the note for one more step
  .          silence
  1+5        notes struck together
  ~5         a quick turn (grace note from above) before the note
  |          bar line

Every section has "chords": one entry per bar, the degree the chord stands on; "3/7" changes halfway through the bar.
Its length in bars is the number of chords.

A part of a section has a "tag" (its name in the form), "v" (loudness 0 to 1), "oct" (octave above or below the key) and one of:
  "n"  line      signs for every bar of the section, counted from the key note
  "a"  pattern   ONE bar of signs, repeated in every bar, counted from the root of the chord
  "p"  pad       the notes of the held chord, counted from its root: "1 5 10" is root, fifth and tenth; "root": 1 keeps it on the key note
  "d"  drums     drum signs, one or more bars that repeat; "B+h" strikes two at once
"i" is the instrument (not needed for drums: they use the kit "skin").
"turn": 0 to 1 is how often the player adds small turns by itself.

"form" is the order of the sections and who plays: "A:lute+flute" plays section A with the parts tagged lute and flute.
Parts outside the reach of an instrument are moved by whole octaves, as a player would.

Drum signs of the kit "skin"
  hand drums  D d deep, T t rim, k ka, W w war drum, j i jingles, s shaker, z finger cymbals, c clap
  drum set    B bass drum, S snare, g ghost note, h H hat closed / open, r ride, C crash, o tom, b brush, R roll, E e electric, x tick`;
