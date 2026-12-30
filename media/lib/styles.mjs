// Title styles. build(env) lays out once and returns {bounds, draw(ctx,{t,T,D,o})}; draw is a pure function of time.
// t = animation clock (runs backwards on 'reverse' exits), T = wall clock, D = total, o = exit progress 0..1.
import { clamp, css, ease, lerp, lum, mix, seg } from './util.mjs';
import { along, bez, blossom, branch, flourish, foil, glint, heartThread, lineH, lineV, strokePart } from './ornament.mjs';
import { inkFlow } from './type.mjs';

const { outCubic, outQuint, outExpo, inOutCubic, inOutQuint, inOutSine, outBack, spring, inCubic } = ease;
const TAU = Math.PI * 2;

/** "Ayşegül & Çağrı" -> [a, b]; single text -> [text] */
export function splitNames(s) {
  const p = s.split(/\s*(?:&|\+|♥|❤️?|\n|\|)\s*|\s+(?:ve|ile)\s+/i).map(x => x.trim()).filter(Boolean);
  return p.length === 2 ? p : p.length > 2 ? [p[0], p.slice(1).join(' ')] : [s.trim()];
}
const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export function parseDate(s) {
  let m = s.match(/^\s*(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{2,4})\s*$/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return { d: m[1].padStart(2, '0'), m: AYLAR[m[2] - 1], y: m[3], mi: +m[2] };
  m = s.match(/^\s*(\d{1,2})\s+(\p{L}+)\s+(\d{4})/u);
  if (m) { const i = AYLAR.findIndex(a => a.toLocaleLowerCase('tr') === m[2].toLocaleLowerCase('tr')); return { d: m[1].padStart(2, '0'), m: m[2], y: m[3], mi: i + 1 }; }
  return null;
}
/** Vertical stack of [blockOrHeight, gapAfter]; skips empty blocks. Returns tops and centred total. */
export function stack(items) {
  let y = 0, gap = 0; const tops = [];
  for (const [b, g] of items) {
    const h = typeof b === 'number' ? b : b.empty ? 0 : b.h;
    if (!h) { tops.push(y); continue; }
    y += gap; tops.push(y); y += h; gap = g || 0;
  }
  return { tops, h: Math.max(1, y) };
}
export const wide = (...bs) => Math.max(1, ...bs.map(b => typeof b === 'number' ? b : b.empty ? 0 : b.w));
export const centred = (w, h) => ({ x: -w / 2, y: 0, w, h });
export const clip = (ctx, x, y, w, h, fn) => { if (w <= 0 || h <= 0) return; ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); fn(); ctx.restore(); };
/** Characters fade in from blur, ordered by a function of the glyph. */
export function mist(ctx, b, x, y, fill, t, { dur = .9, order, spread = .9, blur = 9, dy = 0 }) {
  const n = Math.max(1, b.glyphs.length - 1);
  for (const g of b.glyphs) {
    const p = seg(t, (order ? order(g) : g.n / n) * spread, dur, outCubic);
    b.drawGlyph(ctx, g, x, y, fill, { a: p, blur: (1 - p) * blur * b.size / 100, dy: (1 - p) * dy });
  }
}
/** Lines rise out of an invisible slot. */
export function maskUp(ctx, b, x, y, fill, t, { dur = .9, gap = .12, from = 1, e = outQuint } = {}) {
  b.lines.forEach((l, i) => {
    const p = seg(t, i * gap, dur, e); if (p <= 0) return;
    const top = y + l.y - Math.max(l.a, b.capH) - b.size * .06, h = Math.max(l.a, b.capH) + l.d + b.size * .12;
    clip(ctx, x + b.left - b.size * .4, top, b.w + b.size * .8, h, () => b.drawLine(ctx, i, x, y + from * (1 - p) * h, fill));
  });
}
/** Small caps line: fades while its letter spacing settles. */
export function subIn(ctx, b, x, y, fill, t, { dur = 1, spread = .06 } = {}) {
  if (b.empty) return; const p = seg(t, 0, dur, outCubic); if (p <= 0) return;
  if (p >= 1) return b.draw(ctx, x, y, fill);
  for (const g of b.glyphs) { const cx = g.x + g.w / 2 - (b.align === 'left' ? b.left : 0); b.drawGlyph(ctx, g, x, y, fill, { a: p, dx: cx * spread * (1 - p) }); }
}
/** Paints `paint` only where the block's ink is. */
function inInk(e, ctx, b, x, y, paint) {
  if (b.empty) return; const m = b.size * .5, w = b.w + 2 * m, h = b.h + 2 * m, tx = e.tmp('ink', w, h);
  b.draw(tx, m - b.left, m, '#fff'); tx.globalCompositeOperation = 'source-in'; paint(tx, w, h, m); ctx.drawImage(tx.canvas, x + b.left - m, y - m);
}
/** Moving specular band across a block. p 0..1 */
export function sheen(e, ctx, b, x, y, p, a = 1, width = .16) {
  if (p <= 0 || p >= 1) return;
  inInk(e, ctx, b, x, y, (tx, w, h) => {
    const c = lerp(-width * 1.6, 1 + width * 1.6, p) * w, r = Math.max(width * w, h * .3), g = tx.createLinearGradient(c - r, 0, c + r, h * .35);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)'); tx.fillStyle = g; tx.fillRect(0, 0, w, h);
  });
}
/** Left-to-right soft reveal of an arbitrary painter. */
function softWipe(e, ctx, box, p, paint, soft = .18, key = 'wipe') {
  if (p <= 0) return; if (p >= 1) return paint(ctx);
  const m = 40 * e.S, w = box.w + 2 * m, h = box.h + 2 * m, tx = e.tmp(key, w, h);
  tx.save(); tx.translate(m - box.x, m - box.y); paint(tx); tx.restore();
  const c = p * (1 + soft), g = tx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(clamp(c - soft), 'rgba(0,0,0,1)'); g.addColorStop(clamp(c), 'rgba(0,0,0,0)');
  tx.globalCompositeOperation = 'destination-in'; tx.fillStyle = g; tx.fillRect(0, 0, w, h); ctx.drawImage(tx.canvas, box.x - m, box.y - m);
}
const hash = n => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

