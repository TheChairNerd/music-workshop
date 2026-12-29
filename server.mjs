#!/usr/bin/env node
// The Music Workshop in the browser: serves the page and the library to this machine only.   node server.mjs   → http://localhost:5240/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, watchLibrary, StoreError, HOME } from './node/store.mjs';
import { decodeSample } from './core/bank.js';

const PORT = Number(process.env.PORT ?? 5240), folder = process.env.WORKSHOP_LIBRARY, store = openStore(folder ? path.resolve(folder) : undefined);
const JSON_LIMIT = 2 * 1024 * 1024, SAMPLE_LIMIT = 64 * 1024 * 1024;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.flac': 'audio/flac' };
const STATUS = { bad: 400, name: 400, invalid: 422, missing: 404, conflict: 409, broken: 422 };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin', 'Permissions-Policy': 'microphone=(self), midi=(self), camera=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

/** Only this machine, only this page: the name in the address must be local, and a request made by another website is refused. */
function guard(req) {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  if (!local.test(req.headers.host || '')) throw new HttpError(403, 'This server answers only to localhost.');
  const { origin } = req.headers;
  if (origin !== undefined && origin !== `http://${req.headers.host}`) throw new HttpError(403, 'Requests from other websites are refused.');
  if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) && req.headers['sec-fetch-mode'] !== 'navigate') throw new HttpError(403, 'Requests from other websites are refused.');
}
function body(req, limit) {
  return new Promise((done, fail) => {
    const parts = []; let size = 0;
    if (Number(req.headers['content-length']) > limit) { fail(new HttpError(413, `Too large: at most ${limit / 1048576} MB.`)); req.resume(); return; }
    req.on('data', (part) => { size += part.length; if (size > limit) { fail(new HttpError(413, `Too large: at most ${limit / 1048576} MB.`)); req.destroy(); } else parts.push(part); });
    req.on('end', () => done(Buffer.concat(parts))); req.on('error', fail);
  });
}
const send = (res, status, data, more = {}) => { const text = JSON.stringify(data); res.writeHead(status, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text), ...HEADERS, ...more }); res.end(text); };

try { store.index(); } catch (e) { console.error(e.message); }                    // files may have been changed by hand meanwhile

// ── Everybody who listens for changes ──
const listeners = new Set();
const stopWatching = watchLibrary(store, (event) => {
  if (!event.gone && event.kind !== 'samples') try { event = { ...event, rev: store.read(event.kind, event.id).rev }; } catch { event = { ...event, broken: true }; }
  if (event.kind !== 'samples') try { store.index(); } catch { /* written next time */ }
  for (const res of listeners) res.write(`event: change\ndata: ${JSON.stringify(event)}\n\n`);
});
const heartbeat = setInterval(() => { for (const res of listeners) res.write(': still here\n\n'); }, 20000);

async function api(req, res, parts) {
  const [what, id, ...rest] = parts, { method } = req, allow = (...list) => { if (!list.includes(method)) throw new HttpError(405, `Only ${list.join(', ')} here.`); };
  if (rest.length) throw new HttpError(404, 'Not found.');
  if (what === 'health' && !id) { allow('GET'); return send(res, 200, { app: 'music-workshop', version: 1 }); }
  if (what === 'library' && !id) { allow('GET'); return send(res, 200, store.overview()); }
  if (what === 'events' && !id) {
    allow('GET');
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...HEADERS });
    res.write('retry: 1500\nevent: hello\ndata: {}\n\n');
    listeners.add(res); req.on('close', () => listeners.delete(res));
    return undefined;
  }
  if (what === 'restore' && !id) { allow('POST'); const { entries } = parse(await body(req, JSON_LIMIT)); if (!Array.isArray(entries)) throw new HttpError(400, '"entries" must be a list.'); return send(res, 200, { back: store.restore(entries) }); }
  if (what === 'songs' || what === 'instruments') {
    if (!id) { allow('GET'); return send(res, 200, store.overview()[what]); }
    allow('GET', 'PUT', 'DELETE');
    if (method === 'GET') { const { doc, rev } = store.read(what, id); return send(res, 200, { doc, rev }); }
    if (method === 'DELETE') return send(res, 200, { entries: store.remove(what, id) });
    const { doc, base } = parse(await body(req, JSON_LIMIT));
    if (doc?.id !== id) throw new HttpError(400, 'The id in the document and in the address differ.');
    const saved = store.write(what, doc, { base });
    return send(res, saved.created ? 201 : 200, { rev: saved.rev, warnings: saved.warnings.length });
  }
  if (what === 'samples') {
    if (!id) { allow('GET'); return send(res, 200, store.samples()); }
    allow('GET', 'PUT');
    if (method === 'GET') return bytes(res, store.readSample(id), id);
    const data = await body(req, SAMPLE_LIMIT);
    try { decodeSample(data); } catch (e) { throw new HttpError(422, `This is no sound that can be read: ${e.message}`); }
    return send(res, 201, { file: store.writeSample(id, data) });
  }
  throw new HttpError(404, 'Not found.');
}
function parse(data) { try { const x = JSON.parse(data.toString('utf8')); if (x && typeof x === 'object') return x; } catch { /* below */ } throw new HttpError(400, 'The body is not valid JSON.'); }
function bytes(res, data, name) { res.writeHead(200, { 'Content-Type': TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-cache', ...HEADERS }); res.end(data); }

/** Files of the page. Only these folders are shown, never the trash, the tools or anything hidden. */
const OPEN = /^(index\.html|FORMAT\.md|(core|ui|fonts)\/[\w./-]+|library\/((index|shipped)\.json|(songs|instruments|samples)\/[\w.-]+))$/;
function file(res, name) {
  const wanted = name || 'index.html', inLibrary = wanted.startsWith('library/');
  if (!OPEN.test(wanted) || wanted.split('/').some((p) => p.startsWith('.'))) throw new HttpError(404, 'Not found.');
  const base = inLibrary ? store.root : HOME, full = path.resolve(base, inLibrary ? wanted.slice(8) : wanted);
  if (!full.startsWith(base + path.sep)) throw new HttpError(404, 'Not found.');
  let data; try { data = fs.readFileSync(full); } catch { throw new HttpError(404, 'Not found.'); }
  bytes(res, data, full);
}

const server = http.createServer(async (req, res) => {
  try {
    guard(req);
    let name; try { name = decodeURIComponent(new URL(req.url, 'http://local').pathname).slice(1); } catch { throw new HttpError(400, 'This address cannot be read.'); }
    if (name.includes('\0') || name.includes('\\')) throw new HttpError(400, 'This address cannot be read.');
    if (name.startsWith('api/')) await api(req, res, name.slice(4).split('/'));
    else { if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Only GET here.'); file(res, name); }
  } catch (e) {
    const status = e instanceof HttpError ? e.status : e instanceof StoreError ? STATUS[e.code] || 400 : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) res.destroy(); else send(res, status, { error: status === 500 ? 'Something went wrong in the server.' : e.message, code: e.code, details: e.details });
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is taken. Start with another one: PORT=5241 node server.mjs` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Music Workshop: http://localhost:${server.address().port}/`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { clearInterval(heartbeat); stopWatching(); for (const r of listeners) r.end(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500); });
