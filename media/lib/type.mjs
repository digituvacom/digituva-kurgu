// Text layout: measuring, auto-fit with balanced wrapping, cached line/glyph sprites, ink-flow reveal.
import { createCanvas } from '@napi-rs/canvas';
import { clamp } from './util.mjs';
import { findFont, useFont } from './fonts.mjs';

const probe = createCanvas(8, 8).getContext('2d');
export const upperTR = s => String(s).toLocaleUpperCase('tr');
const CAPS = new Set();
/** Alias of a font + remembers whether its lowercase is drawn as capitals (needs Turkish upper-casing: i -> İ). */
export function face(name, fallback) {
  const alias = useFont(name, fallback);
  if ((findFont(name) || findFont(fallback))?.capsOnly) CAPS.add(alias);
  return alias;
}
function setFont(ctx, alias, size, track) {
  ctx.font = `${size}px "${alias}"`;
  ctx.lang = 'tr'; // enables Turkish locl: no dot-eating fi ligature
  ctx.letterSpacing = `${track}px`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}
function measure(alias, size, track, str) {
  setFont(probe, alias, size, track);
  const m = probe.measureText(str);
  return { adv: m.width - (str ? track : 0), l: m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, a: m.actualBoundingBoxAscent, d: m.actualBoundingBoxDescent };
}
/** Separators such as · or / never start a line. */
const words = p => p.split(/ (?![·•\/|–—-](?: |$))/);
/** Splits words into n lines so that the widest line is as narrow as possible. */
function balance(words, n, width) {
  if (n >= words.length) return words.slice();
  const w = words.map(width), sp = width(' ');
  let lo = Math.max(...w), hi = w.reduce((a, b) => a + b + sp, 0);
  const wrap = lim => {
    const out = []; let cur = '', cw = 0;
    words.forEach((x, i) => { if (cur && cw + sp + w[i] > lim) { out.push(cur); cur = x; cw = w[i]; } else { cw += (cur ? sp : 0) + w[i]; cur = cur ? cur + ' ' + x : x; } });
    out.push(cur); return out;
  };
  for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (wrap(mid).length <= n) hi = mid; else lo = mid; }
  return wrap(hi + .01);
}

/**
 * Fits text into a box. opts: font alias, max size px, maxW, maxH, maxLines, track (em), lead (em), upper, align.
 * Returns a Block whose ink top is y=0; x=0 is the anchor (centre / left / right by align).
 */
export function fit(text, o) {
  const { font, max, maxW, maxH = Infinity, maxLines = 1, track = 0, lead = 1.12, align = 'center', upper = false, minLines = 1 } = o;
  let str = String(text ?? '').replace(/[\t\r ]+/g, ' ').trim();
  if (upper || CAPS.has(font)) str = upperTR(str);
  const b = new Block(font, track, align);
  if (!str) return b;
  const R = 100, width = s => measure(font, R, track * R, s).adv;
  const paras = str.split('\n').map(s => s.trim()).filter(Boolean);
  let best = null;
  for (let n = Math.max(1, minLines); n <= Math.max(1, maxLines, minLines); n++) {
    const lines = paras.length > 1
      ? paras.flatMap(p => balance(words(p), Math.max(1, n - paras.length + 1), width))
      : balance(words(paras[0]), n, width);
    const ms = lines.map(l => measure(font, R, track * R, l));
    const wide = Math.max(...ms.map(m => Math.max(m.adv, m.r + Math.max(0, m.l))));
    const high = ms[0].a + ms.at(-1).d + (lines.length - 1) * lead * R;
    const size = Math.min(max, maxW / wide * R, maxH / high * R);
    const score = size * (1 - .13 * (lines.length - 1));
    if (!best || score > best.score * 1.001) best = { score, size, lines };
    if (n >= str.split(/\s/).length) break;
  }
  b.set(best.size, best.lines, lead);
  return b;
}

