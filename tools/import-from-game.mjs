// Brings every piece and every instrument of the game into library/. Needs the game's source around this folder, and ffmpeg.
//   node tools/import-from-game.mjs [path of the game]
// Runs again without harm: what has been changed here since is put into library/trash/ first.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { openStore, HOME } from '../node/store.mjs';
import { fromPiece } from '../core/format.js';
import { print } from '../core/json.js';
import { REACH } from '../core/write.js';
import { SKINS } from '../core/notation.js';

const game = path.resolve(process.argv[2] || path.join(HOME, '..')), store = openStore(), RATE = 44100;
const load = (f) => import(pathToFileURL(path.join(game, 'src/audio', f)).href);
const { PIECES } = await load('score.js'), { LATER } = await load('later.js');

// ── Songs: title, Spanish title, remark ──
const SONGS = {
  title: ['Main theme', 'Tema principal', 'A rising fifth and a long way home.'], thaw: ['Thaw', 'Deshielo', 'Spring: water running under the ice.'], hay: ['Hay', 'Heno', 'Summer: a harvest dance.'], weir: ['Weir', 'La presa', 'Any mild season: an afternoon by the mill.'],
  embers: ['Embers', 'Brasas', 'Autumn: smoke, rye and early dark.'], white: ['White road', 'Camino blanco', 'Winter: a white road and nobody on it.'], iron: ['Iron weather', 'Tiempo de hierro', 'Battle, first.'], thorn: ['Shield and thorn', 'Escudo y espino', 'Battle, second: a fast round.'], won: ['Won', 'Victoria', 'After a victory.'], lost: ['Lost', 'Derrota', 'After a defeat.'],
  parlour: ['Parlour', 'El salón', 'Steam Age: a parlour piano.'], bandstand: ['Bandstand', 'El quiosco', 'Steam Age: a band in the park.'], redcoats: ['Redcoats', 'Casacas rojas', 'Steam Age, battle.'], foundry: ['Foundry', 'La fundición', 'Industrial Age: brushes and a walking bass.'], lamplight: ['Lamplight', 'Luz de farol', 'Industrial Age: lamps in the evening.'], treads: ['Treads', 'Orugas', 'Industrial Age, battle.'],
  skyline: ['Skyline', 'Perfil de ciudad', 'Modern Age: guitars over a piano that never rests.'], signal: ['Signal', 'Señal', 'Modern Age: a call without an answer.'], callsign: ['Callsign', 'Indicativo', 'Modern Age, battle.'], frontier: ['Frontier', 'Frontera', 'Space Age: a lonely guitar.'], orbit: ['Orbit', 'Órbita', 'Space Age: very large machines, far away.'], dropzone: ['Drop zone', 'Zona de salto', 'Space Age, battle.'],
};
// ── Instruments: name, Spanish name, family, place from left to right, echo, ring (null = held as long as the note) ──
const INSTRUMENTS = {
  lute: ['Lute', 'Laúd', 'plucked', -0.28, 0.30, 1.1], oud: ['Oud', 'Ud', 'plucked', 0.24, 0.26, 1.1], dulcimer: ['Dulcimer', 'Salterio', 'plucked', 0.38, 0.36, 1.1], harp: ['Harp', 'Arpa', 'plucked', -0.42, 0.42, 1.1], bass: ['Double bass', 'Contrabajo', 'plucked', 0.02, 0.14, 0.12], guitar: ['Electric guitar', 'Guitarra eléctrica', 'plucked', 0.20, 0.52, 0.7], drive: ['Heavy guitar', 'Guitarra pesada', 'plucked', -0.16, 0.20, 0.05],
  piano: ['Piano', 'Piano', 'keys', -0.18, 0.32, 1.1], fiddle: ['Fiddle', 'Violín', 'bowed', 0.12, 0.46, null], viols: ['Viols', 'Violas', 'bowed', 0, 0.5, null], drone: ['Hurdy-gurdy', 'Zanfona', 'bowed', 0, 0.25, null],
  flute: ['Flute', 'Flauta', 'wind', 0.16, 0.50, null], ney: ['Ney', 'Ney', 'wind', -0.10, 0.60, null], reed: ['Shawm', 'Chirimía', 'wind', 0.26, 0.42, null], clarinet: ['Clarinet', 'Clarinete', 'wind', -0.24, 0.42, null], horn: ['Horn', 'Cuerno', 'brass', -0.22, 0.62, null], brass: ['Brass section', 'Metales', 'brass', 0.22, 0.46, null],
  choir: ['Choir', 'Coro', 'voice', 0, 0.7, null], hum: ['Humming', 'Boca cerrada', 'voice', 0, 0.7, null], bell: ['Bell', 'Campana', 'bell', 0.3, 0.7, 1.1], glass: ['Glass', 'Vidrio', 'bell', -0.36, 0.62, 1.1],
  lead: ['Synth lead', 'Sinte solista', 'synth', 0.10, 0.42, null], pluck: ['Synth pluck', 'Punteo sintético', 'synth', 0.34, 0.36, 0.5], sub: ['Deep bass', 'Bajo profundo', 'synth', 0, 0.04, null], pad: ['Pad', 'Colchón', 'synth', 0, 0.5, null],
};
const DRUMS = [['Deep drum', 'Tambor grave'], ['Deep drum, open', 'Tambor grave abierto'], ['Rim', 'Aro'], ['Rim, hard', 'Aro fuerte'], ['Ka', 'Ka'], ['War drum', 'Tambor de guerra'], ['War drum, high', 'Tambor de guerra agudo'], ['Jingles', 'Cascabeles'], ['Jingles, short', 'Cascabeles cortos'], ['Shaker', 'Maraca'], ['Finger cymbals', 'Crótalos'], ['Clap', 'Palmada'],
  ['Bass drum', 'Bombo'], ['Snare', 'Caja'], ['Ghost note', 'Nota fantasma'], ['Hat, closed', 'Charles cerrado'], ['Hat, open', 'Charles abierto'], ['Ride', 'Ride'], ['Crash', 'Crash'], ['Tom', 'Tom'], ['Brush', 'Escobilla'], ['Roll', 'Redoble'], ['Electric kick', 'Bombo eléctrico'], ['Electric clap', 'Palmada eléctrica'], ['Tick', 'Tic']];

