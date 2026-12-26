import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export class UserError extends Error {
  constructor(message, code = 'KULLANICI') { super(message); this.name = 'UserError'; this.code = code; }
}
export class CancelledError extends UserError {
  constructor() { super('İşlem iptal edildi.', 'IPTAL'); this.name = 'CancelledError'; }
}
export const throwIfAborted = (signal) => { if (signal?.aborted) throw new CancelledError(); };

export function workDir(...parts) {
  const root = process.env.DIGITUVA_WORKDIR
    || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'DigituvaKurgu') : path.join(os.homedir(), '.digituva-kurgu'));
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveBinary(envName, base) {
  if (process.env[envName]) return process.env[envName];
  const exe = process.platform === 'win32' ? `${base}.exe` : base;
  const bundled = path.join(here, '..', 'bin', exe);
  return fs.existsSync(bundled) ? bundled : base;
}
export const ffmpegPath = () => resolveBinary('FFMPEG_PATH', 'ffmpeg');
export const ffprobePath = () => resolveBinary('FFPROBE_PATH', 'ffprobe');

export const log = (...a) => { try { process.stderr.write(`[digituva-kurgu] ${a.join(' ')}\n`); } catch { /* stderr closed */ } };

/** The bundled ffmpeg cannot open Windows paths over 260 characters without the \\\\?\\ prefix (Node adds it by itself). */
export const longPath = (a, platform = process.platform) => (platform === 'win32' && a.length >= 248 && path.win32.isAbsolute(a) ? path.win32.toNamespacedPath(a) : a);
/** Windows ignores case and accepts both slashes; Claude may write either. */
export const samePath = (a, b, platform = process.platform) => { const n = (p) => { const s = String(p).normalize('NFC'); return platform === 'win32' ? path.win32.normalize(s).toLowerCase() : s; }; return n(a) === n(b); };
/** Deletes one of our temporary files. Premiere or a virus scanner may still hold it; that must never fail a job. */
export function discard(...files) { for (const f of files) if (f) try { fs.rmSync(f, { force: true, maxRetries: 2, retryDelay: 50 }); } catch (e) { log(`Geçici dosya silinemedi: ${e.message}`); } }

// ---- child processes -------------------------------------------------------
const children = new Set();
export function killAllChildren() { for (const c of children) { try { c.kill('SIGKILL'); } catch { /* already gone */ } } }
export const liveChildCount = () => children.size;

/**
 * Runs a binary with an argument array (never a shell string).
 * onData streams stdout chunks (return value ignored); otherwise stdout is collected.
 */
export function run(bin, args, { signal, timeout = 0, input, onData, onStderr, maxBuffer = 1 << 30, allowFail = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new CancelledError());
    const child = spawn(bin, args.map(longPath), { windowsHide: true, stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    children.add(child);
    const out = []; let size = 0; let err = ''; let timer; let failure = null;
    const kill = (e) => { failure ??= e; try { child.kill('SIGKILL'); } catch { /* gone */ } };
    const onAbort = () => kill(new CancelledError());
    signal?.addEventListener('abort', onAbort, { once: true });
    if (timeout) timer = setTimeout(() => kill(new UserError(`${path.basename(bin)} zaman aşımına uğradı.`, 'ZAMAN_ASIMI')), timeout);
    child.stdout.on('data', (d) => {
      if (onData) { try { onData(d); } catch (e) { kill(e); } return; }
      size += d.length;
      if (size > maxBuffer) return kill(new UserError('Çıktı beklenenden büyük.', 'TAMPON'));
      out.push(d);
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-8000); onStderr?.(String(d)); });
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); children.delete(child); };
    child.on('error', (e) => {
      cleanup();
      reject(e.code === 'ENOENT'
        ? new UserError(`${path.basename(bin)} bulunamadı. Kurulum eksik olabilir; FFMPEG_PATH / FFPROBE_PATH ayarını kontrol edin.`, 'FFMPEG_YOK') : e);
    });
    child.on('close', (code) => {
      cleanup();
      if (failure) return reject(failure);
      if (code !== 0 && !allowFail) {
        const e = new UserError(`${path.basename(bin)} hata verdi (${code}): ${err.trim().split('\n').slice(-3).join(' | ')}`, 'FFMPEG_HATA');
        return reject(e);
      }
      resolve({ stdout: Buffer.concat(out), stderr: err, code });
    });
    if (input) { child.stdin.on('error', () => {}); child.stdin.end(input); }
  });
}
export const ffmpeg = (args, opts) => run(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args], opts);
/** ffmpeg reading stdin (no -nostdin). */
export const ffmpegIn = (args, input, opts) => run(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', ...args], { ...opts, input });

// ---- small helpers ---------------------------------------------------------
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round = (v, d = 3) => { const m = 10 ** d; return Math.round(v * m) / m; };
export const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
export const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const std = (a) => { const m = mean(a); return a.length ? Math.sqrt(mean(a.map((v) => (v - m) ** 2))) : 0; };
export const sleep = (ms, signal) => new Promise((res, rej) => {
  if (signal?.aborted) return rej(new CancelledError());
  const onAbort = () => { clearTimeout(t); rej(new CancelledError()); };
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); res(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});
export const sha = (s) => createHash('sha1').update(s).digest('hex');
export const fmtTime = (s) => {
  const t = Math.max(0, Math.round(s)); const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`;
};

export async function mapLimit(items, limit, fn, signal) {
  const out = new Array(items.length); let next = 0; let failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && !failed) {
      throwIfAborted(signal);
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { failed = true; throw e; }
    }
  }));
  return out;
}

export function assertFile(p, what = 'Dosya') {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new UserError(`${what} için tam yol gerekli: ${p}`, 'YOL');
  let st; try { st = fs.statSync(p); } catch { throw new UserError(`${what} bulunamadı: ${p}`, 'YOL'); }
  if (!st.isFile()) throw new UserError(`${what} bir dosya değil: ${p}`, 'YOL');
  return st;
}

/** Returns a path that does not exist yet ("ad (2).mp4"): existing files are never overwritten. */
export function freePath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 2; ; i++) { const c = path.join(dir, `${name} (${i})${ext}`); if (!fs.existsSync(c)) return c; }
}
let unique = 0;
/** Fresh file name inside the work dir. */
export const workFile = (sub, stem, ext) => freePath(path.join(workDir(sub), `${safeName(stem)}-${Date.now().toString(36)}${(unique++).toString(36)}${ext}`));
export const safeName = (s) => String(s).normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 80) || 'dosya';

export function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  // on Windows the rename fails while another program has the old file open
  try { fs.renameSync(tmp, file); } catch { try { fs.copyFileSync(tmp, file); } catch (e) { log(`Kaydedilemedi: ${file}: ${e.message}`); } discard(tmp); }
}
export function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** Exact NTSC rates; everything in the planner runs on integer frames. */
export function normFps(f) {
  for (const n of [24000 / 1001, 30000 / 1001, 60000 / 1001, 120000 / 1001]) if (Math.abs(f - n) < 0.02) return n;
  return Math.abs(f - Math.round(f)) < 0.02 ? Math.round(f) : f;
}