export class Block {
  constructor(font, track, align) { Object.assign(this, { font, trackEm: track, align, size: 0, lines: [], w: 0, h: 0, asc: 0, leadPx: 0, cache: new Map() }); }
  get empty() { return !this.lines.length; }
  set(size, lines, lead) {
    this.size = size; this.track = this.trackEm * size; this.leadPx = lead * size;
    this.lines = lines.map((str, i) => {
      const m = measure(this.font, size, this.track, str);
      const x = this.align === 'center' ? -(m.r - m.l) / 2 : this.align === 'right' ? -m.r : m.l; // optical (ink) alignment
      return { str, i, ...m, x, inkW: m.r + m.l };
    });
    this.asc = this.lines[0].a;
    this.lines.forEach((l, i) => { l.y = this.asc + i * this.leadPx; });
    this.h = this.lines.at(-1).y + this.lines.at(-1).d;
    this.w = Math.max(...this.lines.map(l => l.inkW));
    this.capH = measure(this.font, size, 0, 'H').a;
  }
  /** Left edge of the ink relative to the anchor. */
  get left() { return this.align === 'center' ? -this.w / 2 : this.align === 'right' ? -this.w : 0; }
  sprite(key, make) { let s = this.cache.get(key); if (!s) { s = make(); this.cache.set(key, s); } return s; }
  _paint(str, m, fill, stroke) {
    const pad = Math.ceil(this.size * .35 + 4 + (stroke || 0));
    const l = Math.ceil(Math.max(0, m.l)) + pad, a = Math.ceil(Math.max(m.a, this.size * .2)) + pad;
    const c = createCanvas(Math.ceil(l + Math.max(1, m.r) + pad), Math.ceil(a + Math.max(m.d, 0) + pad)), x = c.getContext('2d');
    setFont(x, this.font, this.size, this.track);
    const paint = typeof fill === 'function' ? fill(x, l, a - this.capH, Math.max(1, m.r), this.capH) : fill;
    if (stroke) { x.strokeStyle = paint; x.lineWidth = stroke; x.lineJoin = 'round'; x.strokeText(str, l, a); }
    else { x.fillStyle = paint; x.fillText(str, l, a); }
    return { c, ox: l, oy: a };
  }
  lineSprite(i, fill, { stroke = 0, key = '' } = {}) {
    const l = this.lines[i];
    return this.sprite(`L${i}|${key || (typeof fill === 'function' ? fill.key : fill)}|${stroke}`, () => this._paint(l.str, l, fill, stroke));
  }
  drawLine(ctx, i, x, y, fill, o = {}) {
    const { a = 1 } = o; if (a <= 0) return;
    const l = this.lines[i], s = this.lineSprite(i, fill, o), g = ctx.globalAlpha;
    ctx.globalAlpha = g * clamp(a);
    ctx.drawImage(s.c, x + l.x - s.ox, y + l.y - s.oy);
    ctx.globalAlpha = g;
  }
  draw(ctx, x, y, fill, o) { for (let i = 0; i < this.lines.length; i++) this.drawLine(ctx, i, x, y, fill, o); }
  /** Per-character boxes (kerning kept through prefix measuring). x,y = pen origin relative to anchor/top. */
  get glyphs() {
    return this.sprite('#g', () => {
      const out = []; let word = 0, n = 0;
      for (const l of this.lines) {
        const chars = Array.from(l.str); let pre = '';
        chars.forEach((ch, ci) => {
          const m = measure(this.font, this.size, 0, ch);
          pre += ch;
          const end = measure(this.font, this.size, this.track, pre).adv;
          if (ch.trim()) out.push({ ch, x: l.x + end - m.adv, y: l.y, w: m.adv, m, line: l.i, ci, word, n: n++ });
          else word++;
        });
        word++;
      }
      return out;
    });
  }
  get words() { return this.sprite('#w', () => { const w = []; for (const g of this.glyphs) (w[g.word] ||= []).push(g); return w.filter(Boolean).map(gs => ({ gs, x: gs[0].x, y: gs[0].y, w: gs.at(-1).x + gs.at(-1).w - gs[0].x, str: gs.map(g => g.ch).join(''), line: gs[0].line })); }); }
  glyphSprite(g, fill, blur) {
    return this.sprite(`G${g.ch}|${typeof fill === 'function' ? fill.key : fill}|${blur}`, () => {
      const s = this._paint(g.ch, g.m, fill, 0);
      if (!blur) return s;
      const p = Math.ceil(blur * 2.5), c = createCanvas(s.c.width + 2 * p, s.c.height + 2 * p), x = c.getContext('2d');
      x.filter = `blur(${blur}px)`; x.drawImage(s.c, p, p);
      return { c, ox: s.ox + p, oy: s.oy + p };
    });
  }
  /** o: a alpha, blur px (quantised + cross-faded), s scale, dx, dy, rot. Transforms pivot on the glyph's optical middle. */
  drawGlyph(ctx, g, x, y, fill, o = {}) {
    const { a = 1, blur = 0, s = 1, sy = s, dx = 0, dy = 0, rot = 0 } = o; if (a <= 0.002) return;
    const ga = ctx.globalAlpha, put = (bl, al) => {
      if (al <= 0.002) return;
      const sp = this.glyphSprite(g, fill, bl);
      ctx.globalAlpha = ga * al;
      if (s === 1 && sy === 1 && !rot) ctx.drawImage(sp.c, x + g.x + dx - sp.ox, y + g.y + dy - sp.oy);
      else {
        const px = g.w / 2, py = -this.capH / 2;
        ctx.save(); ctx.translate(x + g.x + dx + px, y + g.y + dy + py); if (rot) ctx.rotate(rot); ctx.scale(s, sy);
        ctx.drawImage(sp.c, -px - sp.ox, -py - sp.oy); ctx.restore();
      }
    };
    const unit = Math.max(1, this.size / 40), q = blur / unit; // blur levels: 0,1,2,4,8 units
    if (q < .05) put(0, a);
    else {
      const L = [0, 1, 2, 4, 8, 16]; let k = 0; while (k < L.length - 2 && q > L[k + 1]) k++;
      const p = clamp((q - L[k]) / (L[k + 1] - L[k]));
      put(L[k] * unit, a * (1 - p)); put(L[k + 1] * unit, a * p);
    }
    ctx.globalAlpha = ga;
  }
}

