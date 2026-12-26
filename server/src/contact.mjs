// Contact sheets as MCP images. Labels use a tiny built-in bitmap font, so neither the
// ffmpeg drawtext filter nor a canvas library is required.
import { grabFrames, probe } from './analyze.mjs';
import { CancelledError, UserError, ffmpegIn, fmtTime, mapLimit, clamp } from './util.mjs';

const FONT = {
  0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111', 3: '11111000100010000010000011000101110',
  4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110', 6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000',
  8: '01110100011000101110100011000101110', 9: '01110100011000101111000010001001100', ':': '00000001000010000000001000010000000', '#': '01010010101111101010111110101001010', '.': '00000000000000000000000000110001100', '-': '00000000000000011111000000000000000', ' ': '0'.repeat(35),
};
const MAX_BYTES = 950 * 1024;

function drawText(img, W, H, x, y, text, k, rgb) {
  for (const ch of text) {
    const g = FONT[ch]; if (!g) { x += 6 * k; continue; }
    for (let i = 0; i < 35; i++) if (g[i] === '1') for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
      const X = x + (i % 5) * k + a, Y = y + Math.floor(i / 5) * k + b; if (X < W && Y < H) img.set(rgb, (Y * W + X) * 3);
    }
    x += 6 * k;
  }
}

/** tiles: [{file,time,label}] -> {data(base64), mimeType, failed[]} */
export async function composeSheet(tiles, { cols, tileW = 256, tileH = 144, signal, timeout = 33000 } = {}) {
  if (!tiles.length) throw new UserError('Gösterilecek kare yok.', 'BOS');
  const n = tiles.length; cols = cols ?? clamp(Math.ceil(Math.sqrt(n * 0.9)), 1, 8); const rows = Math.ceil(n / cols); const bar = 20; const gap = 4;
  const W = cols * (tileW + gap) + gap, H = rows * (tileH + bar + gap) + gap; const img = Buffer.alloc(W * H * 3, 24); const failed = [];
  const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), timeout); const fwd = () => ac.abort(); signal?.addEventListener('abort', fwd, { once: true });
  try {
    await mapLimit(tiles, 4, async (t, i) => {
      let f; try { if (!ac.signal.aborted) [f] = await grabFrames(t.file, { t: t.time, frames: 1, w: tileW, h: tileH, pad: true, signal: ac.signal, timeout: 15000 }); } catch (e) { if (signal?.aborted) throw new CancelledError(); }
      const x0 = gap + (i % cols) * (tileW + gap), y0 = gap + Math.floor(i / cols) * (tileH + bar + gap);
      if (f) for (let y = 0; y < tileH; y++) f.copy(img, ((y0 + bar + y) * W + x0) * 3, y * tileW * 3, (y + 1) * tileW * 3); else failed.push(t.label);
      drawText(img, W, H, x0 + 4, y0 + 3, t.label, 2, [79, 195, 247]);
    });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', fwd); }
  for (const q of [4, 7, 11, 18, 28]) {
    const { stdout } = await ffmpegIn(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', String(q), '-f', 'image2pipe', 'pipe:1'], img, { timeout: 20000 });
    if (stdout.length <= MAX_BYTES || q === 28) return { data: stdout.toString('base64'), mimeType: 'image/jpeg', width: W, height: H, failed };
  }
}

/** Chooses representative times. Uses segments when the clip has been analysed. */
export function tileTimes(clip, count) {
  const seg = clip.segments ?? [];
  if (count === 1) return [seg.length ? seg.reduce((a, s) => (s.bestScore > a.bestScore ? s : a)).best : clip.duration / 2];
  return Array.from({ length: count }, (_, i) => ((i + 0.5) * clip.duration) / count);
}

export async function overviewSheet(clips, { page = 1, perPage = 40, framesPerClip, signal } = {}) {
  const all = clips.flatMap((c) => tileTimes(c, framesPerClip ?? clamp(Math.round(c.duration / 25), 1, 6)).map((t) => ({ file: c.path, time: t, label: `#${c.no} ${fmtTime(t)}`, no: c.no })));
  const pages = Math.ceil(all.length / perPage); if (page > pages) throw new UserError(`Bu tabloda ${pages} sayfa var.`, 'SAYFA');
  const tiles = all.slice((page - 1) * perPage, page * perPage);
  return { image: await composeSheet(tiles, { signal }), tiles, page, pages };
}
export async function clipSheet(file, { from = 0, to, count = 20, no = 1, signal } = {}) {
  const m = await probe(file, { signal }); if (!m.hasVideo) throw new UserError('Bu dosyada görüntü yok.', 'BOZUK');
  const a = clamp(from, 0, m.duration), b = clamp(to ?? m.duration, 0, m.duration); if (b <= a) throw new UserError('Başlangıç, bitişten önce olmalı.', 'ARALIK');
  const tiles = Array.from({ length: count }, (_, i) => a + ((i + 0.5) * (b - a)) / count).map((t) => ({ file, time: t, label: `#${no} ${b - a < count * 2 ? `${t.toFixed(1)}` : fmtTime(t)}`, no }));
  return { image: await composeSheet(tiles, { signal }), tiles, page: 1, pages: 1 };
}
