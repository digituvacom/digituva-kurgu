// Template files for the panel's library: drawn on request, kept under a name made from their settings, so the
// same card is ready at once the next time. Drawn with real transparency: no blend mode is needed after a drop.
import fs from 'node:fs';
import path from 'node:path';
import { HEAVY, HEAVY_MAX } from './autoedit.mjs';
import { media } from './media.mjs';
import { CancelledError, UserError, clamp, discard, ffmpegPath, log, normFps, safeName, sha, throwIfAborted, workDir } from './util.mjs';

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const number = (v, fallback, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const colour = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined);
const DRAWING = 1; // raise when the drawing code changes, so old files are not reused

/** Panel input is checked here: only known ids, bounded sizes and lengths. */
async function readRequest(m) {
  const base = { width: Math.round(number(m.width, 1920, 64, 8192)), height: Math.round(number(m.height, 1080, 64, 8192)), fps: normFps(number(m.fps, 25, 10, 120)) };
  if (m.kind === 'title') {
    const style = (await (await media('listTitleStyles'))()).find((s) => s.id === m.id);
    if (!style) throw new UserError('Bu yazı şablonu bu sürümde yok.', 'STIL_YOK');
    const words = text(m.text, 600); if (!words) throw new UserError('Önce yazıyı girin.', 'YAZI_YOK');
    return { kind: 'title', name: `${style.name} - ${words.split('\n')[0]}`, args: { ...base, style: style.id, text: words, subtitle: text(m.subtitle, 200) || undefined, color: colour(m.color), size: number(m.size, undefined, 0.3, 3), duration: number(m.duration, 5, 1, 60) } };
  }
  if (m.kind === 'overlay') {
    const overlay = (await (await media('listOverlays'))()).find((o) => o.id === m.id);
    if (!overlay) throw new UserError('Bu efekt bu sürümde yok.', 'EFEKT_YOK');
    return { kind: 'overlay', name: overlay.name, args: { ...base, id: overlay.id, duration: number(m.duration, 8, 1, HEAVY.has(overlay.id) ? HEAVY_MAX : 60), seed: 1, transparent: true } };
  }
  throw new UserError('Bilinmeyen şablon türü.', 'TUR');
}

export class Templates {
  #tail = Promise.resolve(); #running = new Map(); #stop = new AbortController();
  /** @param {{send:(event:object)=>void}} options */
  constructor({ send }) { this.send = send; }
  busy() { return this.#running.size > 0; }
  close() { this.#stop.abort(); }

  /** One drawing at a time; every answer carries the card's key. Never throws. */
  async request(m) {
    const key = text(m?.key, 300); if (!key) return;
    const tell = (state, extra = {}) => this.send({ type: 'template', key, state, ...extra });
    try {
      const job = await readRequest(m);
      const file = path.join(workDir('sablonlar'), `${safeName(job.name).slice(0, 60)}-${sha(JSON.stringify([DRAWING, job])).slice(0, 10)}.mov`);
      const ready = (duration) => tell('ready', { path: file, name: job.name, duration });
      if (fs.existsSync(file) && !this.#running.has(file)) return ready(job.args.duration);
      const waiting = this.#running.get(file); if (waiting) { waiting.push(tell); return tell('drawing', { pct: 0 }); }
      const listeners = [tell]; this.#running.set(file, listeners); tell('drawing', { pct: 0 });
      const all = (state, extra) => { for (const say of listeners) say(state, extra); };
      const work = this.#tail.then(async () => {
        const part = file.replace(/\.mov$/, '.yarim.mov'); let sent = 0; const { signal } = this.#stop;
        try {
          throwIfAborted(signal); const render = await media(job.kind === 'title' ? 'renderTitle' : 'renderOverlay');
          const r = await render({ ...job.args, outPath: part, ffmpegPath: ffmpegPath(), onProgress: (pct) => { throwIfAborted(signal); if (pct - sent >= 5) { sent = pct; all('drawing', { pct: Math.min(99, pct) }); } } });
          fs.renameSync(part, file); this.#running.delete(file); all('ready', { path: file, name: job.name, duration: r.duration ?? job.args.duration });
        } catch (e) {
          discard(part); this.#running.delete(file); if (e instanceof CancelledError) return;
          if (!(e instanceof UserError)) log('şablon', e.stack); all('failed', { error: e instanceof UserError ? e.message : `Şablon hazırlanamadı: ${e.message}` });
        }
      });
      this.#tail = work; await work;
    } catch (e) { if (!(e instanceof UserError)) log('şablon', e.stack); tell('failed', { error: e instanceof UserError ? e.message : `Şablon hazırlanamadı: ${e.message}` }); }
  }
}
