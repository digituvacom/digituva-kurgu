// Title engine: layout env, position/safe area, soft shadow, generic exits, frame streaming.
import { createCanvas } from '@napi-rs/canvas';
import { clamp, css, ease, mix, rng } from './lib/util.mjs';
import { findFont } from './lib/fonts.mjs';
import { face, fit } from './lib/type.mjs';
import { STYLES as BASE } from './lib/styles.mjs';
import { MORE } from './lib/styles2.mjs';
import { bleed, openEncoder } from './lib/encode.mjs';

const STYLES = [...BASE, ...MORE];
const byId = new Map(STYLES.map(s => [s.id, s]));
const DEFAULTS = { color: '#FFFDF8', accent: '#E8C88F', size: 1, position: 'center', duration: 5 };

export function listTitleStyles() {
  return STYLES.map(({ id, name, description, category, defaultFont, defaults }) => ({ id, name, description, category, defaultFont, defaults: { ...DEFAULTS, ...defaults } }));
}

const POS = {
  center: [.5, .5], orta: [.5, .5], merkez: [.5, .5], top: [.5, 0], ust: [.5, 0], 'üst': [.5, 0], bottom: [.5, 1], alt: [.5, 1], left: [0, .5], sol: [0, .5], right: [1, .5], sag: [1, .5], 'sağ': [1, .5],
  'lower-left': [0, 1], 'bottom-left': [0, 1], 'sol-alt': [0, 1], 'lower-right': [1, 1], 'bottom-right': [1, 1], 'sag-alt': [1, 1], 'sağ-alt': [1, 1],
  'top-left': [0, 0], 'upper-left': [0, 0], 'sol-ust': [0, 0], 'sol-üst': [0, 0], 'top-right': [1, 0], 'upper-right': [1, 0], 'sag-ust': [1, 0], 'sağ-üst': [1, 0],
  'lower-third': [.5, 1], 'alt-orta': [.5, 1], 'ust-orta': [.5, 0], 'üst-orta': [.5, 0],
};
function resolvePosition(position, safe, W, H, b) {
  if (position && typeof position === 'object') {
    const [px, py] = Array.isArray(position) ? position : [position.x, position.y]; // centre of the block, normalised to the frame
    if (Number.isFinite(px) && Number.isFinite(py)) return [px * W - b.w / 2, py * H - b.h / 2];
  }
  const [ax, ay] = POS[String(position || 'center').trim().toLowerCase().replace(/[ _]+/g, '-')] || POS.center;
  return [safe.x + (safe.w - b.w) * ax, safe.y + (safe.h - b.h) * ay];
}
const num = (v, d, lo, hi) => clamp(Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d, lo, hi);

