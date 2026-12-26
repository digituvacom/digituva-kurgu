import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const S = fileURLToPath(new URL('./claude-kaydi.mjs', import.meta.url)), F = 'claude_desktop_config.json';
function pc() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'Ayşe ğ ')), R = path.join(home, 'AppData/Roaming'), L = path.join(home, 'AppData/Local'); fs.mkdirSync(R, { recursive: true }); fs.mkdirSync(L, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: R, LOCALAPPDATA: L };
  return { R, L, home, run: (...a) => spawnSync(process.execPath, [S, ...a], { env, encoding: 'utf8' }), put: (d, t) => { fs.mkdirSync(d, { recursive: true }); if (t != null) fs.writeFileSync(path.join(d, F), t); return path.join(d, F); } };
}
const J = (f) => JSON.parse(fs.readFileSync(f, 'utf8')); const N = 'C:\\Users\\Ayşe ğ\\AppData\\Local\\Programs\\DigituvaKurgu\\app\\node.exe', I = 'C:\\x y\\index.mjs';
test('adds to every known place, keeps other settings, and removes cleanly', () => {
  const p = pc();
  const a = p.put(path.join(p.R, 'Claude'), '\uFEFF{"mcpServers":{"diğer":{"command":"x"}},"globalShortcut":"Ctrl+Ş"}'), b = p.put(path.join(p.L, 'Packages/Claude_pzs8sxrjxfjjc/LocalCache/Roaming/Claude')), c = p.put(path.join(p.L, 'Packages/AnthropicPBC.Claude_fnn82j28hfe8t/LocalCache/Roaming/Claude'), ''), d = p.put(path.join(p.L, 'Claude-Data/claude_pzs8sxrjxfjjc'), '{}');
  fs.mkdirSync(path.join(p.L, 'Claude-3p')); fs.mkdirSync(path.join(p.R, 'Claude-NativeHost')); fs.mkdirSync(path.join(p.L, 'Packages/Spotify_1/LocalCache/Roaming/Claude'), { recursive: true });
  const r = p.run('ekle', N, I); assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const f of [a, b, c, d]) assert.deepEqual(J(f).mcpServers['digituva-kurgu'], { command: N, args: [I] });
  assert.deepEqual(J(a).mcpServers['diğer'], { command: 'x' }); assert.equal(J(a).globalShortcut, 'Ctrl+Ş');
  assert.equal(fs.existsSync(path.join(p.L, 'Packages/Spotify_1/LocalCache/Roaming/Claude', F)), false);
  assert.match(p.run('ekle', N, I).stdout, /zaten kayıtlı/);
  assert.equal(p.run('sil').status, 0); assert.deepEqual(J(a), { mcpServers: { 'diğer': { command: 'x' } }, globalShortcut: 'Ctrl+Ş' });
});
test('says so when Claude is missing and never touches a damaged file', () => {
  const p = pc(); assert.equal(p.run('ekle', N, I).status, 4);
  const f = p.put(path.join(p.R, 'Claude'), '{bozuk'); assert.equal(p.run('ekle', N, I).status, 5); assert.equal(fs.readFileSync(f, 'utf8'), '{bozuk');
});
