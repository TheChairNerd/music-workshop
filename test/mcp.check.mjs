// The MCP server as a client uses it: a real process, real messages.   node --test test/mcp.check.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownLibrary, startMcp } from './helpers.mjs';
import { readWav, writeWav } from '../core/wav.js';
import { renderRecipe } from '../core/synth.js';
import { peakOf, rmsOf } from '../core/dsp.js';

const place = ownLibrary(), mcp = startMcp(place);
after(async () => { await mcp.end(); place.gone(); });
const wav = (text) => { const file = /[A-Za-z]:[^\n"]*?\.wav|\/[^\n"]*?\.wav/.exec(text)?.[0]; assert.ok(file, `a file is named in: ${text}`); return { file, ...readWav(new Uint8Array(fs.readFileSync(file))) }; };

test('introduces itself', async () => {
  const { result } = await mcp.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '1' } });
  assert.equal(result.protocolVersion, '2025-06-18'); assert.ok(result.capabilities.tools); assert.ok(result.instructions.length > 100);
  mcp.raw('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const { result: { tools } } = await mcp.ask('tools/list');
  assert.ok(tools.length >= 20);
  for (const tool of tools) { assert.match(tool.name, /^[a-z_]+$/); assert.ok(tool.description.length > 20, tool.name); assert.equal(tool.inputSchema.type, 'object'); }
});

test('list, describe, compose, write, change, check, render, export', async () => {
  const songs = await mcp.call('list_songs'); assert.match(songs.text, /title/); assert.match(songs.text, /thaw/);
  const about = await mcp.call('describe_song', { id: 'title' }); assert.match(about.text, /harp/); assert.ok(!about.isError);
  assert.match((await mcp.call('notation_help')).text, /chords/);
  assert.match((await mcp.call('list_synth_models', { model: 'string' })).text, /damping/);

  const made = await mcp.call('create_instrument', { name: 'Check harp', model: 'string', preset: 'harp', params: { ring: 2.2 } });
  assert.ok(!made.isError, made.text); assert.ok(fs.existsSync(path.join(place.library, 'instruments/check-harp.json')));
  const turned = await mcp.call('update_instrument', { id: 'check-harp', edits: [{ op: 'set_params', params: { nail: 0.02 } }, { op: 'set_play', wet: 0.5 }] }); assert.ok(!turned.isError, turned.text);
  const heard = wav((await mcp.call('render_note', { id: 'check-harp', note: 'D4' })).text); assert.ok(peakOf(heard.channels[0]) > 0.05);

  const song = { mode: 'dorian', key: 62, step: 0.3, bar: 6, form: ['A:harp', 'A:harp+tune'], sections: { A: { chords: '1 4 7 1', parts: [{ tag: 'harp', i: 'check-harp', oct: -1, v: 0.4, a: '1 5 8 10 8 5' }, { tag: 'tune', i: 'flute', oct: 1, v: 0.35, n: '5 _ 4 3 _ 1 | 4 _ _ 6 _ 8 | 7 _ 5 4 _ 2 | 1 _ _ _ _ .' }] } } };
  const created = await mcp.call('create_song', { title: 'Check song', song }); assert.ok(!created.isError, created.text);
  const edited = await mcp.call('update_song', { id: 'check-song', edits: [{ op: 'add_part', section: 'A', part: { tag: 'drum', v: 0.4, d: 'D . t . t k' }, steps: [1] }, { op: 'put_note', section: 'A', part: 'tune', at: 18, len: 4, notes: [8] }, { op: 'set_layer_mix', layer: 'tune/flute', pan: 0.3 }, { op: 'duplicate_form_step', step: 1 }] });
  assert.ok(!edited.isError, edited.text);
  const doc = JSON.parse(fs.readFileSync(path.join(place.library, 'songs/check-song.json'), 'utf8'));
  assert.deepEqual(doc.form, ['A:harp', 'A:harp+tune+drum', 'A:harp+tune+drum']); assert.match(doc.sections.A.parts[1].n, /\| 8 _ _ _ \. \.$/);
  assert.ok(!(await mcp.call('validate_song', { id: 'check-song' })).isError);

  const before = mcp.loose.length, rendered = await mcp.call('render_song', { id: 'check-song' }, { progressToken: 'p' }); assert.ok(!rendered.isError, rendered.text);
  assert.ok(mcp.loose.slice(before).some((m) => m.method === 'notifications/progress'), 'progress is told');
  const sound = wav(rendered.text), seconds = sound.channels[0].length / sound.rate, want = 3 * 4 * 6 * 0.3;
  assert.equal(sound.channels.length, 2); assert.ok(seconds > want && seconds < want + 4, `${seconds} s for ${want} s of notes`);
  for (const c of sound.channels) { assert.ok(peakOf(c) > 0.1 && peakOf(c) < 0.99, `peak ${peakOf(c)}`); assert.ok(rmsOf(c) > 0.01); }
  const alone = wav((await mcp.call('render_song', { id: 'check-song', solo: ['tune'], name: 'alone' })).text); assert.ok(rmsOf(alone.channels[0]) < rmsOf(sound.channels[0]));
  assert.ok(rmsOf(alone.channels[0].subarray(0, alone.rate * 6)) < 1e-4, 'the tune is silent in the first step');

  const game = await mcp.call('export_for_game', { id: 'check-song' }); assert.match(game.text, /form/); assert.match(game.text, /check-harp/);
  const undone = await mcp.call('undo_edit', { id: 'check-song' }); assert.ok(!undone.isError, undone.text);
  assert.equal(JSON.parse(fs.readFileSync(path.join(place.library, 'songs/check-song.json'), 'utf8')).form.length, 2);
});