/** Prepares a title once; frame(i) then paints any frame in any order (pure function of time). */
export function createTitle(args = {}) {
  const style = byId.get(args.style || STYLES[0].id);
  if (!style) throw new Error(`Bilinmeyen başlık stili: ${args.style}`);
  const d = { ...DEFAULTS, ...style.defaults };
  const W = Math.round(num(args.width, 1920, 64, 8192)) & ~1, H = Math.round(num(args.height, 1080, 64, 8192)) & ~1, fps = num(args.fps, 25, 1, 120);
  const duration = num(args.duration, d.duration, .4, 600), n = Math.max(2, Math.round(duration * fps));
  const S = Math.min(W, H) / 1080, portrait = H > W * 1.05, square = !portrait && W < H * 1.2;
  // social UIs cover the bottom fifth of 9:16 video
  const safe = portrait ? { x: W * .07, y: H * .11, w: W * .86, h: H * .69 } : { x: W * .07, y: H * .08, w: W * .86, h: H * .84 };
  // size: multiplier (0.3-3) or, when above 10, pixels of the main line at 1080p relative to a 120 px base
  let size = num(args.size, d.size, .05, 2000); size = clamp(size > 10 ? size / 120 : size, .3, 3);
  let text = String(args.text ?? '').replace(/\\n/g, '\n').trim(), sub = String(args.subtitle ?? '').replace(/\\n/g, '\n').trim();
  if (!text && sub) { text = sub; sub = ''; }
  const k = Math.max(1, (style.inDur + style.outDur + .5) / duration); // short titles play the same moves faster
  const D = duration * k;
  const F = face(findFont(args.font) ? args.font : style.defaultFont), F2 = face(style.subFont || 'montserrat');
  const e = {
    W, H, S, portrait, square, safe, D, fps, text, sub, F, F2, seed: 7, rng: s => rng(s ?? 7), color: args.color || d.color, accent: args.accent || d.accent, soft: mix(args.color || d.color, args.accent || d.accent, .28), inDur: style.inDur, outDur: style.outDur, size,
    u: v => v * S,
    /** main text block; max is the px size on a 1080 frame */
    fit: (t, o) => fit(t, { font: F, ...o, max: o.max * S * size, maxW: Math.min(safe.w, o.maxW ?? safe.w), maxH: Math.min(safe.h, o.maxH ?? safe.h) }),
    /** secondary text: small tracked capitals unless overridden */
    cap: (t = sub, o = {}) => fit(t, { font: F2, track: .24, upper: true, maxLines: 2, lead: 1.5, ...o, max: (o.max ?? 30) * 1.2 * S * Math.sqrt(size), maxW: Math.min(safe.w, o.maxW ?? safe.w * .92) }),
    tmp: (() => { const m = new Map(); return (key, w, h) => { w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h)); let c = m.get(key); if (!c || c.width !== w || c.height !== h) { c = createCanvas(w, h); m.set(key, c); } const x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none'; x.clearRect(0, 0, w, h); return x; }; })(),
  };
  const empty = !text && !sub;
  const built = empty ? { bounds: { x: 0, y: 0, w: 1, h: 1 }, draw() {} } : style.build(e);
  const b = built.bounds;
  let [ox, oy] = built.full ? [0, 0] : resolvePosition(args.position || d.position, safe, W, H, b);
  if (!built.full) { // keep the block inside the safe area whenever it fits
    ox = b.w <= safe.w ? clamp(ox, safe.x, safe.x + safe.w - b.w) : (W - b.w) / 2;
    oy = b.h <= safe.h ? clamp(oy, safe.y, safe.y + safe.h - b.h) : (H - b.h) / 2;
    ox -= b.x; oy -= b.y;
  }
  ox = Math.round(ox); oy = Math.round(oy);
  const pad = (built.pad ?? 110) * S, padY = Math.min(pad, 150 * S); // wide movers only need sideways room
  const x0 = built.full ? 0 : Math.max(0, Math.floor((ox + b.x - pad) / 8) * 8), y0 = built.full ? 0 : Math.max(0, Math.floor((oy + b.y - padY) / 8) * 8);
  const x1 = built.full ? W : Math.min(W, Math.ceil((ox + b.x + b.w + pad) / 8) * 8), y1 = built.full ? H : Math.min(H, Math.ceil((oy + b.y + b.h + padY) / 8) * 8);
  const rw = x1 - x0, rh = y1 - y0;

  const F0 = createCanvas(rw, rh), fx = F0.getContext('2d'), out = createCanvas(rw, rh), cx = out.getContext('2d');
  // two-layer drop shadow computed from the frame's own alpha, so it follows every animation
  const shade = num(args.shadow, style.shadow ?? 1, 0, 2);
  const layers = [{ q: .25, r: 5 * S, a: .46, dy: 2.5 * S, gain: 1 }, { q: .125, r: 24 * S, a: .5, dy: 5 * S, gain: 1 }].map(l => ({ ...l, w: Math.max(1, Math.ceil(rw * l.q)), h: Math.max(1, Math.ceil(rh * l.q)) })).map(l => ({ ...l, c: createCanvas(l.w, l.h), t: createCanvas(l.w, l.h) }));

  function paint(time) { // time 0..duration; returns canvas of the active region
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.globalAlpha = 1; cx.filter = 'none'; cx.clearRect(0, 0, rw, rh);
    if (time <= 0 || time >= duration || empty) return out;
    const T = time * k, o = clamp((T - (D - style.outDur)) / style.outDur), exit = style.exit || 'fade';
    let t = T; if (exit === 'reverse' && o > 0) t = Math.min(T, style.inDur) * (1 - ease.inOutSine(o));
    fx.setTransform(1, 0, 0, 1, 0, 0); fx.globalAlpha = 1; fx.globalCompositeOperation = 'source-over'; fx.filter = 'none'; fx.clearRect(0, 0, rw, rh);
    fx.imageSmoothingEnabled = true; fx.imageSmoothingQuality = 'medium';
    fx.save(); fx.translate(ox - x0, oy - y0);
    const push = 1 + (style.push ?? .018) * T / D * (built.full ? 0 : 1);
    if (push !== 1) { const mx = b.x + b.w / 2, my = b.y + b.h / 2; fx.translate(mx, my); fx.scale(push, push); fx.translate(-mx, -my); }
    if (exit === 'rise' && o > 0) fx.translate(0, -26 * S * ease.inCubic(o));
    if (exit === 'fall' && o > 0) fx.translate(0, 26 * S * ease.inCubic(o));
    built.draw(fx, { t, T, D, o }); fx.restore();
    const vis = clamp(T / .05) * clamp((D - T) / .05) * (exit === 'custom' || exit === 'reverse' ? 1 : 1 - ease.inOutSine(o));
    if (shade > 0) for (const l of layers) {
      const c = l.c.getContext('2d'), s = l.t.getContext('2d');
      c.globalCompositeOperation = 'copy'; c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'medium'; c.drawImage(F0, 0, 0, l.w, l.h);
      s.globalCompositeOperation = 'copy'; s.filter = `blur(${l.r * l.q}px)`; s.drawImage(l.c, 0, 0); s.filter = 'none'; if (l.gain) { s.globalCompositeOperation = 'source-over'; for (let g = 0; g < l.gain; g++) s.drawImage(l.t, 0, 0); }
      s.globalCompositeOperation = 'source-in'; s.fillStyle = '#120c08'; s.fillRect(0, 0, l.w, l.h);
      cx.globalAlpha = Math.min(1, l.a * shade) * vis; cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'low'; cx.drawImage(l.t, 0, l.dy, rw, rh);
    }
    cx.globalAlpha = vis;
    if (exit === 'blur' && o > 0) cx.filter = `blur(${(ease.inQuad(o) * 14 * S).toFixed(2)}px)`;
    cx.drawImage(F0, 0, 0); cx.filter = 'none'; cx.globalAlpha = 1;
    return out;
  }
  const timeOf = i => i / (n - 1) * duration; // first and last frame land exactly on the transparent ends
  return {
    width: W, height: H, fps, frames: n, duration: n / fps, timeOf, region: { x: x0, y: y0, w: rw, h: rh }, paint,
    /** full-frame straight-alpha RGBA of frame i written into buf */
    frameInto(i, buf) {
      const c = paint(timeOf(i)); buf.fill(0);
      const src = c.getContext('2d').getImageData(0, 0, rw, rh).data; bleed(src, rw, rh);
      for (let y = 0; y < rh; y++) buf.set(src.subarray(y * rw * 4, (y + 1) * rw * 4), ((y + y0) * W + x0) * 4);
      return buf;
    },
    full(time) { const c = createCanvas(W, H); c.getContext('2d').drawImage(paint(time), x0, y0); return c; },
  };
}

/** Renders a title to ProRes 4444 with straight alpha. */
export async function renderTitle(args = {}) {
  if (!args.outPath) throw new Error('Çıktı dosyası (outPath) belirtilmedi.');
  const t = createTitle(args), { width, height, fps, frames } = t;
  const enc = openEncoder({ ffmpegPath: args.ffmpegPath, outPath: args.outPath, width, height, fps, alpha: true });
  const bufs = [new Uint8ClampedArray(width * height * 4), new Uint8ClampedArray(width * height * 4)];
  let pending = Promise.resolve();
  try {
    for (let i = 0; i < frames; i++) {
      const b = bufs[i & 1]; t.frameInto(i, b); // paint the next frame while the previous one drains
      await pending; pending = enc.write(b); pending.catch(() => {});
      if (args.onProgress && (i % 5 === 4 || i === frames - 1)) args.onProgress(Math.round((i + 1) / frames * 100));
      await new Promise(r => setImmediate(r));
    }
    await pending; await enc.finish();
  } catch (err) { await enc.abort(); throw err; }
  return { path: args.outPath, duration: t.duration, width, height, hasAlpha: true };
}

/** One frame as a PNG buffer. time in seconds (default: middle). background: optional CSS colour. */
export function previewTitle(args = {}, { time, background } = {}) {
  const t = createTitle(args), dur = t.duration;
  const c = t.full(clamp(time ?? dur * .55, 0, dur));
  if (background) { const b = createCanvas(c.width, c.height), x = b.getContext('2d'); x.fillStyle = css(background); x.fillRect(0, 0, c.width, c.height); x.drawImage(c, 0, 0); return b.toBuffer('image/png'); }
  return c.toBuffer('image/png');
}
