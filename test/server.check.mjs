// The web server as a real process: what it gives, what it takes, what it refuses.   node --test test/server.check.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ownLibrary, startServer } from './helpers.mjs';
import { writeWav } from '../core/wav.js';

const place = ownLibrary(), server = await startServer(place), at = (p) => `${server.url}${p}`;
after(async () => { await server.end(); place.gone(); });
const json = (method, body, more = {}) => ({ method, headers: { 'Content-Type': 'application/json', ...more }, body: JSON.stringify(body) });
/** fetch tidies addresses up; this one sends them as they are. */
const raw = (target, headers = {}, method = 'GET') => new Promise((done, fail) => { const q = http.request({ host: '127.0.0.1', port: server.port, path: target, method, headers }, (r) => { let text = ''; r.on('data', (d) => { text += d; }); r.on('end', () => done({ status: r.statusCode, text, headers: r.headers })); }); q.on('error', fail); q.end(); });

test('gives the page and the library', async () => {
  const page = await fetch(at('/')); assert.equal(page.status, 200); assert.match(await page.text(), /ui\/main\.js/); assert.match(page.headers.get('content-security-policy'), /script-src 'self'/); assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  for (const f of ['/ui/main.js', '/core/write.js', '/fonts/ibm-plex-sans-latin-var.woff2', '/library/index.json', '/library/samples/harp.flac', '/FORMAT.md']) assert.equal((await fetch(at(f))).status, 200, f);
  const { songs, instruments } = await (await fetch(at('/api/library'))).json(); assert.deepEqual(songs.map((s) => s.id).sort(), ['thaw', 'title']); assert.equal(instruments.length, fs.readdirSync(path.join(place.library, 'instruments')).length); assert.ok(songs[0].seconds > 10 && songs[0].instruments.length > 2);
});

test('saves, refuses what is wrong, notices when two write', async () => {
  const { doc, rev } = await (await fetch(at('/api/songs/thaw'))).json(), put = (d, base, id = d.id) => fetch(at(`/api/songs/${id}`), json('PUT', { doc: d, base }));
  const ok = await put({ ...doc, key: 57 }, rev); assert.equal(ok.status, 200); const next = (await ok.json()).rev; assert.notEqual(next, rev); assert.equal(JSON.parse(fs.readFileSync(path.join(place.library, 'songs/thaw.json'), 'utf8')).key, 57);
  assert.equal((await put({ ...doc, key: 58 }, rev)).status, 409); const bad = await put({ ...doc, key: 580 }, next); assert.equal(bad.status, 422); assert.match((await bad.json()).error, /key/);
  assert.equal((await put(doc, next, 'other')).status >= 400, true); assert.equal((await fetch(at('/api/songs/thaw'), { method: 'PUT', body: '{nonsense' })).status, 400); assert.equal((await fetch(at('/api/songs/nobody'))).status, 404);
  assert.equal(JSON.parse(fs.readFileSync(path.join(place.library, 'songs/thaw.json'), 'utf8')).key, 57);
});

test('two pages: a new song never lands on an old one, a deleted one stays deleted', async () => {
  const file = path.join(place.library, 'songs/thaw.json'), before = fs.readFileSync(file, 'utf8'), { doc, rev } = await (await fetch(at('/api/songs/thaw'))).json(), put = (d, base) => fetch(at(`/api/songs/${d.id}`), json('PUT', { doc: d, base }));
  assert.equal((await put({ ...doc, key: 61 }, null)).status, 409); assert.equal(fs.readFileSync(file, 'utf8'), before);
  const both = await Promise.all([1, 2].map((n) => put({ ...doc, id: 'same-name', title: `Copy ${n}` }, null))); assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const mine = (await both.find((r) => r.status === 201).json()).rev; await fetch(at('/api/songs/same-name'), { method: 'DELETE' });
  assert.equal((await put({ ...doc, id: 'same-name', key: 60 }, mine)).status, 404); assert.ok(!fs.existsSync(path.join(place.library, 'songs/same-name.json'))); assert.ok(rev);
});

