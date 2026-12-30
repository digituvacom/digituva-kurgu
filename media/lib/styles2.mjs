// More title styles; same contract as styles.mjs.
import { clamp, css, ease, lerp, lum, mix, rng, seg } from './util.mjs';
import { foil, glint, strokePart } from './ornament.mjs';
import { centred, clip, maskUp, mist, parseDate, sheen, splitNames, stack, subIn, wide } from './styles.mjs';

const { outCubic, outQuint, inOutCubic, inOutQuint, outBack, spring } = ease;
const TAU = Math.PI * 2, dark = c => lum(c) > .62 ? '#2A2024' : '#FFFFFF';
/** Rectangle whose corners are cut inwards, drawn as one line. */
const ticket = (x, y, w, h, k) => [[x + w / 2, y], [x + w - k, y], [x + w - k, y + k], [x + w, y + k], [x + w, y + h - k], [x + w - k, y + h - k], [x + w - k, y + h], [x + k, y + h], [x + k, y + h - k], [x, y + h - k], [x, y + k], [x + k, y + k], [x + k, y], [x + w / 2, y]];

export const MORE = [
  {
    id: 'davetiye', name: 'Davetiye', category: 'çift isimleri', description: 'Çift çizgili davetiye kartı çizilir, isimler altın ışıltıyla ortada belirir.',
    defaultFont: 'cormorant', subFont: 'montserrat', inDur: 2.4, outDur: .8, exit: 'reverse', defaults: { duration: 6, accent: '#E3BE78' },
    build(e) {
      const px = e.u(110), py = e.u(84), a = e.fit(e.text, { max: 118, maxLines: 3, lead: 1.08, maxW: e.safe.w - 2 * px, maxH: e.safe.h * .5 }), s = e.cap(e.sub, { max: 27, maxW: Math.min(e.safe.w - 2 * px, e.u(900)) }), { tops: [y0, y1], h } = stack([[a, e.u(44)], [s]]);
      const W = Math.max(wide(a, s) + 2 * px, e.u(420)), H = h + 2 * py, g = e.u(13), A = ticket(-W / 2, 0, W, H, e.u(30)), B = ticket(-W / 2 + g, g, W - 2 * g, H - 2 * g, e.u(30)), gold = css(e.accent);
      return { bounds: centred(W, H), draw(c, { t }) {
        strokePart(c, A, seg(t, 0, 1.5, inOutCubic), gold, e.u(3.4)); strokePart(c, B, seg(t, .2, 1.5, inOutCubic), gold, e.u(1.5));
        mist(c, a, 0, py + y0, css(e.color), t - .6, { dur: .8, spread: .8, blur: 6 }); sheen(e, c, a, 0, py + y0, seg(t, 1.5, 1.4, v => v), .7); subIn(c, s, 0, py + y1, css(e.soft), t - 1.3);
      } };
    },
  },
  {
    id: 'kalp-monogram', name: 'Kalp Monogram', category: 'çift isimleri', description: 'İnce bir kalp çizilir, baş harfler içinde buluşur, isimler altında açılır.',
    defaultFont: 'playfair-italic', subFont: 'montserrat', inDur: 2.4, outDur: .8, exit: 'reverse', defaults: { duration: 6, accent: '#F0A9AE' },
    build(e) {
      const parts = splitNames(e.text), ini = parts.map(p => Array.from(p)[0] || '').join(parts.length > 1 ? ' & ' : ''), R = e.u(e.portrait ? 190 : 160), m = e.fit(ini, { max: 88, maxW: R * 1.35 }), a = e.fit(e.text, { max: 84, maxLines: 2, maxH: e.safe.h * .26 }), s = e.cap(e.sub, { max: 25 }), { tops: [, y1, y2], h } = stack([[R * 1.85, e.u(34)], [a, e.u(28)], [s]]);
      const P = []; { const q = (p0, p1, p2, p3) => { for (let i = 0; i <= 40; i++) { const u = i / 40, v = 1 - u; P.push([0, 1].map(k => v ** 3 * p0[k] + 3 * v * v * u * p1[k] + 3 * v * u * u * p2[k] + u ** 3 * p3[k])); } }, S = (x, y) => [x * R, (y + .82) * R]; q(S(0, .9), S(-1.5, -.1), S(-.8, -1.1), S(0, -.35)); q(S(0, -.35), S(.8, -1.1), S(1.5, -.1), S(0, .9)); }
      return { bounds: centred(Math.max(R * 2, wide(a, s)), h), draw(c, { t, T }) {
        const beat = 1 + .02 * Math.max(0, Math.sin(T * 3.4)) ** 6; c.save(); c.translate(0, R * .85); c.scale(beat, beat); c.translate(0, -R * .85); strokePart(c, P, seg(t, 0, 1.6, inOutCubic), css(e.accent), e.u(4.5)); c.restore();
        m.draw(c, 0, R * .74 - m.h / 2, css(e.color), { a: seg(t, .9, .8) }); maskUp(c, a, 0, y1, css(e.color), t - 1.1, { dur: .9 }); subIn(c, s, 0, y2, css(e.soft), t - 1.5);
      } };
    },
  },
  {
    id: 'takvim-yapragi', name: 'Takvim Yaprağı', category: 'tarih/mekân', description: 'Duvar takvimi yaprağı düşer; ay, gün ve yıl kartın üstünde. Metne “12 Eylül 2026” yazın.',
    defaultFont: 'dm-serif', subFont: 'montserrat-bold', inDur: 1.5, outDur: .6, exit: 'reverse', push: 0, shadow: 1.2, defaults: { duration: 5, accent: '#C8505A', color: '#FFFFFF' },
    build(e) {
      const d = parseDate(e.text), top = e.cap(d ? d.m : 'Tarih', { max: 34, track: .16, maxW: e.u(330), maxLines: 1 }), big = e.fit(d ? d.d : e.text, { max: d ? 230 : 74, maxLines: 4, maxW: e.u(d ? 330 : 620), maxH: e.u(330) }), yr = e.cap(d ? d.y : '', { max: 30, track: .3 }), s = e.cap(e.sub, { max: 27 });
      const band = e.u(82) + (top.lines.length - 1) * top.leadPx, pad = e.u(48), W = Math.max(e.u(380), wide(big, top) + 2 * pad), { tops: [b0, b1], h: bh } = stack([[big, e.u(32)], [yr]]), H = band + bh + 2 * pad, y1 = H + e.u(44), ink = '#2A2226', r = e.u(20);
      return { bounds: centred(wide(W, s), s.empty ? H : y1 + s.h), draw(c, { t }) {
        const p = seg(t, 0, 1, outBack), al = seg(t, 0, .25); c.save(); c.globalAlpha = al; c.transform(1, 0, 0, Math.max(.02, p), 0, 0); c.beginPath(); c.roundRect(-W / 2, 0, W, H, r); c.save(); c.clip(); c.fillStyle = css(e.color); c.fillRect(-W / 2, 0, W, H); c.fillStyle = css(e.accent); c.fillRect(-W / 2, 0, W, band); c.restore();
        top.draw(c, 0, (band - top.h) / 2, css(dark(e.accent))); const f = seg(t, .35, .7, outCubic); big.draw(c, 0, band + pad + b0 + (1 - f) * e.u(26), css(ink), { a: f }); yr.empty || yr.draw(c, 0, band + pad + b1, css(e.accent), { a: seg(t, .6, .5) });
        c.fillStyle = 'rgba(30,20,24,.35)'; for (const x of [-.28, .28]) { c.beginPath(); c.arc(x * W, e.u(15), e.u(7), 0, TAU); c.fill(); } c.restore(); subIn(c, s, 0, y1, css(e.color), t - .8);
      } };
    },
  },
  {
    id: 'tarih-kutulari', name: 'Tarih Kutuları', category: 'tarih/mekân', description: 'Gün, ay ve yıl üç ayrı kutuda sırayla açılır. Tarih değilse kelimeler kutulanır.',
    defaultFont: 'bebas-neue', subFont: 'montserrat', inDur: 1.4, outDur: .6, exit: 'reverse', push: 0, defaults: { duration: 4.5, accent: '#E9C98F' },
    build(e) {
      const d = parseDate(e.text), words = d ? [d.d, d.m, d.y] : e.text.split(/\s+/).filter(Boolean), col = e.portrait || words.length > 4, gap = e.u(18), s = e.cap(e.sub, { max: 28 }), px = e.u(38);
      const max = col ? Math.min(96, 560 / Math.max(1, words.length)) : 104, bs = words.slice(0, 7).map((w, i) => e.fit(i === 6 && words.length > 7 ? words.slice(6).join(' ') : w, { max, maxW: col ? e.safe.w * .8 : (e.safe.w - gap * words.length) / Math.max(1, words.length) - 2 * px })), H = Math.max(...bs.map(b => b.capH || 0)) + e.u(62);
      const ws = bs.map(b => b.w + 2 * px), total = col ? Math.max(1, ...ws) : ws.reduce((p, w) => p + w, 0) + gap * Math.max(0, ws.length - 1), h = col ? bs.length * (H + gap) - gap : H; let x = -total / 2;
      const cells = bs.map((b, i) => { const w = col ? total : ws[i], cell = { b, w, x: col ? -total / 2 : x, y: col ? i * (H + gap) : 0 }; x += w + gap; return cell; }), y1 = h + e.u(40);
      return { bounds: centred(wide(total, s), s.empty ? h : y1 + s.h), draw(c, { t }) {
        cells.forEach(({ b, w, x: X, y }, i) => { const p = seg(t, i * .14, .7, outQuint), full = i === 1 && cells.length === 3; if (p <= 0) return; clip(c, X, y + H * (1 - p) / 2, w, H * p, () => { c.fillStyle = full ? css(e.accent) : 'rgba(20,14,18,.42)'; c.fillRect(X, y, w, H); if (!full) { c.strokeStyle = css(e.accent, .9); c.lineWidth = e.u(4); c.strokeRect(X, y, w, H); } b.draw(c, X + w / 2, y + (H - b.capH) / 2 + b.capH - b.asc + (1 - seg(t, i * .14 + .15, .7)) * H * .6, css(full ? dark(e.accent) : e.color)); }); });
        subIn(c, s, 0, y1, css(e.soft), t - .8);
      } };
    },
  },
  {
    id: 'kina-motifi', name: 'Kına Motifi', category: 'bölüm başlığı', description: 'Yazının arkasında kına desenli altın bir gül açılır ve usulca döner.',
    defaultFont: 'cinzel-decorative', subFont: 'montserrat', inDur: 2.2, outDur: .8, exit: 'reverse', defaults: { duration: 5.5, accent: '#E6B15A', color: '#FFF6E6' },
    build(e) {
      const R = Math.min(e.safe.w / 2, e.u(330)) * Math.min(1, .6 + e.size * .4), a = e.fit(e.text, { max: 92, maxLines: 3, lead: 1.14, maxH: R * 1.2 }), s = e.cap(e.sub, { max: 27 }), { tops: [y0, y1], h } = stack([[a, e.u(34)], [s]]), H = Math.max(h, R * 2), oy = (H - h) / 2, gold = css(e.accent, .62);
      const petal = (c, n, r0, r1, wd, p, lw) => { c.lineWidth = lw; for (let i = 0; i < n; i++) { const q = clamp(p * 1.6 - i / n * .6); if (q <= 0) continue; const an = i / n * TAU, L = lerp(r0, r1, outCubic(q)), w = wd * q; c.save(); c.rotate(an); c.beginPath(); c.moveTo(r0, 0); c.bezierCurveTo(lerp(r0, L, .35), -w, lerp(r0, L, .8), -w * .8, L, 0); c.bezierCurveTo(lerp(r0, L, .8), w * .8, lerp(r0, L, .35), w, r0, 0); c.stroke(); c.restore(); } };
      return { bounds: centred(wide(a, s, R * 2), H), draw(c, { t, T }) {
        c.save(); c.translate(0, H / 2); c.rotate(T * .035); c.strokeStyle = gold; c.fillStyle = gold;
        petal(c, 12, R * .3, R * .66, R * .1, seg(t, .1, 1.3), e.u(2.6)); petal(c, 24, R * .66, R * .93, R * .055, seg(t, .5, 1.4), e.u(2)); petal(c, 12, R * .1, R * .3, R * .06, seg(t, 0, 1), e.u(2));
        for (const [r, n, k, d] of [[.68, 48, 2.4, .5], [.97, 36, 3.4, 1]]) for (let i = 0; i < n; i++) { const q = seg(t, d + i / n * .5, .3); if (q > 0) { c.beginPath(); c.arc(Math.cos(i / n * TAU) * R * r, Math.sin(i / n * TAU) * R * r, e.u(k) * q, 0, TAU); c.fill(); } } c.restore();
        mist(c, a, 0, oy + y0, css(e.color), t - .5, { blur: 5, spread: .7 }); subIn(c, s, 0, oy + y1, css(e.soft), t - 1.2);
      } };
    },
  },
  {
    id: 'altin-tozu-yazi', name: 'Altın Tozundan', category: 'sinematik', description: 'Uçuşan altın zerreleri toplanır, yazıya dönüşür; sonda yeniden dağılır.',
    defaultFont: 'cinzel', subFont: 'montserrat', inDur: 2.2, outDur: 1.2, exit: 'reverse', defaults: { duration: 6, accent: '#EFC777', color: '#FFF3D6' },
    build(e) {
      const a = e.fit(e.text, { max: 112, maxLines: 3, lead: 1.14, track: .04, maxH: e.safe.h * .6 }), s = e.cap(e.sub, { max: 28 }), { tops: [y0, y1], h } = stack([[a, e.u(42)], [s]]), r = rng(11), G = a.glyphs, W = Math.max(1, a.w), gold = foil(e.accent);
      const P = G.length ? Array.from({ length: 260 }, () => { const g = G[r() * G.length | 0], x = g.x + r() * g.w, y = y0 + g.y - r() * a.capH, an = r() * TAU, d = e.u(40 + r() * 170); return { x, y, dx: Math.cos(an) * d + e.u(60), dy: Math.sin(an) * d * .6 - e.u(40), s: e.u(.9 + r() * 2.3), st: (x / W + .5) * .7 + r() * .25, tw: r() * TAU }; }) : [];
      return { bounds: centred(wide(a, s), h), draw(c, { t, T }) {
        for (const p of P) { const q = seg(t, p.st, 1.1, inOutCubic); const al = Math.sin(Math.PI * clamp(q * .92 + .04)) * (.65 + .35 * Math.sin(T * 9 + p.tw)); if (al <= .02 || q <= 0) continue; c.globalAlpha = al; c.fillStyle = css(mix(e.accent, '#ffffff', .35)); c.beginPath(); c.arc(p.x + p.dx * (1 - q), p.y + p.dy * (1 - q), p.s, 0, TAU); c.fill(); } c.globalAlpha = 1;
        mist(c, a, 0, y0, gold, t - .55, { order: g => clamp(g.x / W + .5), spread: .8, dur: .9, blur: 7 }); sheen(e, c, a, 0, y0, clamp((T - 2.4) / 1.6), .8); subIn(c, s, 0, y1, css(e.color), t - 1.4);
      } };
    },
  },
  {
    id: 'fosforlu-kalem', name: 'Fosforlu Kalem', category: 'reels', description: 'Satırların arkasından fosforlu kalem geçer; yazı renkli şeridin üstünde kalır.',
    defaultFont: 'montserrat-bold', subFont: 'montserrat', inDur: 1.2, outDur: .4, exit: 'reverse', push: 0, shadow: .4, defaults: { duration: 4, accent: '#FFE14A', color: '#FFFFFF' },
    build(e) {
      const px = e.u(22), a = e.fit(e.text, { max: 82, maxLines: e.portrait ? 6 : 3, lead: 1.42, maxW: e.safe.w - 2 * px, maxH: e.safe.h * .7 }), s = e.cap(e.sub, { max: 28, track: .1 }), { tops: [y0, y1], h } = stack([[a, e.u(44)], [s]]), pen = css(e.accent), ink = css(dark(e.accent)), H = a.capH * 1.5;
      return { bounds: centred(wide(a, s) + 2 * px, h + e.u(20)), draw(c, { t }) {
        a.lines.forEach((l, i) => { const p = seg(t, .15 + i * .16, .55, inOutCubic), cy = y0 + l.y - a.capH / 2, w = l.inkW + 2 * px, x = -w / 2; a.drawLine(c, i, 0, y0, css(e.color), { a: seg(t, i * .16, .2) }); if (p <= 0) return;
          const shape = () => { c.beginPath(); c.moveTo(x, cy - H / 2 + e.u(5)); c.lineTo(x + w * p, cy - H / 2 - e.u(3)); c.lineTo(x + w * p + e.u(7) * p, cy + H / 2 - e.u(4)); c.lineTo(x - e.u(5), cy + H / 2 + e.u(3)); c.closePath(); }; shape(); c.fillStyle = pen; c.fill(); c.save(); shape(); c.clip(); a.drawLine(c, i, 0, y0, ink); c.restore(); });
        subIn(c, s, 0, y1, css(e.color), t - .7);
      } };
    },
  },
  {
    id: 'golge-harf', name: 'Katlı Gölge', category: 'reels', description: 'Kalın harflerin arkasında renkli kopyalar kademe kademe açılır; retro ve enerjik.',
    defaultFont: 'anton', subFont: 'montserrat-bold', inDur: 1, outDur: .4, exit: 'reverse', push: .01, defaults: { duration: 4, accent: '#FF5C7A', color: '#FFF7EC' },
    build(e) {
      const N = 5, st = e.u(9), a = e.fit(e.text, { max: 190, maxLines: 4, lead: 1.16, upper: true, maxW: e.safe.w - 2 * N * st, maxH: e.safe.h * .62 }), s = e.cap(e.sub, { max: 32, track: .12 }), { tops: [y0, y1], h } = stack([[a, e.u(70)], [s]]), cols = Array.from({ length: N }, (_, i) => css(mix(e.accent, '#2b1030', i / N * .75)));
      return { bounds: centred(wide(a, s) + 2 * N * st, h + N * st), draw(c, { t }) {
        const p = seg(t, 0, .5, outBack), q = seg(t, .25, .7, spring); c.save(); c.translate(0, a.h / 2); c.scale(lerp(1.25, 1, p), lerp(1.25, 1, p)); c.translate(0, -a.h / 2); const al = seg(t, 0, .2);
        for (let i = N; i > 0; i--) a.draw(c, i * st * q, y0 + i * st * q, cols[i - 1], { a: al }); a.draw(c, 0, y0, css(e.color), { a: al }); c.restore(); subIn(c, s, 0, y1, css(e.color), t - .5);
      } };
    },
  },
  {
    id: 'konusma-balonu', name: 'Konuşma Balonu', category: 'reels', description: 'Mesaj balonu zıplayarak açılır; önce yazıyor noktaları, sonra metin görünür.',
    defaultFont: 'quicksand', subFont: 'montserrat', inDur: 1.6, outDur: .35, exit: 'fade', push: 0, shadow: .8, defaults: { duration: 4.5, color: '#FFFFFF', accent: '#7A5CF0' },
    build(e) {
      const px = e.u(46), py = e.u(38), a = e.fit(e.text, { max: 58, maxLines: e.portrait ? 7 : 4, lead: 1.32, align: 'left', maxW: Math.min(e.safe.w - 2 * px, e.u(980)), maxH: e.safe.h * .62 }), s = e.cap(e.sub, { max: 24, align: 'left', upper: false, track: .02 }), W = Math.max(e.u(210), a.w + 2 * px), H = a.h + 2 * py, y0 = s.empty ? 0 : s.h + e.u(18), ink = css(dark(e.accent));
      return { bounds: { x: 0, y: 0, w: Math.max(W, s.empty ? 0 : s.w + e.u(20)), h: y0 + H + e.u(26) }, draw(c, { t }) {
        const p = Math.max(.01, seg(t, 0, .6, spring)), g = seg(t, .85, .35, inOutCubic), w = lerp(e.u(170), W, g), h = lerp(e.u(96), H, g), y = y0 + H - h; s.empty || s.draw(c, e.u(16), y - s.h - e.u(18), css(e.color), { a: seg(t, .1, .3) });
        c.save(); c.globalAlpha = seg(t, 0, .12); c.translate(e.u(30), y0 + H); c.scale(p, p); c.translate(-e.u(30), -y0 - H); c.fillStyle = css(e.accent); c.beginPath(); c.roundRect(0, y, w, h, Math.min(e.u(44), h / 2)); c.fill(); c.beginPath(); c.moveTo(e.u(34), y0 + H - e.u(20)); c.quadraticCurveTo(e.u(30), y0 + H + e.u(18), e.u(2), y0 + H + e.u(24)); c.quadraticCurveTo(e.u(62), y0 + H + e.u(24), e.u(86), y0 + H - e.u(6)); c.fill();
        if (g < 1) for (let i = 0; i < 3; i++) { c.globalAlpha = (1 - g) * (.45 + .55 * Math.max(0, Math.sin(t * 9 - i * .9))); c.fillStyle = ink; c.beginPath(); c.arc(e.u(50 + i * 35), y + h / 2, e.u(9), 0, TAU); c.fill(); } c.restore();
        a.draw(c, px, y0 + py, ink, { a: seg(t, 1.05, .3) });
      } };
    },
  },
  {
    id: 'kullanici-adi', name: 'Kullanıcı Adı', category: 'alt bant', description: 'Renkli halka ve hap şeklinde bant; sosyal medya adınız için. Metne “@digituva” yazın.',
    defaultFont: 'montserrat-bold', subFont: 'montserrat', inDur: 1.2, outDur: .6, exit: 'reverse', push: 0, shadow: .8, defaults: { duration: 4.5, position: 'lower-left', accent: '#8E5CF7', color: '#FFFFFF' },
    build(e) {
      const R = e.u(56), px = e.u(34), left = 2 * R + e.u(20), a = e.fit(e.text, { max: 46, maxLines: 2, align: 'left', lead: 1.2, maxW: e.safe.w - left - px }), s = e.cap(e.sub, { max: 21, align: 'left', upper: false, track: .02, maxW: e.safe.w - left - px }), { tops: [y0, y1], h } = stack([[a, e.u(18)], [s]]), H = Math.max(2 * R, h + e.u(44)), W = left + wide(a, s) + px, oy = (H - h) / 2, A = mix(e.accent, '#4FC3F7', .75), ini = e.fit(Array.from(e.text.replace(/^[@\s]+/, ''))[0] || '♥', { max: 54 });
      return { bounds: { x: 0, y: 0, w: W, h: H }, draw(c, { t, T }) {
        const p = seg(t, .25, .8, inOutQuint), q = Math.max(.01, seg(t, 0, .6, outBack)); c.save(); c.beginPath(); c.roundRect(0, 0, Math.max(2 * R, W * p), H, H / 2); c.clip(); c.globalAlpha = seg(t, .2, .2); c.fillStyle = 'rgba(18,14,30,.78)'; c.fillRect(0, 0, W, H); a.draw(c, left + (1 - seg(t, .5, .7)) * -e.u(40), oy + y0, css(e.color), { a: seg(t, .5, .4) }); s.empty || s.draw(c, left, oy + y1, css(mix(A, '#ffffff', .4)), { a: seg(t, .75, .4) }); c.restore();
        c.save(); c.translate(R, H / 2); c.scale(q, q); c.globalAlpha = seg(t, 0, .15); const g = c.createLinearGradient(-R, -R, R, R); g.addColorStop(0, css(A)); g.addColorStop(1, css(e.accent)); c.fillStyle = g; c.beginPath(); c.arc(0, 0, R, 0, TAU); c.fill(); c.rotate(T * .8); c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = e.u(3); c.setLineDash([e.u(24), e.u(12)]); c.beginPath(); c.arc(0, 0, R - e.u(9), 0, TAU); c.stroke(); c.setLineDash([]); c.rotate(-T * .8); ini.draw(c, 0, -ini.capH / 2 + ini.capH - ini.asc, '#fff'); c.restore();
      } };
    },
  },
  {
    id: 'egik-bant', name: 'Eğik Bant', category: 'alt bant', description: 'Eğik kesimli iki bant soldan hızla girer; haber ve tanıtım videoları için.',
    defaultFont: 'oswald', subFont: 'montserrat-bold', inDur: 1, outDur: .5, exit: 'reverse', push: 0, shadow: .7, defaults: { duration: 4.5, position: 'lower-left', accent: '#E8474F', color: '#FFFFFF' },
    build(e) {
      const px = e.u(44), k = .28, a = e.fit(e.text, { max: 66, maxLines: 2, align: 'left', lead: 1.22, upper: true, maxW: e.safe.w - 2.6 * px }), s = e.cap(e.sub, { max: 23, align: 'left', track: .1, maxW: e.safe.w - 3.4 * px }), h1 = a.empty ? 0 : (a.lines.length - 1) * a.leadPx + a.capH + e.u(48), h2 = s.empty ? 0 : (s.lines.length - 1) * s.leadPx + s.capH + e.u(32), w1 = a.w + 2 * px + h1 * k, w2 = s.empty ? 0 : s.w + 2 * px + h2 * k;
      const slab = (c, x, y, w, h, col) => { if (w <= 0) return; c.beginPath(); c.moveTo(x + h * k, y); c.lineTo(x + w, y); c.lineTo(x + w - h * k, y + h); c.lineTo(x, y + h); c.closePath(); c.fillStyle = col; c.fill(); };
      return { bounds: { x: 0, y: 0, w: Math.max(w1, w2 + e.u(26)), h: h1 + h2 + e.u(8) }, draw(c, { t }) {
        const p = seg(t, 0, .6, outQuint), q = seg(t, .18, .6, outQuint); slab(c, 0, 0, w1 * p, h1, css(e.accent)); clip(c, 0, 0, w1 * p, h1, () => a.draw(c, px + h1 * k * .5 - (1 - seg(t, .2, .6, outQuint)) * e.u(90), e.u(24) + a.capH - a.asc, css(dark(e.accent)), { a: seg(t, .2, .3) }));
        if (h2) { const y = h1 + e.u(8), x = e.u(26); slab(c, x, y, w2 * q, h2, css(e.color)); clip(c, x, y, w2 * q, h2, () => s.draw(c, x + px + h2 * k * .5, y + e.u(16) + s.capH - s.asc, css(dark(e.color)), { a: seg(t, .4, .3) })); }
      } };
    },
  },
  {
    id: 'son-perde', name: 'Son Perdesi', category: 'bitiş/teşekkür', description: 'Işıklı ince halka kapanır, yazı ortasında parlar; kısa kapanış kelimeleri için.',
    defaultFont: 'playfair-italic', subFont: 'montserrat', inDur: 2, outDur: 1, exit: 'fade', defaults: { duration: 5.5, accent: '#F2D29B' },
    build(e) {
      const a = e.fit(e.text, { max: 120, maxLines: 3, lead: 1.1, maxW: Math.min(e.safe.w * .8, e.u(860)), maxH: e.safe.h * .4 }), s = e.cap(e.sub, { max: 26, maxW: Math.min(e.safe.w * .74, e.u(760)) }), { tops: [y0, y1], h } = stack([[a, e.u(38)], [s]]), R = Math.min(Math.min(e.safe.w, e.safe.h) / 2, Math.hypot(wide(a, s), h) / 2 + e.u(66)), H = Math.max(h, 2 * R), oy = (H - h) / 2;
      return { bounds: centred(Math.max(2 * R, wide(a, s)), H), draw(c, { t, T }) {
        const p = seg(t, 0, 1.6, inOutCubic); c.save(); c.translate(0, H / 2); c.strokeStyle = css(e.accent); c.lineCap = 'round'; for (const [r, w, d] of [[R, 3, 1], [R - e.u(14), 1.3, -1]]) { c.lineWidth = e.u(w); c.beginPath(); if (p > 0) c.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + d * TAU * Math.min(.9999, p), d < 0); c.stroke(); }
        const an = -Math.PI / 2 + TAU * p + (T > 1.6 ? (T - 1.6) * .5 : 0); glint(c, Math.cos(an) * R, Math.sin(an) * R, e.u(30), .9 * seg(t, .1, .4), css('#fff')); c.restore();
        mist(c, a, 0, oy + y0, css(e.color), t - .6, { blur: 9, spread: .7 }); subIn(c, s, 0, oy + y1, css(e.soft), t - 1.3);
      } };
    },
  },
];
