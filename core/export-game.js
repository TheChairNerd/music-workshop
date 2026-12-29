// A song as a JavaScript module in the game's own notation (src/audio/score.js), and a list of what the game does not have yet.
import { kindOf, SKINS, splitBars, joinBars, readHits, instrumentOf } from './notation.js';
import { layerId, resolve } from './layers.js';
import { REACH } from './write.js';

const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, ' ')}'`;
const number = (x) => String(Math.round(x * 1000) / 1000);
const GAME_KIT = Object.values(SKINS).length;

/** Returns { code, name, instruments: [{ id, name, why }], remarks: [sentences] }. instruments(id) → instrument of the library. */
export function toGameModule(song, instruments = () => null) {
  const missing = new Map(), remarks = [], name = song.id.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase()).replace(/^(\d)/, '_$1');
  const word = (id) => {
    const inGame = REACH[id] || id === 'skin';
    if (!inGame && !missing.has(id)) missing.set(id, { id, name: instruments(id)?.name || id, why: 'the game has no instrument with this name yet' });
    if (!inGame && !/^[a-z]+$/.test(id)) remarks.push(`The game names its samples with letters only, then the note: "${id}" needs a name like "${id.replace(/[^a-z]/g, '')}" there.`);
    return id;
  };
  const muted = (part) => song.mix?.[layerId(part)]?.mute, loud = (part) => part.v * (song.mix?.[layerId(part)]?.level ?? 1);
  const write = (part) => {
    const kind = kindOf(part), more = Object.entries({ turn: part.turn, root: part.root }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`), extra = more.length ? `, { ${more.join(', ')} }` : '';
    if (kind !== 'd') return [`${{ n: 'line', a: 'arp', p: 'pad' }[kind]}(${quote(part.tag)}, ${quote(word(resolve(song, part.i)))}, ${part.oct}, ${number(loud(part))}, ${quote(part[kind])}${extra})`];
    const kit = resolve(song, instrumentOf(part));
    if (kit !== 'skin') { missing.set(kit, { id: kit, name: instruments(kit)?.name || kit, why: `the game has one drum kit with ${GAME_KIT} drums; a second kit must be added to it` }); }
    // the game strikes one drum per step and part: strokes together become several parts with the same tag
    const bars = splitBars(part.d), deep = Math.max(1, ...bars.flat().map((s) => readHits(s).length));
    return Array.from({ length: deep }, (_, n) => `drum(${quote(part.tag)}, ${number(loud(part))}, ${quote(joinBars(bars.map((b) => b.map((s) => readHits(s)[n] || '.'))))}${extra})`);
  };
  const head = ['age', 'own', 'war', 'once'].filter((k) => song[k] !== undefined).map((k) => `${k}: ${song[k]}`);
  if (song.vol !== undefined) head.unshift(`vol: ${number(song.vol)}`);
  head.push(`mode: ${quote(song.mode)}`, `key: ${song.key}`, `step: ${song.step}`, ...(song.swing !== undefined ? [`swing: ${song.swing}`] : []), `bar: ${song.bar}`, ...(song.seasons ? [`seasons: [${song.seasons.join(', ')}]`] : []));
  const sections = Object.entries(song.sections).map(([key, s]) => `    ${key}: { chords: ${quote(s.chords)}, parts: [\n      ${s.parts.filter((p) => !muted(p)).flatMap(write).join(',\n      ')},\n    ] },`);

  for (const [id, m] of Object.entries(song.mix || {})) {
    if (m.pan !== undefined || m.wet !== undefined) remarks.push(`"${id}": place and echo are fixed per instrument in the game (SIDE and WET in band.js); ${[m.pan !== undefined && `pan ${m.pan}`, m.wet !== undefined && `echo ${m.wet}`].filter(Boolean).join(', ')} is not carried over.`);
    if (m.mute) remarks.push(`"${id}" is muted here and was left out.`);
  }
  for (const id of missing.keys()) if (instruments(id)?.zones?.some((z) => z.loop)) remarks.push(`"${id}" is looped here; the game plays samples only once through.`);
  if (song.age === undefined && !song.seasons && !song.war) remarks.push('The game chooses songs by "seasons" (0 spring to 3 winter), "war" or "age" (5 to 8); this one has none and is only played when it is asked for by name.');
  const used = ['line', 'arp', 'pad', 'drum'].filter((f) => sections.some((s) => s.includes(`${f}('`)));
  const code = `// ${song.title}${song.notes ? `: ${song.notes.replace(/\s+/g, ' ')}` : ''}\n// Made in the Music Workshop. Put it next to score.js and add it to PIECES in band.js.\nimport { ${used.join(', ')} } from './score.js';\n\nexport const ${name} = {\n  ${head.join(', ')},\n  form: [${song.form.map(quote).join(', ')}],\n  sections: {\n${sections.join('\n')}\n  },\n};\n`;
  return { code, name, instruments: [...missing.values()], remarks: [...new Set(remarks)] };
}
