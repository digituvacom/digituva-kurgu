// The bridge key is made on each computer the first time and never ships with the package.
// The panel reads the same file (panel/token.js). It lives in the user's home folder and not in AppData,
// because Windows hides AppData writes of store-packaged apps (Claude Desktop) from other programs.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { workDir } from './util.mjs';

export const KEY_FILE = 'baglanti-anahtari.txt';
const VALID = /^[0-9a-f]{48}$/;
const read = (file) => { try { const s = fs.readFileSync(file, 'utf8').trim(); return VALID.test(s) ? s : null; } catch { return null; } };

export function loadToken() {
  if (process.env.DIGITUVA_TOKEN) return process.env.DIGITUVA_TOKEN;
  const file = path.join(workDir(), KEY_FILE);
  const old = read(file); if (old) return old;
  const made = crypto.randomBytes(24).toString('hex');
  try { fs.writeFileSync(file, made, { flag: 'wx', mode: 0o600 }); return made; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  // Another Claude window may be writing it right now; a damaged file is replaced.
  for (let i = 0; i < 20; i++) { const s = read(file); if (s) return s; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  fs.writeFileSync(file, made, { mode: 0o600 }); return made;
}