test('puts deleted things into the trash and brings them back', async () => {
  const gone = await fetch(at('/api/songs/thaw'), { method: 'DELETE' }); assert.equal(gone.status, 200); const { entries } = await gone.json(); assert.ok(!fs.existsSync(path.join(place.library, 'songs/thaw.json')));
  assert.equal((await fetch(at('/api/restore'), json('POST', { entries }))).status, 200); assert.ok(fs.existsSync(path.join(place.library, 'songs/thaw.json')));
  assert.ok((await fetch(at('/api/restore'), json('POST', { entries: ['../songs/title.json'] }))).status >= 400);
});

test('takes samples, only sound, never over an old one', async () => {
  const sound = writeWav([Float32Array.from({ length: 4410 }, (_, i) => Math.sin(i / 10) * 0.5)], 44100), put = (name, body) => fetch(at(`/api/samples/${name}`), { method: 'PUT', body });
  const a = await (await put('mine.wav', sound)).json(), b = await (await put('mine.wav', sound.map((x, i) => (i > 60 ? x ^ 1 : x)))).json(); assert.equal(a.file, 'mine.wav'); assert.notEqual(b.file, a.file);
  assert.ok((await put('evil.wav', 'no sound at all')).status >= 400); assert.ok((await put('evil.js', sound)).status >= 400); assert.ok((await put('..%2f..%2fevil.wav', sound)).status >= 400);
});

test('does not leave its folders', async () => {
  for (const p of ['/../package.json', '/..%2f..%2fpackage.json', '/ui/../../src/main.js', '/ui/..%2f..%2fsrc/audio/band.js', '/library/trash/', '/library/songs/..%2f..%2f..%2fserver.mjs', '/server.mjs', '/node/store.mjs', '/package.json', '/.git/config', '/ui/%5c..%5c..%5cserver.mjs', '/ui/%00', '/%zz', '//etc/passwd', '/api/songs/..%2f..%2fserver', '/api/samples/..%2findex.json']) { const r = await raw(p); assert.ok(r.status >= 400 && r.status < 500, `${p} → ${r.status}`); assert.ok(!/createServer|"scripts"/.test(r.text), p); }
});

test('refuses other websites, other names and too much', async () => {
  const host = `localhost:${server.port}`;
  assert.equal((await raw('/api/library', { Host: 'evil.example' })).status, 403); assert.equal((await raw('/api/library', { Host: host, Origin: 'http://evil.example' })).status, 403); assert.equal((await raw('/api/library', { Host: host, Origin: 'null' })).status, 403);
  assert.equal((await raw('/api/songs/thaw', { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors' }, 'DELETE')).status, 403); assert.ok(fs.existsSync(path.join(place.library, 'songs/thaw.json')));
  const own = await raw('/api/library', { Host: host, Origin: `http://${host}` }); assert.equal(own.status, 200); assert.equal(own.headers['access-control-allow-origin'], undefined);
  const large = await fetch(at('/api/songs/thaw'), { method: 'PUT', body: 'x'.repeat(3 * 1024 * 1024) }).catch(() => ({ status: 413 })); assert.equal(large.status, 413);
});

test('tells about changes made in the folder', async () => {
  const stop = new AbortController(), feed = await fetch(at('/api/events'), { signal: stop.signal }), reader = feed.body.getReader(), text = new TextDecoder(); assert.match(feed.headers.get('content-type'), /event-stream/);
  let seen = ''; const until = async (what) => { const end = Date.now() + 5000; while (!what.test(seen)) { if (Date.now() > end) throw new Error(`not told: ${what}; ${seen}`); const { value } = await reader.read(); seen += text.decode(value); } };
  const file = path.join(place.library, 'songs/title.json'), doc = JSON.parse(fs.readFileSync(file, 'utf8')); fs.writeFileSync(file, JSON.stringify({ ...doc, title: 'Changed by hand' })); await until(/"id":"title"/); assert.match(seen, /"rev":"\w+"/);
  fs.writeFileSync(path.join(place.library, 'songs/broken.json'), '{'); await until(/"id":"broken"[^\n]*"broken":true/); fs.rmSync(path.join(place.library, 'songs/broken.json')); await until(/"gone":true/);
  stop.abort();
});