test('samples a recording', async () => {
  const file = path.join(place.base, 'two.wav'), rate = 44100, a = renderRecipe({ model: 'pipe', seed: 1, params: {} }, 62, rate, { seconds: 1.5 }), b = renderRecipe({ model: 'pipe', seed: 1, params: {} }, 69, rate, { seconds: 1.5 }), all = new Float32Array(rate * 4);
  all.set(a, 3000); all.set(b, Math.round(rate * 2.1)); fs.writeFileSync(file, writeWav([all], rate));
  const made = await mcp.call('sample_instrument', { path: file, name: 'Two pipes', split: true, held: true, family: 'wind' }); assert.ok(!made.isError, made.text);
  const doc = JSON.parse(fs.readFileSync(path.join(place.library, 'instruments/two-pipes.json'), 'utf8')); assert.deepEqual(doc.zones.map((z) => Math.round(z.note)), [62, 69]);
  assert.ok(peakOf(wav((await mcp.call('render_note', { id: 'two-pipes', note: 65 })).text).channels[0]) > 0.05);
});

test('says clearly what is wrong, and changes nothing', async () => {
  const file = path.join(place.library, 'songs/thaw.json'), before = fs.readFileSync(file, 'utf8');
  const bad = await mcp.call('update_song', { id: 'thaw', edits: [{ op: 'set_meta', key: 60 }, { op: 'put_note', section: 'Q', part: 0, at: 0, notes: [1] }] }); assert.ok(bad.isError); assert.match(bad.text, /edit 1/); assert.match(bad.text, /"Q"/);
  const unknown = await mcp.call('update_song', { id: 'thaw', edits: [{ op: 'set_instrument', layer: 'lute', i: 'lutte' }] }); assert.ok(unknown.isError); assert.match(unknown.text, /lute/);
  const short = await mcp.call('replace_song_json', { id: 'thaw', song: { ...JSON.parse(before), sections: { ...JSON.parse(before).sections, O: { chords: '1', parts: [{ tag: 'lute', i: 'lute', v: 0.4, a: '1 5 8' }] } } } }); assert.ok(short.isError); assert.match(short.text, /3 steps/);
  const text = await mcp.call('validate_song', { text: '{ "title": "x", }' }); assert.match(text.text, /line 1/);
  assert.ok((await mcp.call('update_song', { id: 'thaw' })).isError); assert.ok((await mcp.call('render_song', { id: 7 })).isError); assert.ok((await mcp.call('get_song', { id: 'nobody' })).isError);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('stays inside its folder', async () => {
  const outside = path.join(place.base, 'outside.json'); fs.writeFileSync(outside, '{}');
  for (const id of ['../../outside', '..\\..\\outside', '/etc/passwd', 'C:\\Windows\\win.ini', 'a/../b', 'thaw.json', 'thaw\u0000', '', 'CON:']) {
    for (const [tool, args] of [['get_song', { id }], ['delete_song', { id }], ['render_song', { id }], ['get_instrument', { id }], ['undo_edit', { id }], ['create_song', { title: 'x', id }], ['create_instrument', { name: 'x', id, model: 'string' }]]) {
      const r = await mcp.call(tool, args);
      if (!(id === '' && /^create/.test(tool))) assert.ok(r.isError, `${tool} ${JSON.stringify(id)}: ${r.text.slice(0, 200)}`);
    }
  }
  const named = await mcp.call('render_note', { id: 'harp', note: 60, name: '../../escaped' }); if (!named.isError) assert.ok(path.resolve(wav(named.text).file).startsWith(path.resolve(place.out)), named.text);
  assert.ok((await mcp.call('restore_deleted', { entries: ['../../outside.json'] })).isError);
  assert.ok(fs.existsSync(outside)); assert.deepEqual(fs.readdirSync(place.base).filter((f) => /escaped/.test(f)), []);
});

test('deletes into the trash and brings back', async () => {
  const gone = await mcp.call('delete_song', { id: 'thaw' }); assert.ok(!gone.isError, gone.text); assert.ok(!fs.existsSync(path.join(place.library, 'songs/thaw.json')));
  const trash = await mcp.call('restore_deleted'), entry = /\S*songs~thaw\.json/.exec(trash.text)?.[0]; assert.ok(entry, trash.text);
  assert.ok(!(await mcp.call('restore_deleted', { entries: [entry] })).isError); assert.ok(fs.existsSync(path.join(place.library, 'songs/thaw.json')));
  const used = await mcp.call('delete_instrument', { id: 'harp' }); assert.ok(used.isError); assert.match(used.text, /title/);
});

test('answers broken messages as JSON-RPC asks for', async () => {
  const wait = async (many) => { for (let i = 0; i < 100 && mcp.loose.length < many; i++) await new Promise((r) => setTimeout(r, 20)); return mcp.loose.at(-1); }, n = () => mcp.loose.length;
  let have = n(); mcp.raw('this is no JSON\n'); assert.equal((await wait(have + 1)).error.code, -32700);
  have = n(); mcp.raw('{"jsonrpc":"2.0","id":null}\n'); assert.equal((await wait(have + 1)).error.code, -32600);
  assert.equal((await mcp.ask('no/such/method')).error.code, -32601); assert.equal((await mcp.ask('tools/call', { name: 'format_disk', arguments: {} })).error.code, -32602);
  have = n(); mcp.raw('{"jsonrpc":"2.0","method":"notifications/unknown"}\n'); await new Promise((r) => setTimeout(r, 100)); assert.equal(n(), have, 'a notification gets no answer');
  assert.deepEqual((await mcp.ask('ping')).result, {});
  const { result } = await mcp.ask('resources/read', { uri: 'workshop://format' }); assert.match(result.contents[0].text, /aetas-song/); assert.ok((await mcp.ask('resources/read', { uri: 'workshop://songs/../../x' })).error);
  assert.deepEqual(mcp.noise, []);
});