/** A sheet of the game: a click marks time zero, then every sound at its place. */
function sheet(name) {
  const file = path.join(game, 'public/audio', name), p = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', `${file}.mp3`, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 30 });
  if (p.error || p.status !== 0) throw new Error(`ffmpeg is needed to unpack ${name}.mp3: ${p.error?.message || p.stderr}`);
  const x = new Float32Array(p.stdout.buffer.slice(p.stdout.byteOffset, p.stdout.byteOffset + p.stdout.length)), map = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8'));
  let click = 0, top = 0;
  for (let i = 0; i < RATE * 0.4; i++) if (Math.abs(x[i]) > top) { top = Math.abs(x[i]); click = i; }
  if (top < 0.2) throw new Error(`no mark at the beginning of ${name}.mp3`);
  return Object.entries(map).map(([key, [at, length]]) => { const m = /^([a-z]+)(\d+)$/.exec(key), from = click + Math.round(at * RATE); return { id: m[1], number: +m[2], data: x.slice(from, Math.min(x.length, from + Math.round(length * RATE))) }; });
}
/** One FLAC file per instrument, its notes one after the other. Returns where each lies, in seconds. */
function pack(id, cuts) {
  const total = cuts.reduce((n, c) => n + c.data.length, 0), all = new Int16Array(total), file = `${id}.flac`, places = [];
  let at = 0;
  for (const c of cuts) { for (let i = 0; i < c.data.length; i++) all[at + i] = Math.max(-32768, Math.min(32767, Math.round(c.data[i] * 32767))); places.push({ at: +(at / RATE).toFixed(5), length: +(c.data.length / RATE).toFixed(5) }); at += c.data.length; }
  const out = path.join(store.dirs.samples, file), p = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'flac', '-compression_level', '12', out], { input: Buffer.from(all.buffer) });
  if (p.status !== 0) throw new Error(String(p.stderr));
  return places.map((x) => ({ file, ...x }));
}
function keep(kind, doc) {
  const same = store.has(kind, doc.id) && store.read(kind, doc.id).text === print(doc);
  if (!same) store.write(kind, doc, { backup: store.has(kind, doc.id) });
}

const cuts = [...sheet('band'), ...sheet('later')];
for (const [id, [name, es, family, pan, wet, ring]] of Object.entries(INSTRUMENTS)) {
  const own = cuts.filter((c) => c.id === id).sort((a, b) => a.number - b.number), places = pack(id, own);
  keep('instruments', { format: 'aetas-instrument', version: 1, id, name, names: { es }, family, play: { held: ring === null, ...(ring === null ? {} : { ring }), reach: REACH[id], pan, wet }, zones: places.map((p, n) => ({ note: own[n].number, ...p })) });
}
const drums = cuts.filter((c) => c.id === 'skin').sort((a, b) => a.number - b.number), places = pack('skin', drums), signs = Object.fromEntries(Object.entries(SKINS).map(([s, n]) => [n, s]));
keep('instruments', { format: 'aetas-instrument', version: 1, id: 'skin', name: 'Drums', names: { es: 'Percusión' }, family: 'drums', play: { held: false, ring: 9, pan: 0.04, wet: 0.30 }, drums: places.map((p, n) => ({ sign: signs[drums[n].number], n: drums[n].number, name: DRUMS[n][0], names: { es: DRUMS[n][1] }, ...p })) });

const all = { ...PIECES, ...LATER };
fs.writeFileSync(path.join(HOME, 'library', 'shipped.json'), `${JSON.stringify({ songs: Object.keys(all) })}\n`);
for (const [id, piece] of Object.entries(all)) { const [title, es, notes] = SONGS[id] || [id, id, '']; keep('songs', fromPiece(id, piece, { title, titles: { es }, notes })); }
const left = [...new Set(cuts.map((c) => c.id))].filter((id) => !INSTRUMENTS[id] && id !== 'skin');
console.log(`${Object.keys(all).length} songs, ${Object.keys(INSTRUMENTS).length + 1} instruments, ${(store.samples().reduce((n, f) => n + fs.statSync(path.join(store.dirs.samples, f)).size, 0) / 1048576).toFixed(1)} MB of samples${left.length ? `; without a name yet: ${left.join(', ')}` : ''}`);