export const STYLES = [
  // ───────────────────────── çift isimleri
  {
    id: 'ipek-imza', name: 'İpek İmza', category: 'çift isimleri', description: 'El yazısı isimler mürekkep akar gibi yazılır, altına zarif bir kıvrım çizilir.',
    defaultFont: 'great-vibes', subFont: 'cormorant', inDur: 3.4, outDur: .9, exit: 'blur', defaults: { duration: 6 },
    build(e) {
      const a = e.fit(e.text, { max: 188, maxLines: e.portrait ? 3 : 2, lead: 1.12, maxH: e.safe.h * .62 }), s = e.cap(e.sub, { max: 34, track: .2 }), L = clamp(a.w * .36, e.u(150), e.u(330));
      const { tops: [y0, y1, y2], h } = stack([[a, e.u(46)], [L * .13, e.u(38)], [s]]), ink = inkFlow(a, css(e.color)), fl = flourish(L);
      return { bounds: centred(wide(a, s, L * 2), h), draw(c, { t }) {
        ink(c, 0, y0, seg(t, 0, 2.5, p => lerp(p, inOutSine(p), .6))); fl(c, 0, y1 + L * .125, seg(t, 1.9, 1.3, inOutCubic), css(e.accent), e.u(3.6)); subIn(c, s, 0, y2, css(e.color), t - 2.3);
      } };
    },
  },
  {
    id: 'harf-bugusu', name: 'Harf Buğusu', category: 'çift isimleri', description: 'Harfler tek tek buğudan netleşir; sade ve romantik serif.',
    defaultFont: 'playfair', subFont: 'montserrat', inDur: 2.4, outDur: .9, exit: 'custom', defaults: { duration: 5 },
    build(e) {
      const a = e.fit(e.text, { max: 132, maxLines: e.portrait ? 4 : 2, track: .01, lead: 1.2, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 25, track: .34 });
      const { tops: [y0, y1], h } = stack([[a, e.u(48)], [s]]);
      return { bounds: centred(wide(a, s), h), draw(c, { t, o }) {
        const n = Math.max(1, a.glyphs.length);
        for (const g of a.glyphs) {
          const r = hash(g.n + 3), p = seg(t, r * 1.05, 1.1, outCubic), q = clamp((o - (1 - r) * .4) / .6);
          a.drawGlyph(c, g, 0, y0, css(e.color), { a: p * (1 - q), blur: ((1 - p) * 13 + q * 11) * a.size / 100, dy: (1 - p) * e.u(6) - q * e.u(8) });
        }
        c.globalAlpha = 1 - inOutSine(clamp(o * 1.4)); subIn(c, s, 0, y1, css(e.soft), t - 1.3); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'altin-varak', name: 'Altın Varak', category: 'çift isimleri', description: 'Altın folyo büyük harfler, ucunda parıltıyla açılır; bekleyişte ışık üzerinden kayar.',
    defaultFont: 'cinzel', subFont: 'cormorant', inDur: 2.4, outDur: .8, exit: 'fade', shadow: 1.35, defaults: { duration: 6, accent: '#E3B866', color: '#FFF6E2' },
    build(e) {
      const gold = foil(e.accent), a = e.fit(e.text, { max: 124, maxLines: e.portrait ? 4 : 2, track: .05, lead: 1.28, upper: true, maxH: e.safe.h * .66 }), s = e.cap(e.sub, { max: 36, track: .22 });
      const { tops: [y0, y1, y2], h } = stack([[a, e.u(44)], [e.u(3), e.u(34)], [s]]), W = wide(a, s), lw = Math.min(W * .5, e.u(320));
      return { bounds: centred(W, h), draw(c, { t, T, D }) {
        const p = seg(t, 0, 1.9, inOutCubic), box = { x: a.left, y: y0, w: a.w, h: a.h };
        softWipe(e, c, box, p, x => a.draw(x, 0, y0, gold), .22);
        if (p > 0 && p < 1) glint(c, a.left + a.w * clamp(p * 1.12), y0 + a.h * (.3 + .25 * Math.sin(p * 9)), e.u(92), Math.sin(p * Math.PI), e.accent);
        for (let k = 0; k < 6; k++) { const st = 2.6 + k * 2.7; if (st + 1.3 < D - .4) { const q = seg(T, st, 1.3, inOutSine); sheen(e, c, a, 0, y0, q, .85); const gx = [.16, .83, .48][k % 3]; glint(c, a.left + a.w * gx, y0 + a.asc * .12, e.u(56), Math.sin(clamp((q - gx * .7) / .4) * Math.PI) * .9, e.accent); } }
        const lp = seg(t, 1.1, 1.1, outQuint); lineH(c, -lw * lp, lw * lp, y1, css(e.accent), e.u(3)); subIn(c, s, 0, y2, css(e.color), t - 1.5);
      } };
    },
  },
  {
    id: 'ince-cizgi', name: 'İnce Çizgi', category: 'çift isimleri', description: 'İnce bir çizgi çizilir, isimler çizginin iki yanından süzülür. Dikey videoda alt alta dizilir.',
    defaultFont: 'cormorant', subFont: 'jost', inDur: 2.3, outDur: 1, exit: 'reverse', defaults: { duration: 5 },
    build(e) {
      const nm = splitNames(e.text), s = e.cap(e.sub, { max: 25, track: .32 }), col = css(e.color), acc = css(e.accent);
      if (nm.length === 2 && !e.portrait) {
        const mw = e.safe.w * .44, o = { max: 128, maxW: mw, maxLines: 2, lead: 1.02, maxH: e.u(330) };
        let a = e.fit(nm[0], { ...o, align: 'right' }), b = e.fit(nm[1], { ...o, align: 'left' }); const z = Math.min(a.size, b.size) / e.S / e.size;
        a = e.fit(nm[0], { ...o, max: z, align: 'right' }); b = e.fit(nm[1], { ...o, max: z, align: 'left' });
        const g = e.u(56), H = Math.max(a.h, b.h, e.u(130)) + e.u(70), sy = H + e.u(38), W = 2 * (Math.max(a.w, b.w) + g), ya = (H - a.capH) / 2 + a.capH - a.asc - (a.lines.length - 1) * a.leadPx / 2, yb = (H - b.capH) / 2 + b.capH - b.asc - (b.lines.length - 1) * b.leadPx / 2;
        return { bounds: centred(Math.max(W, wide(s)), sy + (s.empty ? -e.u(38) : s.h)), draw(c, { t }) {
          const p = seg(t, 0, 1, inOutCubic); lineV(c, 0, H / 2 - H / 2 * p, H / 2 + H / 2 * p, acc, e.u(3.4));
          const q = seg(t, .55, 1.2, outQuint), al = seg(t, .55, .5);
          clip(c, -W, -H, W - e.u(8), H * 3, () => a.draw(c, -g + (1 - q) * (a.w + g), ya, col, { a: al }));
          clip(c, e.u(8), -H, W, H * 3, () => b.draw(c, g - (1 - q) * (b.w + g), yb, col, { a: al }));
          subIn(c, s, 0, sy, col, t - 1.3);
        } };
      }
      const a = e.fit(nm[0], { max: nm[1] ? 148 : 128, maxLines: 2, lead: 1.02, maxH: e.safe.h * .34 }), b = nm[1] ? e.fit(nm[1], { max: a.size / e.S / e.size, maxLines: 2, lead: 1.02, maxH: e.safe.h * .34 }) : e.cap('');
      const g = e.u(40), L = clamp(wide(a, b) * .62, e.u(190), e.u(420)), yl = a.h + g, yb = yl + g, ys = (b.empty ? yl + g : yb + b.h + e.u(58));
      return { bounds: centred(wide(a, b, s, 2 * L), s.empty ? (b.empty ? yl + 2 : yb + b.h) : ys + s.h), draw(c, { t }) {
        const p = seg(t, 0, 1, inOutCubic); lineH(c, -L * p, L * p, yl, acc, e.u(3.4));
        const q = seg(t, .5, 1.2, outQuint);
        clip(c, -e.W, yl - a.h * 3, e.W * 2, a.h * 3 - e.u(6), () => a.draw(c, 0, (1 - q) * (a.h + g), col));
        if (!b.empty) clip(c, -e.W, yl + e.u(6), e.W * 2, b.h * 3, () => b.draw(c, 0, yb - (1 - q) * (b.h + g), col));
        subIn(c, s, 0, ys, col, t - 1.3);
      } };
    },
  },
  {
    id: 'halka-monogram', name: 'Halka Monogram', category: 'çift isimleri', description: 'İki ince halka çizilir, baş harfler ortada buluşur, isimler altında açılır.',
    defaultFont: 'cormorant-upright', subFont: 'jost', inDur: 2.8, outDur: 1, exit: 'fade', defaults: { duration: 6 },
    build(e) {
      const nm = splitNames(e.text), R = e.u(172) * Math.min(1.3, e.size), ini = nm.map(x => Array.from(x)[0] || '');
      const m = ini.map(x => e.fit(x, { max: 132 / e.size, maxW: R * .72, upper: true })), amp = e.fit('&', { max: 56 / e.size });
      const a = e.fit(e.text, { max: 68, track: .12, upper: true, maxLines: e.portrait ? 3 : 2, lead: 1.35, maxH: e.safe.h * .3 }), s = e.cap(e.sub, { max: 24, track: .32 });
      const { tops: [y0, y1, y2], h } = stack([[2 * R, e.u(50)], [a, e.u(34)], [s]]), cy = y0 + R, two = m.length === 2, col = css(e.color);
      return { bounds: centred(wide(a, s, 2 * R), h), draw(c, { t, T }) {
        const p = seg(t, 0, 1.7, inOutCubic), turn = T * .05;
        c.lineCap = 'round';
        const ring = (r, w, st, from, len) => { if (len <= 0) return; c.beginPath(); c.lineWidth = w; c.strokeStyle = st; c.arc(0, cy, r, from, from + Math.min(len, 6.2825)); c.stroke(); };
        ring(R - e.u(2), e.u(3.8), css(e.accent), -Math.PI / 2 + turn, TAU * p); ring(R - e.u(15), e.u(2), css(e.accent, .95), Math.PI / 2 - turn, TAU * p);
        if (p > 0 && p < 1) glint(c, Math.cos(-Math.PI / 2 + TAU * p + turn) * R, cy + Math.sin(-Math.PI / 2 + TAU * p + turn) * R, e.u(40), Math.sin(p * Math.PI) * .9, e.accent);
        m.forEach((b, i) => { const q = seg(t, .7 + i * .14, 1.1, outCubic), dir = two ? (i ? 1 : -1) : 0, x = dir * R * .47; for (const g of b.glyphs) b.drawGlyph(c, g, x + dir * (1 - q) * e.u(46), cy - b.capH / 2 - (b.asc - b.capH), col, { a: q, blur: (1 - q) * e.u(9) }); });
        if (two) { const q = seg(t, 1.2, .8); amp.draw(c, 0, cy - amp.h / 2 + e.u(4), css(e.accent), { a: q }); }
        mist(c, a, 0, y1, col, t - 1.35, { spread: .5, dur: .8, blur: 8, order: g => Math.abs(g.x + g.w / 2) / (a.w / 2 + 1) }); subIn(c, s, 0, y2, css(e.soft), t - 1.8);
      } };
    },
  },
  {
    id: 'cicek-dali', name: 'Çiçek Dalı', category: 'çift isimleri', description: 'İsimlerin üstünde ve altında çizgi yapraklı dallar büyür, çiçekler açar.',
    defaultFont: 'parisienne', subFont: 'cormorant', inDur: 3, outDur: 1, exit: 'fade', defaults: { duration: 6, accent: '#F2B8B0' },
    build(e) {
      const a = e.fit(e.text, { max: 150, maxLines: e.portrait ? 3 : 2, lead: 1.2, maxW: e.safe.w * (e.portrait ? .98 : .8), maxH: e.safe.h * .48 }), s = e.cap(e.sub, { max: 34, track: .2 });
      const L = clamp(a.w * .5, e.u(230), e.u(390)), dip = e.u(46), { tops: [yt, y0, y1, yb], h } = stack([[dip + e.u(34), e.u(30)], [a, e.u(34)], [s, e.u(26)], [dip + e.u(34)]]);
      const mk = (k, up) => { const y = up ? yt + e.u(28) : yb + dip + e.u(4), d = up ? 1 : -1; return branch(bez([k * e.u(30), y], [k * L * .35, y - d * dip * .5], [k * L * .7, y + d * dip * .1], [k * L, y + d * dip]), { col: e.color, accent: e.accent, len: e.u(58), lw: e.u(2.3), seed: up ? 3 + k : 8 + k }); };
      const B = [mk(-1, 1), mk(1, 1), mk(-1, 0), mk(1, 0)], cb = [yt + e.u(28), yb + dip + e.u(4)];
      return { bounds: centred(wide(a, s, 2 * L + e.u(40)), h), draw(c, { t, T }) {
        const p = seg(t, .1, 2.1, inOutSine); B.forEach(b => b(c, p));
        cb.forEach((y, i) => { const f = seg(t, i * .15, 1.1, outBack); blossom(c, 0, y, e.u(33), f, mix(e.color, e.accent, .45), e.accent, e.u(1.7), Math.sin(T * .7 + i) * .05); for (const k of [-1, 1]) blossom(c, k * e.u(50), y + e.u(i ? -7 : 7), e.u(18), seg(t, .45 + i * .1, .9, outBack), mix(e.color, e.accent, .2), e.accent, e.u(1.4), k); });
        mist(c, a, 0, y0, css(e.color), t - .7, { spread: 1, dur: 1, blur: 10, dy: e.u(8) }); subIn(c, s, 0, y1, css(e.color), t - 1.9);
      } };
    },
  },
  {
    id: 'golge-ampersand', name: 'Büyük Ve İşareti', category: 'çift isimleri', description: 'Arkada dev, yarı saydam “&”; isimler üzerinde çapraz yerleşir ve zıt yönde süzülür.',
    defaultFont: 'playfair-italic', subFont: 'montserrat', inDur: 2.2, outDur: .9, exit: 'custom', push: 0, defaults: { duration: 5 },
    build(e) {
      const nm = splitNames(e.text), two = nm.length === 2, mw = e.safe.w * (e.portrait ? .82 : .62);
      const a = e.fit(nm[0], { max: 158, maxW: mw, maxLines: 2, lead: 1, maxH: e.safe.h * .26 }), b = e.fit(two ? nm[1] : '', { max: 158, maxW: mw, maxLines: 2, lead: 1, maxH: e.safe.h * .26 });
      const amp = e.fit(two ? '&' : Array.from(nm[0])[0], { max: 560 / e.size * Math.min(1.1, e.size), maxH: e.safe.h * .72 }), s = e.cap(e.sub, { max: 25, track: .32 });
      const st = Math.min(e.u(150), (e.safe.w - Math.max(a.w, b.w)) / 2), gap = e.u(26), nh = a.h + (two ? gap + b.h : 0), H = Math.max(amp.h, nh), y0 = (H - nh) / 2, y1 = y0 + a.h + gap, ys = Math.max(H - amp.h * .02, y0 + nh) + e.u(34), W = Math.max(a.w, b.w) + 2 * (two ? st : 0);
      return { pad: 220, bounds: centred(wide(W, amp, s), s.empty ? H : ys + s.h), draw(c, { t, T, D, o }) {
        const z = 1.06 - .06 * seg(t, 0, 2, outCubic), dr = (T / D - .5) * e.u(26), v = 1 - inOutSine(o); c.globalAlpha = v;
        c.save(); c.translate(0, H / 2); c.scale(z, z); amp.draw(c, 0, -amp.h / 2, css(e.accent), { a: .58 * seg(t, 0, 1.4, inOutSine) }); c.restore();
        const q = seg(t, .4, 1.3, outQuint), r = seg(t, .65, 1.3, outQuint), k = two ? st : 0, ex = inCubic(o) * e.u(60);
        a.draw(c, -k + dr - (1 - q) * e.u(130) - ex, y0, css(e.color), { a: seg(t, .4, .8) }); if (two) b.draw(c, k - dr + (1 - r) * e.u(130) + ex, y1, css(e.color), { a: seg(t, .65, .8) });
        subIn(c, s, 0, ys, css(e.color), t - 1.2); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'kemer', name: 'Kemer Çerçeve', category: 'çift isimleri', description: 'Çift çizgili zarif kemer aşağıdan yukarı çizilir, isimler içinde belirir.',
    defaultFont: 'marcellus', subFont: 'jost', inDur: 2.8, outDur: 1, exit: 'fade', push: .012, defaults: { duration: 6 },
    build(e) {
      const nm = splitNames(e.text), w = e.u(e.portrait ? 720 : 610), H = e.u(e.portrait ? 1080 : 800), R = w / 2, iw = w - e.u(130);
      const a = e.fit(nm[0], { max: 92, maxW: iw, maxLines: 3, lead: 1.1, track: .03, maxH: H * .24 }), v = e.fit(nm[1] ? 've' : '', { max: 40, font: e.F2, track: .1 }), b = e.fit(nm[1] || '', { max: 92, maxW: iw, maxLines: 3, lead: 1.1, track: .03, maxH: H * .24 }), s = e.cap(e.sub, { max: 23, maxW: iw, maxLines: 3 });
      const st = stack([[a, e.u(34)], [v, e.u(34)], [b, e.u(52)], [e.u(2), e.u(40)], [s]]), oy = R * .55 + (H - R * .55 - st.h) / 2 - e.u(10), [ya, yv, yb, yl, ys] = st.tops.map(y => y + oy);
      const arch = d => { const r = R - d, half = k => [[k * e.u(26), H - d], [k * r, H - d], [k * r, R], ...Array.from({ length: 36 }, (_, i) => { const q = (i + 1) / 36 * Math.PI / 2; return [k * r * Math.cos(q), R - r * Math.sin(q)]; })]; return [half(-1), half(1)]; };
      const A = arch(0), B = arch(e.u(16)), br = [-1, 1].map(k => branch(bez([k * e.u(22), H], [k * e.u(80), H + e.u(6)], [k * e.u(130), H - e.u(6)], [k * e.u(180), H - e.u(26)]), { col: e.color, accent: e.accent, len: e.u(38), lw: e.u(1.7), seed: 5 }));
      return { bounds: { x: -R - 2, y: -2, w: w + 4, h: H + e.u(28) }, draw(c, { t, T }) {
        const p = seg(t, 0, 2, inOutCubic); for (const q of A) strokePart(c, q, p, css(e.accent), e.u(4)); for (const q of B) strokePart(c, q, seg(t, .2, 2, inOutCubic), css(e.accent), e.u(2));
        br.forEach(f => f(c, seg(t, .3, 1.5, inOutSine))); blossom(c, 0, H, e.u(22), seg(t, .1, 1, outBack), mix(e.color, e.accent, .4), e.accent, e.u(1.6), Math.sin(T) * .04);
        maskUp(c, a, 0, ya, css(e.color), t - 1.0); if (!v.empty) v.draw(c, 0, yv, css(e.accent), { a: seg(t, 1.35, .8) }); if (!b.empty) maskUp(c, b, 0, yb, css(e.color), t - 1.25);
        if (!s.empty) { const l = e.u(46) * seg(t, 1.5, .9, outQuint); lineH(c, -l, l, yl, css(e.accent), e.u(3)); subIn(c, s, 0, ys, css(e.color), t - 1.7); }
      } };
    },
  },
  // ───────────────────────── tarih / mekân
  {
    id: 'tarihi-kaydet', name: 'Tarihi Kaydet', category: 'tarih/mekân', description: 'Gün, ay ve yıl davetiye düzeninde ince çizgilerle ayrılır. Metne “12 Eylül 2026” yazın.',
    defaultFont: 'bellefair', subFont: 'montserrat', inDur: 2.2, outDur: .9, exit: 'reverse', defaults: { duration: 5 },
    build(e) {
      const d = parseDate(e.text), s = e.cap(e.sub, { max: 27, track: .3 }), col = css(e.color), acc = css(e.accent);
      const parts = d ? [d.m, d.d, d.y] : (w => w.length >= 3 ? [w.slice(0, Math.ceil(w.length / 3)).join(' '), w.slice(Math.ceil(w.length / 3), Math.ceil(w.length * 2 / 3)).join(' '), w.slice(Math.ceil(w.length * 2 / 3)).join(' ')] : [e.text])(e.text.split(/\s+/));
      if (d && !e.portrait) {
        const day = e.fit(d.d, { max: 250 }), mo = e.fit(d.m, { max: 58, upper: true, track: .16 }), yr = e.fit(d.y, { max: 58, track: .16 }), side = Math.max(mo.w, yr.w, e.u(210)), g = e.u(48), dw = day.w / 2 + g, H = day.h + e.u(10), sy = H + e.u(52), lw = side + g, m = H / 2;
        return { bounds: centred(Math.max(2 * (dw + lw), wide(s)), s.empty ? H : sy + s.h), draw(c, { t }) {
          maskUp(c, day, 0, e.u(5), col, t - .1, { dur: 1.2 }); const q = seg(t, .5, 1, inOutCubic);
          for (const k of [-1, 1]) { const x0 = k * dw, x1 = k * (dw + lw * q); lineH(c, x0, x1, m - e.u(52), acc, e.u(3)); lineH(c, x0, x1, m + e.u(52), acc, e.u(3)); }
          const mm = [mo, yr]; mm.forEach((b, i) => { const k = i ? 1 : -1, r = seg(t, .85, 1, outQuint); clip(c, k > 0 ? dw : -dw - lw, 0, lw, H, () => b.draw(c, k * (dw + lw / 2 - (1 - r) * lw), m - b.capH / 2 - (b.asc - b.capH), col, { a: seg(t, .85, .5) })); });
          subIn(c, s, 0, sy, col, t - 1.2);
        } };
      }
      const vals = d ? [d.d, d.mi ? String(d.mi).padStart(2, '0') : d.m, d.y.slice(-2)] : parts, bs = vals.map(v => e.fit(v, { max: d ? 270 : 110, maxLines: 2, upper: !d, maxH: e.safe.h * .24 })), rows = [], L = e.u(d ? 120 : 200);
      bs.forEach((b, i) => { rows.push([b, e.u(38)]); if (i < bs.length - 1) rows.push([e.u(2), e.u(38)]); }); rows.push([s]); rows.at(-2)[1] = e.u(70);
      const { tops, h } = stack(rows);
      return { bounds: centred(wide(...bs, s, L * 2), h), draw(c, { t }) {
        bs.forEach((b, i) => { maskUp(c, b, 0, tops[i * 2], col, t - .1 - i * .18, { dur: 1.1 }); if (i < bs.length - 1) { const q = seg(t, .25 + i * .18, .9, inOutCubic); lineH(c, -L * q, L * q, tops[i * 2 + 1], acc, e.u(3)); } });
        subIn(c, s, 0, tops.at(-1), col, t - 1.2);
      } };
    },
  },
  {
    id: 'mekan-pini', name: 'Mekân İğnesi', category: 'tarih/mekân', description: 'Konum iğnesi yumuşakça düşer, halka yayılır, mekân adı yanından açılır.',
    defaultFont: 'jost', subFont: 'jost', inDur: 1.9, outDur: .8, exit: 'reverse', defaults: { duration: 4.5, position: 'lower-left' },
    build(e) {
      const r = e.u(27), g = e.u(34), x0 = 2 * r + g, a = e.fit(e.text, { max: 66, maxLines: 2, align: 'left', maxW: e.safe.w - x0 - 4, track: .01, lead: 1.15 }), s = e.cap(e.sub, { max: 25, align: 'left', track: .2, maxW: e.safe.w - x0 - 4 });
      const { tops: [y0, y1], h: th } = stack([[a, e.u(22)], [s]]), ph = r * 2.9, h = Math.max(th, ph), dy = (h - th) / 2, py = (h - ph) / 2 + r;
      return { bounds: { x: 0, y: 0, w: x0 + wide(a, s), h }, draw(c, { t, T }) {
        const p = seg(t, 0, .9, spring), al = seg(t, 0, .25), rp = clamp((T - .45) / 1.5), base = py + r * 1.75;
        if (rp > 0 && rp < 1) { c.save(); c.translate(r, base); c.scale(1, .36); c.beginPath(); c.arc(0, 0, r * (.2 + 1.9 * outCubic(rp)), 0, TAU); c.strokeStyle = css(e.accent, (1 - rp) * .9); c.lineWidth = e.u(3.5); c.stroke(); c.restore(); }
        c.save(); c.globalAlpha = al; c.translate(r, py - (1 - p) * e.u(70));
        c.beginPath(); c.arc(0, 0, r * .92, Math.PI * .84, Math.PI * .16); c.bezierCurveTo(r * .5, r * .95, r * .12, r * 1.3, 0, r * 1.75); c.bezierCurveTo(-r * .12, r * 1.3, -r * .5, r * .95, -r * .79, r * .44); c.closePath(); c.moveTo(r * .36, 0); c.arc(0, 0, r * .36, 0, TAU, true); c.fillStyle = css(e.accent); c.fill('evenodd'); c.restore();
        clip(c, x0 - e.u(14), -h, e.safe.w, 3 * h, () => { const q = seg(t, .45, 1, outQuint); a.draw(c, x0 - (1 - q) * a.w * .5, dy + y0, css(e.color), { a: seg(t, .45, .6) }); const v = seg(t, .7, 1, outQuint); if (!s.empty) s.draw(c, x0 - (1 - v) * s.w * .3, dy + y1, css(e.soft), { a: seg(t, .7, .6) }); });
      } };
    },
  },
  {
    id: 'cizgi-arasi', name: 'Çizgi Arası', category: 'tarih/mekân', description: 'Metin iki yanındaki uzayan çizgiler arasında dar aralıktan açılır. Tarih için ideal.',
    defaultFont: 'forum', subFont: 'montserrat', inDur: 1.9, outDur: .9, exit: 'reverse', defaults: { duration: 4.5 },
    build(e) {
      const L = e.portrait ? e.u(70) : e.u(190), g = e.u(38), a = e.fit(e.text, { max: 78, maxLines: 3, track: .14, upper: true, lead: 1.4, maxW: e.safe.w - 2 * (L + g) }), s = e.cap(e.sub, { max: 24, track: .36 });
      const { tops: [y0, y1], h } = stack([[a, e.u(36)], [s]]), my = y0 + a.asc - a.capH / 2 + (a.lines.length - 1) * a.leadPx / 2;
      return { bounds: centred(Math.max(a.w + 2 * (g + L), wide(s)), h), draw(c, { t }) {
        const p = seg(t, 0, 1.6, outQuint), k = .45 * (1 - p), hw = a.w / 2 * (1 - k) + g;
        for (const gl of a.glyphs) { const cx = gl.x + gl.w / 2; a.drawGlyph(c, gl, 0, y0, css(e.color), { a: seg(t, .1 + Math.abs(cx) / (a.w + 1) * .7, .7), dx: -cx * k }); }
        const q = seg(t, 0, 1.4, inOutCubic); for (const d of [-1, 1]) { lineH(c, d * hw, d * (hw + L * q), my, css(e.accent), e.u(3.4)); const s2 = outBack(q); c.save(); c.translate(d * hw, my); c.rotate(Math.PI / 4); c.fillStyle = css(e.accent); const z = e.u(5) * s2; c.fillRect(-z, -z, 2 * z, 2 * z); c.restore(); }
        subIn(c, s, 0, y1, css(e.color), t - .9);
      } };
    },
  },
  {
    id: 'rakam-cevirme', name: 'Rakam Çevirme', category: 'tarih/mekân', description: 'Rakamlar sayaç gibi döner ve tarihte durur; harfler aynı yuvadan yükselir.',
    defaultFont: 'libre-caslon', subFont: 'montserrat', inDur: 2.4, outDur: .8, exit: 'rise', defaults: { duration: 5 },
    build(e) {
      const a = e.fit(e.text, { max: 150, maxLines: e.portrait ? 3 : 2, track: .03, lead: 1.2, maxH: e.safe.h * .6 }), s = e.cap(e.sub, { max: 27, track: .3 }), { tops: [y0, y1], h } = stack([[a, e.u(48)], [s]]);
      const dig = Array.from({ length: 10 }, (_, i) => e.fit(String(i), { max: 10 })); const D10 = dig.map(b => { b.set(a.size, b.lines.map(l => l.str), 1); return b; });
      const step = a.size * 1.12;
      return { bounds: centred(wide(a, s), h), draw(c, { t }) {
        for (const g of a.glyphs) {
          const ly = y0 + g.y, top = ly - Math.max(a.capH, a.lines[g.line].a) - a.size * .05, hh = Math.max(a.capH, a.lines[g.line].a) + a.lines[g.line].d + a.size * .1, st = g.n * .05, isD = /\d/.test(g.ch);
          const p = seg(t, st, isD ? 1.9 : 1.1, isD ? inOutQuint : outQuint); if (t < st) continue;
          clip(c, g.x - a.size * .3, top, g.w + a.size * .6, hh, () => {
            if (p >= 1) return a.drawGlyph(c, g, 0, y0, css(e.color));
            if (!isD) return a.drawGlyph(c, g, 0, y0, css(e.color), { dy: (1 - p) * hh });
            const v = (1 - p) * (6 + g.n % 3) + 0, base = Math.floor(v); // digits still to travel
            for (const j of [base, base + 1]) { const n = ((+g.ch - j) % 10 + 10) % 10, b = D10[n]; b.draw(c, g.x + g.w / 2, ly - b.asc + (v - j) * step, css(e.color), { a: clamp(t / .25 - st) }); }
          });
        }
        subIn(c, s, 0, y1, css(e.soft), t - 1.4);
      } };
    },
  },
  // ───────────────────────── bölüm başlığı
  {
    id: 'bolum-numarasi', name: 'Bölüm Numarası', category: 'bölüm başlığı', description: 'Dev kontur numara arkada çizilir, bölüm adı önünden geçer. “1. Gelin Hazırlığı” yazın.',
    defaultFont: 'dm-serif', subFont: 'montserrat', inDur: 2, outDur: .8, exit: 'fade', defaults: { duration: 4 },
    build(e) {
      const m = e.text.match(/^\s*(\d{1,2}|[IVX]{1,4})\s*[.):\-–]\s*(.+)$/s), num = m ? (/\d/.test(m[1]) ? m[1].padStart(2, '0') : m[1]) : Array.from(e.text)[0], txt = m ? m[2] : e.text;
      const N = e.fit(num, { max: 420, maxH: e.safe.h * .5, maxW: e.safe.w * .8, upper: true }), a = e.fit(txt, { max: 104, maxLines: 3, lead: 1.1, maxH: e.safe.h * .4 }), s = e.cap(e.sub, { max: 26, track: .34 });
      const y0 = N.h * .52, ya = Math.max(0, y0), yl = ya + a.h + e.u(36), ys = yl + e.u(34);
      return { bounds: centred(wide(N, a, s), s.empty ? Math.max(N.h, yl) : ys + s.h), draw(c, { t, T, D }) {
        const p = seg(t, 0, 1.6, inOutCubic), dr = e.u(16) * (.5 - T / D);
        softWipe(e, c, { x: N.left, y: 0, w: N.w, h: N.h }, p, x => { N.draw(x, 0, dr, css(e.accent), { a: .16 }); N.draw(x, 0, dr, css(e.accent), { stroke: e.u(3.4) }); }, .5, 'num');
        maskUp(c, a, 0, ya, css(e.color), t - .5, { dur: 1.1 }); const l = e.u(64) * seg(t, 1, .9, outQuint); lineH(c, -l, l, yl, css(e.accent), e.u(3.6)); subIn(c, s, 0, ys, css(e.color), t - 1.1);
      } };
    },
  },
  {
    id: 'maske-kayma', name: 'Maske Kayma', category: 'bölüm başlığı', description: 'Başlık çizginin üstünden yükselir, alt satır çizginin altından iner. Net ve modern.',
    defaultFont: 'montserrat', subFont: 'cormorant-italic', inDur: 1.7, outDur: .9, exit: 'reverse', defaults: { duration: 4 },
    build(e) {
      const a = e.fit(e.text, { max: 96, maxLines: 3, upper: true, track: .1, lead: 1.25 }), s = e.cap(e.sub, { max: 50, track: .02, upper: false, lead: 1.2 }), g = e.u(32), W = wide(a, s), yl = a.h + g, ys = yl + g;
      return { bounds: centred(W, s.empty ? yl + 2 : ys + s.h), draw(c, { t }) {
        const p = seg(t, 0, .9, inOutQuint); lineH(c, -W / 2, -W / 2 + W * p, yl, css(e.accent), e.u(3.6));
        const q = seg(t, .4, 1, outQuint); clip(c, -e.W, -a.size, 2 * e.W, yl + a.size - e.u(4), () => a.draw(c, 0, (1 - q) * (a.h + g + a.size * .3), css(e.color)));
        const r = seg(t, .65, 1, outQuint); if (!s.empty) clip(c, -e.W, yl + e.u(4), 2 * e.W, s.h + s.size + g, () => s.draw(c, 0, ys - (1 - r) * (s.h + g + s.size * .4), css(e.color)));
      } };
    },
  },
  {
    id: 'cerceve-cizimi', name: 'Çerçeve Çizimi', category: 'bölüm başlığı', description: 'İnce çerçeve karşı köşelerden çizilir; alt yazı çerçevenin kenarındaki boşluğa oturur.',
    defaultFont: 'gilda-display', subFont: 'montserrat', inDur: 2.2, outDur: 1, exit: 'reverse', defaults: { duration: 4.5 },
    build(e) {
      const px = e.u(e.portrait ? 54 : 96), py = e.u(70), a = e.fit(e.text, { max: 92, maxLines: 3, track: .08, upper: true, lead: 1.3, maxW: e.safe.w - 2 * px }), s = e.cap(e.sub, { max: 25, track: .3, maxW: e.safe.w * .74, maxLines: 1 });
      const W = Math.min(e.safe.w, Math.max(a.w + 2 * px, s.w + e.u(200))), H = a.h + 2 * py, gap = s.empty ? 0 : s.w / 2 + e.u(28), x = W / 2;
      const P = [[[-gap, H], [-x, H], [-x, 0], [x * .2, 0]], [[gap, H], [x, H], [x, 0], [x * .2, 0]]].map((q, i) => i ? q : q);
      return { bounds: { x: -x, y: 0, w: W, h: H + (s.empty ? 0 : s.h / 2 + 2) }, draw(c, { t }) {
        const p = seg(t, 0, 1.5, inOutCubic); for (const q of P) strokePart(c, q, p, css(e.accent), e.u(3.6));
        for (const [i, j] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) { const z = e.u(5.5) * outBack(clamp((p - .35) / .4)); if (z > 0) { c.fillStyle = css(e.accent); c.beginPath(); c.arc(i * x, j * H, z, 0, TAU); c.fill(); } }
        mist(c, a, 0, py, css(e.color), t - .6, { spread: .7, dur: .8, blur: 7 }); subIn(c, s, 0, H - s.h / 2, css(e.color), t - 1.1);
      } };
    },
  },
  {
    id: 'ikiye-bolunme', name: 'İkiye Bölünme', category: 'bölüm başlığı', description: 'Yazının üst ve alt yarısı zıt yönlerden kayıp ortada birleşir.',
    defaultFont: 'oswald', subFont: 'montserrat', inDur: 1.6, outDur: .7, exit: 'custom', defaults: { duration: 4 },
    build(e) {
      const a = e.fit(e.text, { max: 138, maxLines: 3, upper: true, track: .05, lead: 1.24 }), s = e.cap(e.sub, { max: 28, track: .3 }), { tops: [y0, y1], h } = stack([[a, e.u(40)], [s]]);
      return { pad: 470, bounds: centred(wide(a, s), h), draw(c, { t, o }) {
        a.lines.forEach((l, i) => {
          const p = seg(t, i * .1, 1.1, outExpo), q = inCubic(o), mid = y0 + l.y - a.capH / 2, off = (1 - p) * e.u(420) + q * e.u(300), al = seg(t, i * .1, .35) * (1 - clamp(q * 1.5));
          clip(c, -e.W, mid - a.size * 1.2, 2 * e.W, a.size * 1.2, () => a.drawLine(c, i, -off, y0, css(e.color), { a: al })); clip(c, -e.W, mid, 2 * e.W, a.size, () => a.drawLine(c, i, off, y0, css(e.color), { a: al }));
          const f = clamp((t - .15 - i * .1) / 1.1); if (f > 0 && f < 1) lineH(c, -l.inkW / 2 * outCubic(f) - e.u(40), l.inkW / 2 * outCubic(f) + e.u(40), mid, css(e.accent, Math.sin(f * Math.PI)), e.u(3.4) * (1 - f) + .4);
        });
        c.globalAlpha = 1 - clamp(o * 1.5); subIn(c, s, 0, y1, css(e.soft), t - .8); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'renk-perdesi', name: 'Renk Perdesi', category: 'bölüm başlığı', description: 'Renkli bloklar satırları örter, çekilirken yazıyı açığa çıkarır.',
    defaultFont: 'yeseva-one', subFont: 'montserrat', inDur: 1.8, outDur: .8, exit: 'reverse', defaults: { duration: 4, position: 'left', accent: '#D9A79A' },
    build(e) {
      const a = e.fit(e.text, { max: 112, maxLines: 3, align: 'left', lead: 1.24, minLines: e.text.includes(' ') && e.text.length > 14 ? 2 : 1 }), s = e.cap(e.sub, { max: 27, align: 'left', track: .26 }), px = e.u(16), { tops: [y0, y1], h } = stack([[a, e.u(34)], [s]]);
      const row = (c, x, y, w, h2, t, paint) => { const p = seg(t, 0, .55, inOutQuint), q = seg(t, .55, .7, inOutQuint); if (p <= 0) return; if (q > 0) clip(c, x, y - h2, w * q + px * 2, h2 * 3, paint); c.fillStyle = css(e.accent); if (q < 1) c.fillRect(x + w * q, y, w * (p - q), h2); };
      return { bounds: { x: 0, y: 0, w: wide(a, s) + 2 * px, h }, draw(c, { t }) {
        a.lines.forEach((l, i) => { const top = y0 + l.y - a.capH * 1.12; row(c, 0, top, l.inkW + 2 * px, a.capH * 1.24, t - i * .14, () => a.drawLine(c, i, px, y0, css(e.color))); });
        s.lines.forEach((l, i) => row(c, 0, y1 + l.y - s.capH * 1.3, l.inkW + 2 * px, s.capH * 1.6, t - .35 - i * .1, () => s.drawLine(c, i, px, y1, css(e.color))));
      } };
    },
  },
  // ───────────────────────── alt bant
  {
    id: 'cam-bant', name: 'Cam Bant', category: 'alt bant', description: 'Yarı saydam buzlu cam panel, ince ışık kenarı ve kayan parlama.',
    defaultFont: 'outfit', subFont: 'outfit', inDur: 1.6, outDur: .8, exit: 'reverse', push: 0, shadow: .8, defaults: { duration: 5, position: 'lower-left' },
    build(e) {
      const px = e.u(44), py = e.u(34), a = e.fit(e.text, { max: 60, maxLines: 2, align: 'left', track: .01, lead: 1.2, maxW: e.safe.w - 2 * px }), s = e.cap(e.sub, { max: 25, align: 'left', track: .16, maxW: e.safe.w - 2 * px }), st = stack([[a, e.u(22)], [s]]);
      const W = wide(a, s) + 2 * px, H = st.h + 2 * py, r = e.u(20);
      const panel = e.tmp('panel', W, H); panel.beginPath(); panel.roundRect(0, 0, W, H, r); panel.clip();
      let g = panel.createLinearGradient(0, 0, W * .6, H); g.addColorStop(0, 'rgba(74,66,64,.62)'); g.addColorStop(1, 'rgba(34,29,32,.5)'); panel.fillStyle = g; panel.fillRect(0, 0, W, H);
      g = panel.createLinearGradient(0, 0, 0, H); g.addColorStop(0, 'rgba(255,255,255,.24)'); g.addColorStop(.45, 'rgba(255,255,255,.04)'); g.addColorStop(1, 'rgba(255,255,255,.1)'); panel.fillStyle = g; panel.fillRect(0, 0, W, H);
      g = panel.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.35, 'rgba(255,255,255,.28)'); g.addColorStop(.7, 'rgba(255,255,255,.2)'); g.addColorStop(1, css(e.accent, .9)); panel.strokeStyle = g; panel.lineWidth = e.u(3); panel.beginPath(); panel.roundRect(0, 0, W, H, r); panel.stroke();
      const img = panel.canvas;
      return { bounds: { x: 0, y: 0, w: W, h: H }, draw(c, { t, T }) {
        const p = seg(t, 0, 1, outQuint); if (p <= 0) return;
        c.save(); c.globalAlpha = seg(t, 0, .5); c.beginPath(); c.roundRect(0, 0, Math.max(r * 2, W * p), H, r); c.clip(); c.drawImage(img, 0, 0);
        const q = clamp((T - .7) / 1.4); if (q > 0 && q < 1) { const x = lerp(-.3, 1.2, inOutSine(q)) * W, z = c.createLinearGradient(x, 0, x + H * 1.2, H * .5); z.addColorStop(0, 'rgba(255,255,255,0)'); z.addColorStop(.5, 'rgba(255,255,255,.3)'); z.addColorStop(1, 'rgba(255,255,255,0)'); c.fillStyle = z; c.fillRect(0, 0, W, H); }
        a.draw(c, px + (1 - seg(t, .3, 1, outQuint)) * e.u(40), py + st.tops[0], css(e.color), { a: seg(t, .3, .7) }); if (!s.empty) s.draw(c, px + (1 - seg(t, .45, 1, outQuint)) * e.u(40), py + st.tops[1], css(e.soft), { a: seg(t, .45, .7) }); c.restore();
      } };
    },
  },
  {
    id: 'dikey-cizgi', name: 'Dikey Çizgi', category: 'alt bant', description: 'Dikey vurgu çizgisi uzar, isim ve açıklama arkasından kayarak çıkar.',
    defaultFont: 'cormorant', subFont: 'montserrat', inDur: 1.5, outDur: .8, exit: 'reverse', defaults: { duration: 4.5, position: 'lower-left' },
    build(e) {
      const g = e.u(30), a = e.fit(e.text, { max: 84, maxLines: 2, align: 'left', lead: 1.08, maxW: e.safe.w - g }), s = e.cap(e.sub, { max: 25, align: 'left', track: .24, maxW: e.safe.w - g }), st = stack([[a, e.u(24)], [s]]), pad = e.u(10), H = st.h + 2 * pad;
      return { bounds: { x: 0, y: 0, w: g + wide(a, s), h: H }, draw(c, { t }) {
        const p = seg(t, 0, .8, inOutQuint); lineV(c, e.u(2.5), H * (1 - p), H, css(e.accent), e.u(5));
        clip(c, e.u(10), -H, e.safe.w, H * 3, () => { a.lines.forEach((l, i) => { const q = seg(t, .4 + i * .1, 1, outQuint); a.drawLine(c, i, g - (1 - q) * (l.inkW + g), pad, css(e.color)); }); if (!s.empty) { const q = seg(t, .6, 1, outQuint); s.draw(c, g - (1 - q) * (s.w + g), pad + st.tops[1], css(e.color)); } });
      } };
    },
  },
  {
    id: 'cift-serit', name: 'Çift Şerit', category: 'alt bant', description: 'İki renkli şerit art arda açılır; açık zeminde koyu isim, vurgu şeridinde görev.',
    defaultFont: 'marcellus', subFont: 'montserrat', inDur: 1.4, outDur: .7, exit: 'reverse', push: 0, shadow: .7, defaults: { duration: 4.5, position: 'lower-left', color: '#FFFAF2', accent: '#B98A6B' },
    build(e) {
      const ink = lum(e.color) > .5 ? '#2E2622' : '#FFFFFF', ink2 = lum(e.accent) > .62 ? '#2E2622' : '#FFFFFF', px = e.u(34), a = e.fit(e.text, { max: 58, maxLines: 2, align: 'left', lead: 1.18, maxW: e.safe.w - 2 * px }), s = e.cap(e.sub, { max: 23, align: 'left', track: .2, maxW: e.safe.w - 2 * px - e.u(30) });
      const h1 = (a.lines.length - 1) * a.leadPx + a.capH + e.u(52), h2 = s.empty ? 0 : (s.lines.length - 1) * s.leadPx + s.capH + e.u(30), ya = e.u(26) + a.capH - a.asc, ys = h1 + e.u(15) + s.capH - s.asc, w1 = a.w + 2 * px, w2 = s.empty ? 0 : s.w + 2 * px;
      return { bounds: { x: 0, y: 0, w: Math.max(w1, w2), h: h1 + h2 }, draw(c, { t }) {
        const p = seg(t, 0, .8, inOutQuint), q = seg(t, .22, .8, inOutQuint);
        if (h2) clip(c, 0, h1, w2 * q, h2, () => { c.fillStyle = css(e.accent); c.fillRect(0, h1, w2, h2); s.draw(c, px - (1 - seg(t, .55, .8, outQuint)) * e.u(40), ys, css(ink2), { a: seg(t, .55, .5) }); });
        clip(c, 0, 0, w1 * p, h1, () => { c.fillStyle = css(e.color, .96); c.fillRect(0, 0, w1, h1); c.fillStyle = css(e.accent); c.fillRect(0, 0, e.u(6), h1); a.draw(c, px, ya + (1 - seg(t, .4, .8, outQuint)) * h1 * .8, css(ink)); });
      } };
    },
  },
  {
    id: 'imza-bant', name: 'İmza Bant', category: 'alt bant', description: 'El yazısı isim yazılır, altındaki fırça çizgisi imza gibi savrulur.',
    defaultFont: 'alex-brush', subFont: 'montserrat', inDur: 2.2, outDur: .8, exit: 'fade', defaults: { duration: 5, position: 'lower-left' },
    build(e) {
      const a = e.fit(e.text, { max: 122, maxLines: 2, align: 'left', lead: 1.05 }), s = e.cap(e.sub, { max: 23, align: 'left', track: .28 }), st = stack([[a, e.u(10)], [e.u(20), e.u(24)], [s]]), ink = inkFlow(a, css(e.color)), W = Math.max(a.w, e.u(260)), y = st.tops[1];
      const up = bez([0, y + e.u(12)], [W * .3, y - e.u(4)], [W * .7, y + e.u(4)], [W * 1.0, y - e.u(2)], 60), n = up.length, sw = [...up, ...up.map((p, i) => [p[0], p[1] + e.u(6.5) * Math.sin(Math.PI * i / (n - 1)) ** .6]).reverse()];
      return { bounds: { x: 0, y: 0, w: Math.max(W, s.w), h: st.h }, draw(c, { t }) {
        ink(c, 0, 0, seg(t, 0, 1.6, p => lerp(p, inOutSine(p), .6))); const p = seg(t, 1.1, .7, inOutCubic);
        clip(c, -e.u(4), y - e.u(30), (W + e.u(8)) * p, e.u(70), () => { c.beginPath(); sw.forEach(([x, z], i) => i ? c.lineTo(x, z) : c.moveTo(x, z)); c.closePath(); c.fillStyle = css(e.accent); c.fill(); }); subIn(c, s, 0, st.tops[2], css(e.color), t - 1.3, { spread: .03 });
      } };
    },
  },
  // ───────────────────────── sinematik
  {
    id: 'genis-nefes', name: 'Geniş Nefes', category: 'sinematik', description: 'Harf aralıkları yavaşça genişler; film açılışı sakinliği.',
    defaultFont: 'cinzel', subFont: 'jost', inDur: 2.4, outDur: 1.1, exit: 'blur', push: 0, defaults: { duration: 6 },
    build(e) {
      const a = e.fit(e.text, { max: 82, maxLines: e.portrait ? 4 : 2, track: .3, upper: true, lead: 1.6, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 24, track: .5 }), { tops: [y0, y1], h } = stack([[a, e.u(54)], [s]]);
      return { bounds: centred(wide(a, s), h), draw(c, { t, T, D }) {
        const k = .2 * (1 - outCubic(clamp(T / D))) + .08 * (1 - seg(t, 0, 2.4, outCubic));
        for (const g of a.glyphs) { const cx = g.x + g.w / 2, p = seg(t, .25 * Math.abs(cx) / (a.w / 2 + 1), 1.7, inOutSine); a.drawGlyph(c, g, 0, y0, css(e.color), { a: p, blur: (1 - p) * e.u(8), dx: -cx * k }); }
        const q = seg(t, 1.2, 1.4, inOutSine); for (const g of s.glyphs) { const cx = g.x + g.w / 2; s.drawGlyph(c, g, 0, y1, css(e.soft), { a: q, dx: -cx * k * .6 }); }
      } };
    },
  },
  {
    id: 'isik-gecisi', name: 'Işık Geçişi', category: 'sinematik', description: 'Karanlıktaki kontur yazı, üzerinden geçen ışık huzmesiyle dolar.',
    defaultFont: 'antonio', subFont: 'montserrat', inDur: 2.4, outDur: .8, exit: 'fade', defaults: { duration: 5 },
    build(e) {
      const a = e.fit(e.text, { max: 160, maxLines: 3, upper: true, track: .06, lead: 1.22, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 27, track: .36 }), { tops: [y0, y1], h } = stack([[a, e.u(46)], [s]]);
      return { bounds: centred(wide(a, s), h), draw(c, { t, T, D }) {
        const p = seg(t, .35, 1.7, inOutSine), box = { x: a.left, y: y0, w: a.w, h: a.h };
        if (p < 1) a.draw(c, 0, y0, css(e.color), { a: .55 * seg(t, 0, .7) * (1 - clamp((p - .8) / .2)), stroke: e.u(1.8) });
        softWipe(e, c, box, p, x => a.draw(x, 0, y0, css(e.color)), .16);
        if (p > 0 && p < 1) { const x = a.left + a.w * lerp(-.06, 1.06, p), al = Math.sin(p * Math.PI) ** .6, w = e.u(150), g = c.createLinearGradient(x - w, 0, x + w * .5, 0); g.addColorStop(0, css(e.accent, 0)); g.addColorStop(.62, css(mix(e.accent, '#fff', .55), .5 * al)); g.addColorStop(.67, css('#fff', .85 * al)); g.addColorStop(.72, css(mix(e.accent, '#fff', .55), .4 * al)); g.addColorStop(1, css(e.accent, 0));
          const y = y0 - e.u(50), hh = a.h + e.u(100), tx = e.tmp('beam', w * 1.5, hh); tx.translate(-(x - w), 0); tx.fillStyle = g; tx.fillRect(x - w, 0, w * 1.5, hh); tx.setTransform(1, 0, 0, 1, 0, 0); tx.globalCompositeOperation = 'destination-in'; const v = tx.createLinearGradient(0, 0, 0, hh); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(.3, '#000'); v.addColorStop(.7, '#000'); v.addColorStop(1, 'rgba(0,0,0,0)'); tx.fillStyle = v; tx.fillRect(0, 0, w * 2, hh); c.drawImage(tx.canvas, x - w, y); }
        for (let st = 3; st + 1.2 < D - .4; st += 3) inInk(e, c, a, 0, y0, (tx, w, hh) => { const q = seg(T, st, 1.2, inOutSine); if (q <= 0 || q >= 1) return tx.clearRect(0, 0, w, hh); const x = lerp(-.2, 1.2, q) * w, g = tx.createLinearGradient(x - w * .12, 0, x + w * .12, hh * .3); g.addColorStop(0, css(e.accent, 0)); g.addColorStop(.5, css(e.accent, .95)); g.addColorStop(1, css(e.accent, 0)); tx.globalCompositeOperation = 'source-in'; tx.fillStyle = g; tx.fillRect(0, 0, w, hh); });
        subIn(c, s, 0, y1, css(e.soft), t - 1.5);
      } };
    },
  },
  {
    id: 'afis', name: 'Sinema Afişi', category: 'sinematik', description: 'Uzun dar afiş harfleri dikeyde esneyerek oturur, altında künye satırı.',
    defaultFont: 'league-gothic', subFont: 'six-caps', inDur: 2, outDur: .9, exit: 'blur', push: .05, defaults: { duration: 5 },
    build(e) {
      const a = e.fit(e.text, { max: 250, maxLines: e.portrait ? 4 : 2, upper: true, track: .035, lead: 1.02, maxW: e.safe.w * .94, maxH: e.safe.h * .62 }), s = e.cap(e.sub, { max: 58, track: .16, lead: 1.25, maxW: e.safe.w * .9 }), { tops: [y0, y1, y2], h } = stack([[a, e.u(34)], [e.u(2), e.u(30)], [s]]), n = Math.max(1, a.glyphs.length - 1);
      return { bounds: centred(wide(a, s), h), draw(c, { t }) {
        for (const g of a.glyphs) { const d = Math.abs(g.n / n - .5) * .7, p = seg(t, d, 1.2, outQuint), al = seg(t, d, .7, inOutSine); a.drawGlyph(c, g, 0, y0, css(e.color), { a: al, sy: 1 + .55 * (1 - p), s: 1, blur: (1 - al) * e.u(10) }); }
        const q = seg(t, .8, 1.1, outQuint), w = Math.min(a.w, e.safe.w * .9) / 2; lineH(c, -w * q, w * q, y1, css(e.accent), e.u(3)); if (!s.empty) s.draw(c, 0, y2, css(e.soft), { a: seg(t, 1.1, .9, inOutSine) });
      } };
    },
  },
  {
    id: 'sis-dagilma', name: 'Sis Dağılması', category: 'sinematik', description: 'Yazı sis perdesinin içinden düzensiz lekelerle belirir ve aynı şekilde dağılır.',
    defaultFont: 'cormorant-italic', subFont: 'montserrat', inDur: 2.4, outDur: 1.2, exit: 'custom', defaults: { duration: 5.5 },
    build(e) {
      const a = e.fit(e.text, { max: 146, maxLines: e.portrait ? 4 : 2, lead: 1.1, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 25, track: .34 }), { tops: [y0, y1], h } = stack([[a, e.u(46)], [s]]), W = wide(a, s), m = e.u(60), w = W + 2 * m, hh = h + 2 * m;
      const q = 6 * e.S, nw = Math.max(2, Math.ceil(w / q)), nh = Math.max(2, Math.ceil(hh / q)), N = new Float32Array(nw * nh), rnd = e.rng(21), lat = Array.from({ length: 4096 }, rnd);
      const val = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = inOutSine(x - xi), fy = inOutSine(y - yi), L = (i, j) => lat[((i * 73 + j * 1013) % 4096 + 4096) % 4096]; return lerp(lerp(L(xi, yi), L(xi + 1, yi), fx), lerp(L(xi, yi + 1), L(xi + 1, yi + 1), fx), fy); };
      let lo = 9, hi = -9; for (let j = 0; j < nh; j++) for (let i = 0; i < nw; i++) { const v = val(i / 17, j / 13) * .6 + val(i / 7 + 40, j / 6) * .28 + val(i / 3 + 9, j / 3) * .12 + i / nw * .35; N[j * nw + i] = v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
      for (let i = 0; i < N.length; i++) N[i] = (N[i] - lo) / (hi - lo);
      const mist2 = (c, p, inv, paint) => { if (p <= 0) return; if (p >= 1) return paint(c); const mx = e.tmp('fogm', nw, nh), id = mx.createImageData(nw, nh), px = new Uint32Array(id.data.buffer), soft = .32, k = p * (1 + soft); for (let i = 0; i < px.length; i++) { const v = clamp((k - (inv ? 1 - N[i] : N[i])) / soft); px[i] = v * v * (3 - 2 * v) * 255 << 24; } mx.putImageData(id, 0, 0); const tx = e.tmp('fog', w, hh); tx.save(); tx.translate(w / 2, m); paint(tx); tx.restore(); tx.globalCompositeOperation = 'destination-in'; tx.imageSmoothingEnabled = true; tx.drawImage(mx.canvas, 0, 0, w, hh); c.drawImage(tx.canvas, -w / 2, -m); };
      return { bounds: centred(W, h), draw(c, { t, o }) { const paint = x => { a.draw(x, 0, y0, css(e.color)); if (!s.empty) s.draw(x, 0, y1, css(e.soft)); }; if (o > 0) mist2(c, 1 - inOutSine(o), true, paint); else mist2(c, seg(t, 0, 2.4, inOutSine), false, paint); } };
    },
  },
  {
    id: 'anamorfik', name: 'Anamorfik Parlama', category: 'sinematik', description: 'Yatay mercek parlaması ortadan açılır ve yazıyı iki yana doğru aydınlatır.',
    defaultFont: 'bebas-neue', subFont: 'jost', inDur: 1.9, outDur: .8, exit: 'fade', push: .03, defaults: { duration: 4.5, accent: '#A9CBEF' },
    build(e) {
      const a = e.fit(e.text, { max: 168, maxLines: 3, upper: true, track: .12, lead: 1.12, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 28, track: .4 }), { tops: [y0, y1], h } = stack([[a, e.u(42)], [s]]), my = y0 + a.h / 2, W = wide(a, s);
      return { bounds: centred(W, h), pad: 150, draw(c, { t }) {
        const p = seg(t, .3, 1.2, inOutQuint), hw = a.w / 2 * p + e.u(4);
        if (p > 0) { const m = e.u(30), tx = e.tmp('ana', a.w + 2 * m, a.h + 2 * m); a.draw(tx, a.w / 2 + m, m, css(e.color)); if (p < 1) { tx.globalCompositeOperation = 'destination-in'; const cx = a.w / 2 + m, g = tx.createLinearGradient(cx - hw - m, 0, cx + hw + m, 0), f = clamp(m * 2.4 / (2 * (hw + m)), 0, .49); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(f, '#000'); g.addColorStop(1 - f, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)'); tx.fillStyle = g; tx.fillRect(0, 0, a.w + 2 * m, a.h + 2 * m); } c.drawImage(tx.canvas, -a.w / 2 - m, y0 - m); }
        const f = clamp(t / 1.7), al = f < .3 ? inOutSine(f / .3) : 1 - inOutSine((f - .3) / .7); if (al > .004 && f < 1) {
          const L = Math.min(W / 2 + e.u(110), e.W * .5) * (.25 + .75 * outCubic(f)); c.save(); c.translate(0, my); c.scale(1, .035); let g = c.createRadialGradient(0, 0, 0, 0, 0, L); g.addColorStop(0, css('#fff', al)); g.addColorStop(.3, css(mix(e.accent, '#fff', .4), .85 * al)); g.addColorStop(1, css(e.accent, 0)); c.fillStyle = g; c.fillRect(-L, -L, 2 * L, 2 * L); c.restore();
          c.save(); c.translate(0, my); const R = e.u(150); g = c.createRadialGradient(0, 0, 0, 0, 0, R); g.addColorStop(0, css('#fff', .8 * al)); g.addColorStop(.2, css(e.accent, .4 * al)); g.addColorStop(1, css(e.accent, 0)); c.fillStyle = g; c.fillRect(-R, -R, 2 * R, 2 * R); c.restore(); }
        subIn(c, s, 0, y1, css(e.color), t - 1);
      } };
    },
  },
  // ───────────────────────── reels
  {
    id: 'kinetik-kelime', name: 'Kinetik Kelime', category: 'reels', description: 'Kelimeler sırayla ekranı doldurup yerini bir sonrakine bırakır. Dikey video için.',
    defaultFont: 'anton', subFont: 'montserrat-bold', inDur: .5, outDur: .35, exit: 'fade', push: 0, shadow: 1.2, defaults: { duration: 4 },
    build(e) {
      const words = e.text.replace(/\s*&\s*/g, ' & ').split(/\s+/).filter(Boolean), chunks = []; for (const w of words) { const l = chunks.at(-1); if (l && (l.length + w.length < 6 || words.length > 14 && l.length + w.length < 14)) chunks[chunks.length - 1] = l + ' ' + w; else chunks.push(w); }
      const bs = chunks.map(w => e.fit(w, { max: 300, upper: true, maxH: e.u(330), maxW: e.safe.w * .96 })), s = e.cap(e.sub, { max: 34, track: .12 }), H = Math.max(...bs.map(b => b.h)), ys = H + e.u(56), n = bs.length;
      return { bounds: centred(wide(...bs, s), s.empty ? H : ys + s.h), draw(c, { t, T, D }) {
        const span = (D - .35) / (n + .6), i = Math.min(n - 1, Math.floor(T / span)), lt = T - i * span, b = bs[i], p = spring(clamp(lt / .55)), out = i < n - 1 ? clamp((lt - span + .12) / .12) : 0, k = i % 3;
        c.save(); c.translate(0, H / 2); const z = (k === 1 ? lerp(1.5, 1, outExpo(clamp(lt / .35))) : lerp(.55, 1, p)) * (1 + .05 * lt / span) * (1 + .25 * out); c.scale(z, z); if (k === 2) c.rotate((1 - p) * -.09); c.globalAlpha = clamp(lt / .09) * (1 - out); b.draw(c, 0, -b.h / 2, css(i % 2 ? e.accent : e.color)); c.restore();
        if (!s.empty) s.draw(c, 0, ys, css(e.color), { a: seg(t, .2, .5) });
      } };
    },
  },
  {
    id: 'ritim-yigini', name: 'Ritim Yığını', category: 'reels', description: 'Her satır tam genişliğe oturur; dolu ve kontur satırlar sağdan soldan çarparak dizilir.',
    defaultFont: 'montserrat-bold', subFont: 'montserrat', inDur: 1.5, outDur: .6, exit: 'custom', push: .03, shadow: 1.2, defaults: { duration: 4 },
    build(e) {
      const w = e.text.split(/\s+/).filter(Boolean), rows = []; for (const x of w) { const l = rows.at(-1); if (l && (x.length <= 2 || l.length <= 2 || l.length + x.length <= 8)) rows[rows.length - 1] = l + ' ' + x; else rows.push(x); } while (rows.length > 6) { let k = 0, best = 1e9; for (let i = 1; i < rows.length; i++) { const v = rows[i - 1].length + rows[i].length; if (v < best) { best = v; k = i; } } rows.splice(k - 1, 2, rows[k - 1] + ' ' + rows[k]); }
      const W = Math.min(e.safe.w, e.u(e.portrait ? 900 : 1000) * Math.min(1.2, e.size)), s = e.cap(e.sub, { max: 30, maxW: W }), mh = (e.safe.h * .8 - e.u(20) * rows.length) / rows.length, bs = rows.map(r => e.fit(r, { max: 230, upper: true, maxW: W, maxH: mh })), its = bs.map(b => [b, e.u(24)]); its.at(-1)[1] = e.u(44);
      const { tops, h } = stack([...its, [s]]);
      return { pad: 820, bounds: centred(wide(...bs, s), h), draw(c, { t, o }) {
        bs.forEach((b, i) => { const p = seg(t, i * .13, .7, outExpo), d = i % 2 ? 1 : -1, q = inCubic(clamp((o - i * .05) / .75)), x = d * ((1 - p) * e.u(700) + q * e.u(700)), al = clamp((t - i * .13) / .14) * (1 - q); if (i % 2) { b.draw(c, x, tops[i], css(e.accent), { a: al }); } else b.draw(c, x, tops[i], css(e.color), { a: al }); });
        c.globalAlpha = 1 - o; if (!s.empty) s.draw(c, 0, tops.at(-1), css(e.color), { a: seg(t, .9, .5) }); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'daktilo', name: 'Daktilo', category: 'reels', description: 'Harfler imleçle birlikte daktilo ritminde yazılır, sonunda geri silinir.',
    defaultFont: 'eb-garamond', subFont: 'montserrat', inDur: 2.4, outDur: .8, exit: 'custom', push: 0, defaults: { duration: 5 },
    build(e) {
      const a = e.fit(e.text, { max: 108, maxLines: e.portrait ? 6 : 4, align: 'left', lead: 1.28, maxW: e.safe.w * .94, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 25, align: 'left', track: .26 }), { tops: [y0, y1], h } = stack([[a, e.u(44)], [s]]), G = a.glyphs, n = G.length;
      const at = []; let z = 0; G.forEach((g, i) => { z += .7 + hash(i) * .6 + (i && G[i - 1].word !== g.word ? .7 : 0); at.push(z); });
      return { bounds: { x: 0, y: 0, w: wide(a, s) + e.u(16), h }, draw(c, { t, T, o }) {
        const typed = o > 0 ? n * (1 - clamp(o / .85)) : at.filter(v => v / z * 2.1 <= t - .2).length, k = Math.round(typed); for (let i = 0; i < k; i++) a.drawGlyph(c, G[i], 0, y0, css(e.color));
        const cur = G[Math.max(0, k - 1)], cx = (k && cur ? cur.x + cur.w : 0) + e.u(8), cy = y0 + (cur ? cur.y : a.asc), busy = t < 2.4 || o > 0, on = busy || (T * 1.1) % 1 < .55; if (on) { c.globalAlpha = seg(t, 0, .15) * (1 - clamp((o - .85) / .15)); c.fillStyle = css(e.accent); c.fillRect(cx, cy - a.capH * 1.12, e.u(4), a.capH * 1.3); c.globalAlpha = 1; }
        c.globalAlpha = 1 - clamp(o * 2); subIn(c, s, 0, y1, css(e.soft), t - 2, { spread: 0 }); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'etiket', name: 'Etiket', category: 'reels', description: 'Her satır yuvarlak köşeli etikette zıplayarak gelir; kalabalık görüntüde çok okunaklı.',
    defaultFont: 'montserrat-bold', subFont: 'montserrat', inDur: 1.2, outDur: .5, exit: 'reverse', push: 0, shadow: .6, defaults: { duration: 4, color: '#FFFFFF', accent: '#C96F6A' },
    build(e) {
      const ink = lum(e.color) > .5 ? '#2B2224' : '#FFFFFF', ink2 = lum(e.accent) > .62 ? '#2B2224' : '#FFFFFF', px = e.u(30), a = e.fit(e.text, { max: 66, maxLines: e.portrait ? 5 : 3, lead: 1.72, maxW: e.safe.w - 2 * px }), s = e.cap(e.sub, { max: 29, track: .06, upper: false, lead: 2, maxW: e.safe.w - 2 * px }), rows = [], ph = a.capH + a.size * .74;
      a.lines.forEach((l, i) => rows.push({ b: a, l, i, y: i * a.leadPx, h: ph, bg: e.color, ink })); const y1 = a.empty ? 0 : (a.lines.length - 1) * a.leadPx + ph + e.u(16), sh = s.empty ? 0 : s.capH + s.size * .95; s.lines.forEach((l, i) => rows.push({ b: s, l, i, y: y1 + i * s.leadPx, h: sh, bg: e.accent, ink: ink2 }));
      return { bounds: centred(wide(a, s) + 2 * px, rows.at(-1).y + rows.at(-1).h), draw(c, { t }) {
        rows.forEach((r, k) => { const p = seg(t, k * .12, .75, spring); if (t <= k * .12) return; const w = r.l.inkW + 2 * px, cy = r.y + r.h / 2; c.save(); c.translate(0, cy); c.rotate((1 - p) * (k % 2 ? .1 : -.1)); c.scale(Math.max(.01, p), Math.max(.01, p)); c.globalAlpha = clamp((t - k * .12) / .1); c.beginPath(); c.roundRect(-w / 2, -r.h / 2, w, r.h, r.h * .3); c.fillStyle = css(r.bg); c.fill(); r.b.drawLine(c, r.i, 0, r.b.capH / 2 - r.l.y, css(r.ink)); c.restore(); });
      } };
    },
  },
  {
    id: 'neon', name: 'Neon Yazı', category: 'reels', description: 'Yumuşak neon tüp yazı hafifçe titreyerek yanar. Kına ve eğlence sahneleri için.',
    defaultFont: 'sacramento', subFont: 'poiret-one', inDur: 1.6, outDur: .5, exit: 'custom', push: .01, shadow: 1.3, defaults: { duration: 4.5, accent: '#FF6FA8', color: '#FFF1F6' },
    build(e) {
      const a = e.fit(e.text, { max: 210, maxLines: 3, lead: 1.02, maxH: e.safe.h * .66 }), s = e.cap(e.sub, { max: 38, track: .3 }), { tops: [y0, y1], h } = stack([[a, e.u(40)], [s]]), W = wide(a, s), m = e.u(100);
      const mk = (paint, blur) => { const x = e.tmp('n' + blur, W + 2 * m, h + 2 * m); if (blur) x.filter = `blur(${e.u(blur)}px)`; x.translate(W / 2 + m, m); paint(x); return x.canvas; };
      const col = css(e.accent), g1 = mk(x => { for (const k of [1, 2]) a.draw(x, 0, y0, col, { stroke: e.u(5) }); s.empty || s.draw(x, 0, y1, col, { stroke: e.u(2) }); }, 7), g2 = mk(x => { a.draw(x, 0, y0, col, { stroke: e.u(12) }); s.empty || s.draw(x, 0, y1, col); }, 26), body = mk(x => { a.draw(x, 0, y0, col, { stroke: e.u(4) }); a.draw(x, 0, y0, css(e.color)); s.empty || s.draw(x, 0, y1, css(e.color)); }, 0);
      const F = [0, .12, .2, .3, .42, .5, .62, .72, .8, 1.0], V = [0, .75, .1, .55, .15, .9, .4, 1, .8, 1];
      return { bounds: centred(W, h), draw(c, { t, T, o }) {
        let v = 1; if (t < 1) { let i = 0; while (i < F.length - 2 && t > F[i + 1]) i++; v = lerp(V[i], V[i + 1], clamp((t - F[i]) / (F[i + 1] - F[i]))); } if (o > 0) v = o < .25 ? 1 - o * 3 : o < .4 ? .25 + (o - .25) * 4 : Math.max(0, .85 * (1 - (o - .4) / .6));
        const hum = 1 - .06 * (.5 + .5 * Math.sin(T * 9.1) * Math.sin(T * 3.7)); c.globalAlpha = .75 * v * hum; c.drawImage(g2, -W / 2 - m, -m); c.globalAlpha = v * hum; c.drawImage(g1, -W / 2 - m, -m); c.globalAlpha = clamp(.18 * clamp(t * 4) * (1 - o) + .82 * v); c.drawImage(body, -W / 2 - m, -m); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'dalga-harf', name: 'Dalga Harfler', category: 'reels', description: 'Harfler dalga halinde zıplayarak yerleşir; neşeli ve sıcak.',
    defaultFont: 'caveat', subFont: 'montserrat', inDur: 1.7, outDur: .7, exit: 'custom', push: 0, shadow: 1.2, defaults: { duration: 4, accent: '#FFD27A' },
    build(e) {
      const a = e.fit(e.text, { max: 176, maxLines: e.portrait ? 4 : 2, lead: 1.02, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 28, track: .2 }), { tops: [y0, y1], h } = stack([[a, e.u(38)], [s]]), n = Math.max(1, a.glyphs.length - 1), st = Math.min(.05, .8 / n);
      return { pad: 140, bounds: centred(wide(a, s), h), draw(c, { t, T, o }) {
        for (const g of a.glyphs) { const d = g.n * st, p = seg(t, d, .8, spring), q = inCubic(clamp((o - g.n / n * .35) / .65)), hop = Math.max(0, Math.sin((T - 2 - d * 1.5) * 4)) * (T - 2 - d * 1.5 > 0 && T - 2 - d * 1.5 < .785 ? 1 : 0); if (t <= d) continue; a.drawGlyph(c, g, 0, y0, css(g.word % 2 ? e.accent : e.color), { a: clamp((t - d) / .12) * (1 - q), s: lerp(.3, 1, p), dy: (1 - p) * e.u(90) - hop * e.u(16) + q * e.u(70), rot: (1 - p) * .35 }); }
        c.globalAlpha = 1 - clamp(o * 1.6); subIn(c, s, 0, y1, css(e.color), t - .9); c.globalAlpha = 1;
      } };
    },
  },
  // ───────────────────────── bitiş / teşekkür
  {
    id: 'film-jenerigi', name: 'Film Jeneriği', category: 'bitiş/teşekkür', description: 'Aşağıdan yukarı akan jenerik. Satır satır “Görev: İsim” yazın; alt yazı başlık olur.',
    defaultFont: 'cormorant', subFont: 'montserrat', inDur: .8, outDur: .8, exit: 'fade', push: 0, defaults: { duration: 12 },
    build(e) {
      const rows = [], G = e.u(28), colw = e.safe.w * (e.portrait ? .47 : .36); let y = 0, W = 0;
      const add = (b, gap, x = 0) => { if (b.empty) return; rows.push({ b, x, y }); y += b.h + gap; W = Math.max(W, b.w); };
      if (e.sub) { const s = e.fit(e.sub, { max: 84, maxLines: 3, lead: 1.15 }); s.acc = 1; add(s, e.u(90)); }
      for (const raw of e.text.split('\n')) {
        const l = raw.trim(), m = l.match(/^(.{2,40}?)\s*[:|]\s*(.+)$/);
        if (!l) { y += e.u(50); continue; }
        if (m && !e.portrait) { const r = e.cap(m[1], { max: 23, align: 'right', track: .2, maxW: colw, maxLines: 2 }), v = e.fit(m[2], { max: 52, align: 'left', maxW: colw, maxLines: 3, lead: 1.15 }), base = Math.max(r.asc, v.asc); r.acc = 1; rows.push({ b: r, x: -G, y: y + base - r.asc }, { b: v, x: G, y: y + base - v.asc }); y += Math.max(base - r.asc + r.h, base - v.asc + v.h) + e.u(40); W = Math.max(W, 2 * (G + Math.max(r.w, v.w))); }
        else if (m) { const r = e.cap(m[1], { max: 24, track: .24 }); r.acc = 1; add(r, e.u(20)); add(e.fit(m[2], { max: 64, maxLines: 3, lead: 1.15 }), e.u(64)); }
        else add(e.fit(l, { max: 60, maxLines: 4, lead: 1.2 }), e.u(46));
      }
      const total = y, H = e.H, cx = e.W / 2, fade = H * .14;
      return { full: true, bounds: { x: 0, y: 0, w: e.W, h: H }, draw(c, { T, D }) {
        const off = lerp(H + e.u(10), -total - e.u(10), T / D); for (const r of rows) { const ty = r.y + off; if (ty > H + 60 || ty + r.b.h < -60) continue; const mid = ty + r.b.h / 2, al = clamp(mid / fade) * clamp((H - mid) / fade); r.b.draw(c, cx + r.x, ty, css(r.b.acc ? e.soft : e.color), { a: inOutSine(al) }); }
      } };
    },
  },
  {
    id: 'defne-celengi', name: 'Defne Çelengi', category: 'bitiş/teşekkür', description: 'İki defne dalı yazıyı çember gibi sarar; teşekkür kapanışı için.',
    defaultFont: 'alex-brush', subFont: 'cormorant', inDur: 2.8, outDur: 1, exit: 'fade', defaults: { duration: 6 },
    build(e) {
      const R = e.u(e.portrait ? 380 : 345) * clamp(e.size, .7, 1.15), iw = R * 1.52, a = e.fit(e.text, { max: 132, maxLines: 4, lead: 1.05, maxW: iw, maxH: R * 1.0 }), s = e.cap(e.sub, { max: 29, track: .16, maxW: iw * .84, maxLines: 3 }), st = stack([[a, e.u(34)], [s]]), oy = R - st.h / 2;
      const arc = k => Array.from({ length: 50 }, (_, i) => { const q = Math.PI / 2 + k * (.1 + i / 49 * 2.55); return [R * Math.cos(q), R + R * Math.sin(q)]; }), B = [-1, 1].map(k => branch(arc(k), { col: e.color, accent: e.accent, len: e.u(78), lw: e.u(2.4), seed: 14 }));
      return { bounds: { x: -R - e.u(34), y: -e.u(10), w: 2 * R + e.u(68), h: 2 * R + e.u(50) }, draw(c, { t, T }) {
        const p = seg(t, 0, 2.3, inOutSine); c.save(); c.translate(0, R); c.rotate(Math.sin(T * .5) * .006); c.translate(0, -R); B.forEach(b => b(c, p)); blossom(c, 0, 2 * R, e.u(26), seg(t, .1, 1, outBack), mix(e.color, e.accent, .5), e.accent, e.u(1.7)); c.restore();
        mist(c, a, 0, oy, css(e.color), t - .8, { spread: .9, dur: .9, blur: 10 }); subIn(c, s, 0, oy + st.tops[1], css(e.color), t - 1.8);
      } };
    },
  },
  {
    id: 'kalp-ipligi', name: 'Kalp İpliği', category: 'bitiş/teşekkür', description: 'Tek bir iplik soldan girer, ortada kalp çizer ve sağdan çıkar.',
    defaultFont: 'italianno', subFont: 'montserrat', inDur: 2.8, outDur: 1, exit: 'custom', defaults: { duration: 5.5, accent: '#F3B6AE' },
    build(e) {
      const r = e.u(120), a = e.fit(e.text, { max: 168, maxLines: 3, lead: 1.0, maxH: e.safe.h * .5 }), s = e.cap(e.sub, { max: 25, track: .32 }), L = Math.max(e.u(300), Math.min(e.safe.w / 2, a.w * .62)), { tops: [yh, y0, y1], h } = stack([[r * 1.25, e.u(46)], [a, e.u(38)], [s]]), P = heartThread(L, r).map(([x, y]) => [x, y + yh + r * .6]);
      return { bounds: centred(wide(a, s, 2 * L), h), draw(c, { t, T, o }) {
        const p = seg(t, 0, 2.2, inOutSine), beat = 1 + .035 * Math.max(0, Math.sin(T * 5.2)) ** 3 * seg(t, 2.4, .5); c.save(); c.translate(0, yh + r * .6); c.scale(beat, beat); c.translate(0, -yh - r * .6); strokePart(c, P, p, css(e.accent), e.u(4.6), inOutSine(o)); c.restore();
        if (p > 0 && p < 1) { const q = along(P, p); glint(c, q.x, q.y, e.u(34), .9 * Math.sin(p * Math.PI) ** .4, e.accent); }
        c.globalAlpha = 1 - inOutSine(o); mist(c, a, 0, y0, css(e.color), t - 1, { spread: .8, dur: .9, blur: 9, order: g => clamp(Math.abs(g.x + g.w / 2) / (a.w / 2 + 1)) }); subIn(c, s, 0, y1, css(e.color), t - 1.8); c.globalAlpha = 1;
      } };
    },
  },
  // ───────────────────────── altyazı / söz
  {
    id: 'soz-fisiltisi', name: 'Söz Fısıltısı', category: 'altyazı-söz', description: 'Yemin ve şiir satırları kelime kelime fısıltı gibi belirir; büyük tırnak işareti.',
    defaultFont: 'cormorant-italic', subFont: 'montserrat', inDur: 2.8, outDur: .9, exit: 'fade', defaults: { duration: 6 },
    build(e) {
      const q = e.fit('“', { max: 210 / e.size, font: e.F2 && e.F }), a = e.fit(e.text.replace(/^["“”]|["“”]$/g, ''), { max: 72, maxLines: 7, lead: 1.28, maxW: e.safe.w * (e.portrait ? .96 : .74), maxH: e.safe.h * .66 }), s = e.cap(e.sub, { max: 24, track: .3 }), { tops: [yq, y0, y1], h } = stack([[q, e.u(34)], [a, e.u(44)], [s]]), W = a.words, n = Math.max(1, W.length - 1);
      return { bounds: centred(wide(a, s), h), draw(c, { t }) {
        const p = seg(t, 0, 1, outCubic); q.draw(c, 0, yq + (1 - p) * e.u(14), css(e.accent), { a: p });
        for (const w of W) { const r = seg(t, .3 + w.gs[0].word / (n + 1) * 1.5, .9, outCubic); for (const g of w.gs) a.drawGlyph(c, g, 0, y0, css(e.color), { a: r, blur: (1 - r) * e.u(6), dy: (1 - r) * e.u(9) }); }
        subIn(c, s, 0, y1, css(e.soft), t - 1.9);
      } };
    },
  },
  {
    id: 'alinti-satir', name: 'Satır Satır Alıntı', category: 'altyazı-söz', description: 'Sola yaslı alıntı; satırlar sırayla yükselir, yanındaki ince çizgi metinle uzar.',
    defaultFont: 'instrument-italic', subFont: 'montserrat', inDur: 2.2, outDur: .9, exit: 'reverse', defaults: { duration: 6, position: 'left' },
    build(e) {
      const g = e.u(44), a = e.fit(e.text, { max: 80, maxLines: 7, minLines: e.text.length > 34 ? 2 : 1, align: 'left', lead: 1.24, maxW: Math.min(e.safe.w, e.u(1150)) - g, maxH: e.safe.h * .7 }), s = e.cap(e.sub ? '— ' + e.sub : '', { max: 24, align: 'left', track: .2 }), { tops: [y0, y1], h } = stack([[a, e.u(40)], [s]]), n = a.lines.length;
      return { bounds: { x: 0, y: 0, w: g + wide(a, s), h }, draw(c, { t }) { lineV(c, e.u(1.5), 0, h * seg(t, 0, 1.7, inOutCubic), css(e.accent), e.u(3.6)); maskUp(c, a, g, y0, css(e.color), t - .25, { gap: Math.min(.2, 1 / n), dur: 1 }); subIn(c, s, g, y1, css(e.soft), t - 1.3, { spread: 0 }); } };
    },
  },
  {
    id: 'vurgulu-altyazi', name: 'Vurgulu Altyazı', category: 'altyazı-söz', description: 'Konuşma altyazısı; okunan kelime sırayla renkli vurgulanır.',
    defaultFont: 'montserrat-bold', subFont: 'montserrat', inDur: .35, outDur: .3, exit: 'fade', push: 0, shadow: 1.4, defaults: { duration: 3.5, position: 'bottom', accent: '#FFCF70', color: '#FFFFFF' },
    build(e) {
      const a = e.fit(e.text, { max: e.portrait ? 62 : 52, maxLines: e.portrait ? 5 : 3, lead: 1.34, maxW: e.safe.w * (e.portrait ? .96 : .76) }), s = e.cap(e.sub, { max: 24, track: .14 }), { tops: [y0, y1], h } = stack([[a, e.u(24)], [s]]), W = a.words, len = W.map(w => w.str.length + 2), tot = len.reduce((p, q) => p + q, 0); let z = 0; const st = len.map(l => { const v = z / tot; z += l; return v; });
      return { bounds: centred(wide(a, s), h), draw(c, { t, T, D }) {
        const k = clamp((T - .2) / Math.max(.3, D - .8)), al = seg(t, 0, .3); c.globalAlpha = al;
        W.forEach((w, i) => { const on = clamp((k - st[i]) * tot / 2.2), off = i < W.length - 1 ? clamp((k - st[i + 1]) * tot / 2.2) : 0, v = on * (1 - off); for (const g of w.gs) { if (v < 1) a.drawGlyph(c, g, 0, y0, css(e.color), { a: 1 }); if (v > 0) a.drawGlyph(c, g, 0, y0, css(e.accent), { a: v, dy: 0 }); } }); if (!s.empty) s.draw(c, 0, y1, css(e.color)); c.globalAlpha = 1;
      } };
    },
  },
  {
    id: 'yumusak-serit', name: 'Yumuşak Şerit', category: 'altyazı-söz', description: 'Kenarları eriyen koyu şerit üzerinde sakin altyazı; parlak sahnede bile okunur.',
    defaultFont: 'jost', subFont: 'cormorant-italic', inDur: .8, outDur: .6, exit: 'fade', push: 0, shadow: .5, defaults: { duration: 4, position: 'bottom' },
    build(e) {
      const a = e.fit(e.text, { max: 50, maxLines: e.portrait ? 5 : 3, lead: 1.36, maxW: e.safe.w * (e.portrait ? .84 : .72) }), s = e.cap(e.sub, { max: 38, track: .01, upper: false }), { tops: [y0, y1], h: th } = stack([[a, e.u(22)], [s]]), py = e.u(46), W = Math.min(e.safe.w * 1.12, wide(a, s) + e.u(480)), H = th + 2 * py;
      const g = e.tmp('strip', W, H), lg = g.createLinearGradient(0, 0, W, 0); for (const [p, v] of Array.from({ length: 25 }, (_, i) => [i / 24, .62 * inOutSine(clamp(Math.min(i, 24 - i) / 8))])) lg.addColorStop(p, `rgba(28,22,24,${v})`); g.fillStyle = lg; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'destination-in'; const v = g.createLinearGradient(0, 0, 0, H); v.addColorStop(0, 'rgba(0,0,0,0)'); for (let i = 1; i < 24; i++) v.addColorStop(i / 24, `rgba(0,0,0,${inOutSine(clamp(Math.min(i, 24 - i) / 8))})`); v.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = v; g.fillRect(0, 0, W, H); const img = g.canvas;
      return { bounds: centred(Math.min(W, e.safe.w), H), draw(c, { t }) { const p = seg(t, 0, .7, outCubic); c.globalAlpha = p; const w = W * (.8 + .2 * p); c.drawImage(img, -w / 2, 0, w, H); c.globalAlpha = 1; a.draw(c, 0, py + y0 + (1 - seg(t, .12, .7)) * e.u(10), css(e.color), { a: seg(t, .12, .6) }); if (!s.empty) s.draw(c, 0, py + y1, css(e.soft), { a: seg(t, .3, .5) }); } };
    },
  },
];
