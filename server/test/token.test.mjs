import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const url = new URL('../src/token.mjs', import.meta.url).href;
const ask = (home) => { const env = { ...process.env, HOME: home, USERPROFILE: home }; delete env.DIGITUVA_TOKEN; delete env.DIGITUVA_WORKDIR; return spawnSync(process.execPath, ['--input-type=module', '-e', `import {loadToken} from ${JSON.stringify(url)}; process.stdout.write(loadToken())`], { env, encoding: 'utf8' }).stdout; };
test('the key is made once per computer and repaired when damaged', () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), 'dğ a ')), b = fs.mkdtempSync(path.join(os.tmpdir(), 'dğ b '));
  const one = ask(a); assert.match(one, /^[0-9a-f]{48}$/); assert.equal(ask(a), one); assert.notEqual(ask(b), one);
  const f = path.join(a, 'DigituvaKurgu', 'baglanti-anahtari.txt'); assert.equal(fs.readFileSync(f, 'utf8'), one);
  fs.writeFileSync(f, 'bozuk'); const fixed = ask(a); assert.match(fixed, /^[0-9a-f]{48}$/); assert.equal(ask(a), fixed);
});
