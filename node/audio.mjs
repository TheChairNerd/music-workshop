// Sound files on this machine: WAV and FLAC are read directly, everything else with ffmpeg if there is one.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { readWav, toMono } from '../core/wav.js';
import { readFlac } from '../core/flac.js';
import { prepare, neededBy } from '../core/bank.js';

export function hasFfmpeg() { return spawnSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore', windowsHide: true }).status === 0; }

/** A sound file → { rate, data } in one channel. */
export function readSoundFile(file, most = 200 * 1024 * 1024) {
  let info; try { info = fs.statSync(file); } catch { throw new Error(`there is no file "${file}"`); }
  if (!info.isFile()) throw new Error(`"${file}" is not a file`);
  if (info.size > most) throw new Error(`"${file}" is too large (${Math.round(info.size / 1048576)} MB)`);
  const bytes = fs.readFileSync(file), kind = bytes.subarray(0, 4).toString('latin1');
  if (kind === 'RIFF') { const { rate, channels } = readWav(bytes); return { rate, data: toMono(channels) }; }
  if (kind === 'fLaC') { const { rate, channels } = readFlac(bytes); return { rate, data: toMono(channels) }; }
  const p = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '44100', '-'], { maxBuffer: 1 << 30, windowsHide: true });
  if (p.error) throw new Error('only WAV and FLAC files can be read here, because there is no ffmpeg on this machine');
  if (p.status !== 0 || !p.stdout.length) throw new Error(`the file cannot be read as sound: ${p.stderr.toString().trim().split('\n')[0]}`);
  return { rate: 44100, data: new Float32Array(p.stdout.buffer.slice(p.stdout.byteOffset, p.stdout.byteOffset + Math.floor(p.stdout.length / 4) * 4)) };
}

/** Instruments of the library, made ready and kept in memory until their file changes. */
export function createBank(store) {
  const ready = new Map();
  async function get(id) {
    const { doc, rev } = store.read('instruments', id), known = ready.get(id);
    if (known?.rev === rev) return known.entry;
    const entry = await prepare(doc, (f) => store.readSample(f));
    ready.set(id, { rev, entry });
    return entry;
  }
  /** Everything a song needs. Returns (id) → instrument, and the ids that are missing. */
  async function forSong(song) {
    const have = new Map(), missing = [];
    for (const id of neededBy(song)) if (store.has('instruments', id)) have.set(id, await get(id)); else missing.push(id);
    return { bank: (id) => have.get(id), missing };
  }
  return { get, forSong };
}
