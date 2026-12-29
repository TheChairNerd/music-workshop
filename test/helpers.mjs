// A library of its own for a check, and the two servers as real processes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME } from '../node/store.mjs';

/** A copy of a few songs, all instruments and their samples in a temporary folder. */
export function ownLibrary(songs = ['title', 'thaw']) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'music-workshop-')), library = path.join(base, 'library'), out = path.join(base, 'out');
  for (const d of ['songs', 'instruments', 'samples']) fs.mkdirSync(path.join(library, d), { recursive: true });
  for (const id of songs) fs.copyFileSync(path.join(HOME, 'library/songs', `${id}.json`), path.join(library, 'songs', `${id}.json`));
  for (const d of ['instruments', 'samples']) fs.cpSync(path.join(HOME, 'library', d), path.join(library, d), { recursive: true });
  return { base, library, out, gone: () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}

/** mcp.mjs as an MCP client sees it. */
export function startMcp({ library, out }) {
  const child = spawn(process.execPath, [path.join(HOME, 'mcp.mjs')], { env: { ...process.env, WORKSHOP_LIBRARY: library, WORKSHOP_OUT: out }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map(), loose = [], noise = []; let rest = '', count = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => { rest += d; const lines = rest.split('\n'); rest = lines.pop(); for (const line of lines) { const m = JSON.parse(line); if (m.id !== undefined && m.id !== null && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } else loose.push(m); } });
  child.stderr.on('data', (d) => noise.push(String(d)));
  const raw = (text) => child.stdin.write(text);
  const ask = (method, params) => new Promise((done, fail) => { const id = ++count, timer = setTimeout(() => fail(new Error(`${method}: no answer`)), 30000); waiting.set(id, (m) => { clearTimeout(timer); done(m); }); raw(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })}\n`); });
  /** Calls a tool: { text, data, isError } */
  const call = async (name, args = {}, meta) => { const m = await ask('tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) }); if (m.error) throw Object.assign(new Error(m.error.message), m.error); return { text: m.result.content[0].text, data: m.result.structuredContent, isError: !!m.result.isError }; };
  const exited = new Promise((done) => child.on('exit', (code) => done(code)));
  return { ask, call, raw, loose, noise, exited, end: () => { child.stdin.end(); return exited; } };
}

export async function startServer({ library }) {
  const child = spawn(process.execPath, [path.join(HOME, 'server.mjs')], { env: { ...process.env, WORKSHOP_LIBRARY: library, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const url = await new Promise((done, fail) => { child.stdout.on('data', (d) => { const m = /http:\/\/localhost:(\d+)/.exec(String(d)); if (m) done(m[0]); }); child.stderr.on('data', (d) => fail(new Error(String(d)))); });
  return { url, port: +url.split(':')[2], end: () => new Promise((done) => { child.on('exit', done); child.kill(); }) };
}