/**
 * Handwriting reveal for ANY font: geodesic distance through the letter shapes from their left-most point,
 * joined strokes flow like ink, dots and breves land after their word. draw(ctx,x,y,p) p 0..1.
 */
export function inkFlow(block, fill) {
  const parts = block.lines.map((l, i) => {
    const s = block.lineSprite(i, fill), W = s.c.width, H = s.c.height;
    const q = Math.min(1, Math.max(.25, 700 / W)), w = Math.max(1, Math.round(W * q)), h = Math.max(1, Math.round(H * q));
    const m = createCanvas(w, h), mx = m.getContext('2d'); mx.imageSmoothingQuality = 'high'; mx.drawImage(s.c, 0, 0, w, h);
    const d = mx.getImageData(0, 0, w, h).data, N = w * h;
    const comp = new Int32Array(N), dist = new Float32Array(N).fill(-1), queue = new Int32Array(N), comps = [];
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
      const k = y * w + x; if (d[k * 4 + 3] < 36 || comp[k]) continue;
      const id = comps.length + 1; let head = 0, tail = 0, far = 0;
      queue[tail++] = k; comp[k] = id; dist[k] = 0; let x1 = x;
      while (head < tail) {
        const c = queue[head++], cx = c % w, cy = (c / w) | 0; if (cx > x1) x1 = cx; if (dist[c] > far) far = dist[c];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx; if (comp[n] || d[n * 4 + 3] < 36) continue;
          comp[n] = id; dist[n] = dist[c] + (dx && dy ? 1.35 : 1); queue[tail++] = n;
        }
      }
      comps.push({ id, x0: x, x1, far: far + 1, area: tail });
    }
    const big = Math.max(1, ...comps.map(c => c.area)) , main = comps.filter(c => c.area > big * .07 || c.far > h * .3), dots = comps.filter(c => !main.includes(c));
    let cur = 0; for (const c of main) { c.start = cur; c.dur = c.far; cur += c.far * .72; }
    for (const c of dots) { const host = main.filter(k => k.x0 <= c.x0).at(-1) || main[0]; c.start = host ? host.start + host.dur * (host.x1 - host.x0 > 3 * h ? .95 : .85) + (c.x0 - host.x0) * .12 : 0; c.dur = c.far * 1.5; }
    const total = Math.max(1, ...comps.map(c => c.start + c.dur));
    const tm = new Float32Array(N).fill(9);
    const byId = [null, ...comps];
    for (let k = 0; k < N; k++) if (comp[k]) { const c = byId[comp[k]]; tm[k] = (c.start + dist[k] / c.far * c.dur) / total; }
    for (let it = 0; it < 3; it++) { // dilate so antialiased edges are covered
      const src = tm.slice();
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const k = y * w + x; if (src[k] < 9) continue; tm[k] = Math.min(src[k - 1], src[k + 1], src[k - w], src[k + w]); }
    }
    return { s, tm, w, h, W, H, l, len: total, mask: createCanvas(w, h), tmp: createCanvas(W, H) };
  });
  const sum = parts.reduce((a, p) => a + p.len, 0) || 1; let acc = 0;
  for (const p of parts) { p.t0 = acc / sum; acc += p.len; p.t1 = acc / sum; }
  return (ctx, x, y, prog) => {
    for (const p of parts) {
      const dx = x + p.l.x - p.s.ox, dy = y + p.l.y - p.s.oy, q = clamp((prog - p.t0) / (p.t1 - p.t0));
      if (q <= 0) continue;
      if (q >= 1) { ctx.drawImage(p.s.c, dx, dy); continue; }
      const mc = p.mask.getContext('2d'), id = mc.createImageData(p.w, p.h), px = new Uint32Array(id.data.buffer), soft = .035, e = q * (1 + soft);
      for (let k = 0; k < px.length; k++) { const v = (e - p.tm[k]) / soft; if (v > 0) px[k] = (v >= 1 ? 255 : v * 255) << 24 | 0xffffff; }
      mc.putImageData(id, 0, 0);
      const tc = p.tmp.getContext('2d'); tc.globalCompositeOperation = 'copy'; tc.drawImage(p.mask, 0, 0, p.W, p.H);
      tc.globalCompositeOperation = 'source-in'; tc.drawImage(p.s.c, 0, 0);
      ctx.drawImage(p.tmp, dx, dy);
    }
  };
}
