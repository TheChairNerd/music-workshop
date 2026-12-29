#!/usr/bin/env node
// The Music Workshop without a page: an MCP server over standard input and output, one JSON message per line.
// It works on library/ directly, whether the web server runs or not.   node mcp.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { openStore, HOME } from './node/store.mjs';
import { createTools } from './node/tools.mjs';
import { check } from './node/schema.mjs';

console.log = console.info = console.debug = console.error;                 // nothing but the protocol may reach standard output

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const folder = process.env.WORKSHOP_LIBRARY, store = openStore(folder ? path.resolve(folder) : undefined), tools = createTools(store, process.env.WORKSHOP_OUT ? { out: path.resolve(process.env.WORKSHOP_OUT) } : {});
let version = VERSIONS[0], ready = false;

class RpcError extends Error { constructor(code, message, data) { super(message); this.code = code; this.data = data; } }
const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const failure = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });

const INSTRUCTIONS = `Music Workshop: songs as notes in JSON and instruments calculated from recipes or made from recordings.
A good way: notation_help and list_instruments first; then create_song or describe_song; change with update_song (all or nothing, undo_edit takes it back); then render_song and read the levels: loudness near -16 LUFS, no single layer far above the others unless it carries the tune. A person may have the same song open in the page and sees every change at once.`;

const methods = {
  initialize(params) {
    version = VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0];
    ready = true;
    return { protocolVersion: version, capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false } }, serverInfo: { name: 'music-workshop', title: 'Music Workshop', version: '1.0.0' }, instructions: INSTRUCTIONS };
  },
  ping: () => ({}),
  'tools/list': () => ({ tools: tools.list() }),
  async 'tools/call'(params) {
    if (typeof params?.name !== 'string') throw new RpcError(-32602, 'tools/call needs the name of a tool');
    const tool = tools.get(params.name);
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${params.name}`);
    const args = params.arguments ?? {}, wrong = check(tool.input, args);
    const say = (text, isError, data) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}), ...(data && version >= '2025-06-18' ? { structuredContent: data } : {}) });
    if (wrong.length) return say(`These arguments do not fit:\n${wrong.slice(0, 20).map((w) => `- ${w}`).join('\n')}`, true);
    const token = params._meta?.progressToken;
    let told = -1;
    const progress = (u) => { const n = Math.floor(u * 10); if (token !== undefined && n > told) { told = n; send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: n, total: 10 } }); } };
    try { const { text, data } = await tool.run(args, progress); return say(text, false, data); } catch (e) {
      if (tools.expected(e)) return say(e.message, true);
      console.error(e);
      return say(`This did not work: ${e.message}`, true);
    }
  },
  'resources/list': () => ({
    resources: [
      { uri: 'workshop://format', name: 'FORMAT.md', title: 'The JSON formats', mimeType: 'text/markdown' },
      ...store.ids('songs').map((id) => ({ uri: `workshop://songs/${id}`, name: `${id}.json`, title: `Song: ${id}`, mimeType: 'application/json' })),
      ...store.ids('instruments').map((id) => ({ uri: `workshop://instruments/${id}`, name: `${id}.json`, title: `Instrument: ${id}`, mimeType: 'application/json' })),
    ],
  }),
  'resources/templates/list': () => ({ resourceTemplates: [{ uriTemplate: 'workshop://songs/{id}', name: 'Song', mimeType: 'application/json' }, { uriTemplate: 'workshop://instruments/{id}', name: 'Instrument', mimeType: 'application/json' }] }),
  'resources/read'(params) {
    const uri = String(params?.uri ?? ''), m = /^workshop:\/\/(songs|instruments)\/([^/]+)$/.exec(uri);
    if (uri === 'workshop://format') return { contents: [{ uri, mimeType: 'text/markdown', text: fs.readFileSync(path.join(HOME, 'FORMAT.md'), 'utf8') }] };
    try { if (m) return { contents: [{ uri, mimeType: 'application/json', text: store.read(m[1], m[2]).text }] }; } catch { /* the answer below */ }
    throw new RpcError(-32002, 'Resource not found', { uri });
  },
};

/** One message → its answer, or null when none is due. */
async function answer(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0') return failure(null, -32600, 'Invalid Request');
  const { id, method, params } = message;
  if (method === undefined && (message.result !== undefined || message.error !== undefined)) return null;      // an answer to something we never asked
  if (typeof method !== 'string') return failure(id ?? null, -32600, 'Invalid Request');
  if (id === undefined) return null;                                                                            // notifications (initialized, cancelled …) need no answer
  if (!Object.hasOwn(methods, method)) return failure(id, -32601, `Method not found: ${method}`);
  if (!ready && method !== 'initialize' && method !== 'ping') return failure(id, -32600, 'The connection must be initialized first');
  try { return reply(id, await methods[method](params)); } catch (e) {
    if (e instanceof RpcError) return failure(id, e.code, e.message, e.data);
    console.error(e);
    return failure(id, -32603, `Internal error: ${e.message}`);
  }
}

let line = Promise.resolve();                                                 // one after the other, so that edits keep their order
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (text) => {
  if (!text.trim()) return;
  line = line.then(async () => {
    let message;
    try { message = JSON.parse(text); } catch { send(failure(null, -32700, 'Parse error')); return; }
    if (Array.isArray(message)) {
      if (!message.length) { send(failure(null, -32600, 'Invalid Request')); return; }
      const answers = []; for (const m of message) { const a = await answer(m); if (a) answers.push(a); }
      if (answers.length) send(answers);
      return;
    }
    const a = await answer(message);
    if (a) send(a);
  });
}).on('close', () => line.then(() => { process.exitCode = 0; }));
