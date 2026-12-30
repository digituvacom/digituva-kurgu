// Raw RGBA (straight alpha) -> ffmpeg -> ProRes. Works with ffmpeg 4.1+.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export const ffmpegBin = p => p || process.env.FFMPEG_PATH || 'ffmpeg';

/**
 * Canvas pixels are straight-alpha after getImageData, but every fully transparent pixel is black.
 * ProRes is a lossy 8x8 DCT codec, so that black would ring into the glyph edges (dark fringe).
 * Give transparent pixels the average colour of their 8x8 block; empty blocks inherit from neighbours.
 */
export function bleed(data, w, h) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, w * h * 4), zero = Buffer.alloc(w * 4 * 8);
  const px = new Uint32Array(data.buffer, data.byteOffset, w * h);
  const bw = Math.ceil(w / 8), bh = Math.ceil(h / 8);
  const col = new Uint32Array(bw * bh);
  const state = new Uint8Array(bw * bh); // 0 empty, 1 mixed, 2 all covered
  for (let by = 0; by < bh; by++) {
    const y1 = Math.min(h, by * 8 + 8);
    const o = by * 8 * w * 4, n = (y1 - by * 8) * w * 4;
    if (bytes.compare(zero, 0, n, o, o + n) === 0) continue; // memcmp skip of empty rows
    for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * 8, x1 = Math.min(w, x0 + 8);
      let r = 0, g = 0, b = 0, s = 0, holes = false;
      for (let y = by * 8; y < y1; y++) for (let i = y * w + x0, e = y * w + x1; i < e; i++) {
        const v = px[i];
        if (v === 0) { holes = true; continue; }
        const a = v >>> 24;
        if (a === 0) { holes = true; continue; }
        r += (v & 255) * a; g += (v >>> 8 & 255) * a; b += (v >>> 16 & 255) * a; s += a;
      }
      if (!s) continue;
      const k = by * bw + bx;
      col[k] = Math.round(r / s) | Math.round(g / s) << 8 | Math.round(b / s) << 16;
      state[k] = holes ? 1 : 2;
    }
  }
  const fill = (bx, by, c) => {
    const y1 = Math.min(h, by * 8 + 8), x1 = Math.min(w, bx * 8 + 8);
    for (let y = by * 8; y < y1; y++) for (let i = y * w + bx * 8, e = y * w + x1; i < e; i++) if (px[i] >>> 24 === 0) px[i] = c;
  };
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const k = by * bw + bx;
    if (state[k] === 1) fill(bx, by, col[k]);
    else if (state[k] === 0) {
      const n = bx && state[k - 1] ? k - 1 : bx < bw - 1 && state[k + 1] ? k + 1 : by && state[k - bw] ? k - bw : by < bh - 1 && state[k + bw] ? k + bw : -1;
      if (n >= 0 && col[n]) fill(bx, by, col[n]);
    }
  }
  return data;
}

/**
 * Light on black -> the same light with straight alpha, so it can be dropped on a track without a blend mode.
 * alpha = brightest channel; "normal" over the picture then gives light + (1 - alpha) * picture, very close to screen.
 */
export function lightToAlpha(data) {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (a > 0 && a < 255) { const k = 255 / a; data[i] = r * k + .5; data[i + 1] = g * k + .5; data[i + 2] = b * k + .5; }
    data[i + 3] = a;
  }
  return data;
}

/** Opens a ProRes encoder. write(buf) resolves when the pipe can take more; finish() resolves when the file is closed. */
export function openEncoder({ ffmpegPath, outPath, width, height, fps, alpha = true, light = false }) {
  mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${width}x${height}`, '-framerate', String(fps), '-i', 'pipe:0', '-an',
    '-vf', `scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=${alpha ? 'yuva444p10le' : 'yuv422p10le'}`,
    '-c:v', 'prores_ks', '-profile:v', alpha ? '4444' : 'standard', '-vendor', 'apl0',
    ...(alpha ? ['-alpha_bits', light ? '8' : '16', '-qscale:v', light ? '64' : '6'] /* light: random noise, colour precision is irrelevant */ : ['-qscale:v', '8']),
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-movflags', '+write_colr', '-f', 'mov', outPath];
  const p = spawn(ffmpegBin(ffmpegPath), args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
  let err = '', failed = null;
  p.stderr.on('data', d => { err = (err + d).slice(-2000); });
  p.stdin.on('error', () => {});
  const closed = new Promise((res, rej) => {
    p.on('error', e => { failed = new Error(`ffmpeg başlatılamadı: ${e.message}`); rej(failed); });
    p.on('close', c => { if (c === 0) res(); else { failed ||= new Error(`ffmpeg hata verdi (${c}): ${err.trim()}`); rej(failed); } });
  });
  closed.catch(() => {});
  return {
    write(buf) {
      if (failed) return Promise.reject(failed);
      const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
      return new Promise((res, rej) => { const done = () => res(); p.stdin.write(b, e => e ? closed.then(done, rej) : done()); });
    },
    async finish() { p.stdin.end(); await closed; },
    async abort() { p.stdin.destroy(); p.kill(); await closed.catch(() => {}); rmSync(outPath, { force: true }); },
  };
}
