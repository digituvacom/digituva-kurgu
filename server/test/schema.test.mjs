import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const Ajv = createRequire(import.meta.url)('ajv/dist/2020.js').default;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.mjs');

/** Things Claude rejects: a list under "items", root unions, long or odd names. */
function walk(node, at, bad) {
  if (Array.isArray(node)) return node.forEach((n, i) => walk(n, `${at}/${i}`, bad));
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node.items) || node.prefixItems || node.additionalItems !== undefined) bad.push(at);
  for (const [k, v] of Object.entries(node)) walk(v, `${at}/${k}`, bad);
}
test('Claude accepts the schema of every tool', async (t) => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'şema '));
  const c = new Client({ name: 't', version: '1' }); await c.connect(new StdioClientTransport({ command: process.execPath, args: [root], env: { ...process.env, DIGITUVA_WORKDIR: work, DIGITUVA_PORT: '47911', DIGITUVA_TOKEN: 'x' } })); t.after(() => c.close());
  const { tools } = await c.listTools(); assert.ok(tools.length >= 45); const ajv = new Ajv({ strict: false }); const check = {};
  for (const x of tools) {
    const bad = []; walk(x.inputSchema, x.name, bad); assert.deepEqual(bad, []);
    assert.match(x.name, /^[a-zA-Z0-9_-]{1,64}$/); assert.equal(x.inputSchema.type, 'object'); for (const k of ['anyOf', 'oneOf', 'allOf']) assert.equal(x.inputSchema[k], undefined, x.name);
    for (const k of Object.keys(x.inputSchema.properties ?? {})) assert.match(k, /^[a-zA-Z0-9_.-]{1,64}$/);
    const { $schema, ...rest } = x.inputSchema; check[x.name] = ajv.compile(rest);
  }
  for (const n of ['add_title', 'preview_title', 'set_transform', 'set_volume']) assert.ok(check[n], n);
  const item = { track: 0, start: 1 };
  const good = { items: [{ ...item, position: [0.5, 0.4], keyframes: { scale: [[0, 100], [2, 110]], opacity: [[0, 0]], position: [[0, [0.5, 0.5]], [1, [0.4, 0.5]]] } }] };
  assert.ok(check.set_transform(good), JSON.stringify(check.set_transform.errors));
  // Accepted input gets past validation and stops only because Premiere is not there; wrong shapes are refused earlier.
  const say = async (name, args) => { const r = await c.callTool({ name, arguments: args }).catch((e) => ({ content: [{ text: e.message }] })); return r.content[0].text; };
  assert.doesNotMatch(await say('set_transform', good), /validation|Biçim|bekleniyor/i);
  assert.match(await say('set_transform', { items: [{ ...item, position: [0.5, 9] }] }), /İki sayı/);
  assert.match(await say('set_transform', { items: [{ ...item, keyframes: { position: [[0, 1]] } }] }), /saniye/);
  assert.match(await say('set_volume', { items: [{ ...item, db: 0, keyframes: [[0, 90]] }] }), /İki sayı/);
});
