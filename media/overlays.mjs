// Procedural overlays. Deterministic by seed; every particle completes whole cycles so clips loop without a seam.
import { createCanvas } from '@napi-rs/canvas';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { bleed, ffmpegBin, lightToAlpha, openEncoder } from './lib/encode.mjs';
import { heartPath } from './lib/ornament.mjs';
import { clamp, css, ease, lerp, mix, rng } from './lib/util.mjs';

const TAU = Math.PI * 2, LOOP_MAX = 20;
const cyc = (v, D) => Math.max(1, Math.round(v * D)); // whole cycles closest to v per second
const wrap = v => v - Math.floor(v);
const sprite = (w, h, fn) => { const c = createCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h))); fn(c.getContext('2d'), c.width, c.height); return c; };
const glow = (r, stops) => sprite(r * 2, r * 2, (x, w) => { const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); stops.forEach(([p, c]) => g.addColorStop(p, c)); x.fillStyle = g; x.fillRect(0, 0, w, w); });
const stamp = (x, c, cx, cy, s, a, rot = 0, sy = s) => { if (a <= .003) return; x.globalAlpha = Math.min(1, a); if (rot || s !== sy) { x.save(); x.translate(cx, cy); x.rotate(rot); x.scale(s, sy); x.drawImage(c, -c.width / 2, -c.height / 2); x.restore(); } else { const w = c.width * s, h = c.height * s; x.drawImage(c, cx - w / 2, cy - h / 2, w, h); } };
const blurred = (c, r) => sprite(c.width + r * 5, c.height + r * 5, (x, w, h) => { x.filter = `blur(${r}px)`; x.drawImage(c, (w - c.width) / 2, (h - c.height) / 2); });
const many = (n, r, f) => Array.from({ length: n }, (_, i) => f(r, i));
const area = e => clamp(e.W * e.H / (1920 * 1080) / e.S ** 2, .5, 2.5);
/** +-1 level noise that hides 8-bit banding of soft gradients */
function dither(e) { const r = e.r2, n = 256, c = createCanvas(n, n), x = c.getContext('2d'), id = x.createImageData(n, n); for (let i = 0; i < n * n; i++) { const v = r() * 3 | 0; id.data.set([v, v, v, 255], i * 4); } x.putImageData(id, 0, 0); return (x2, f) => { const ox = Math.floor(wrap(Math.sin(f * 12.9) * 437.5) * n), oy = Math.floor(wrap(Math.sin(f * 78.2) * 437.5) * n); x2.globalCompositeOperation = 'lighter'; x2.globalAlpha = 1; for (let y = -oy; y < e.H; y += n) for (let X = -ox; X < e.W; X += n) x2.drawImage(c, X, y); x2.globalCompositeOperation = 'source-over'; }; }
/** falling particles shared by petals, confetti, snow, hearts */
const fall = (p, t, D, W, H, m, up) => { const u = wrap(p.y + p.k * t / D), y = lerp(-m, H + m, up ? 1 - u : u), x = wrap(p.x + p.dr * Math.sin(TAU * (p.kw * t / D + p.ph)) + 0) * (W + 2 * m) - m; return [x + p.wx * Math.sin(TAU * (p.kw2 * t / D + p.ph2)), y, u]; };
const faller = (e, v, sway) => r => ({ x: r(), y: r(), k: cyc(v * (.7 + r() * .6), e.D), kw: cyc(.08 + r() * .08, e.D), kw2: cyc(.16 + r() * .16, e.D), ph: r(), ph2: r(), dr: .03 + r() * .03, wx: sway * (.4 + r()), z: r(), rot: r() * TAU, kr: cyc(.1 + r() * .22, e.D) * (r() < .5 ? -1 : 1), kf: cyc(.22 + r() * .4, e.D), pf: r(), c: r() });

const DEF = [
  { id: 'altin-bokeh', name: 'Altın Bokeh', blend: 'screen', category: 'ışık', description: 'Yavaşça süzülen sıcak, yumuşak ışık daireleri.', build(e) {
    const cols = ['#ffd38a', '#ffb45e', '#fff0cf', '#ff9f6b'], R = 120 * e.S, sp = cols.map(c => sprite(R * 2, R * 2, (x, w) => { const g = x.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); g.addColorStop(0, css(c, .42)); g.addColorStop(.78, css(c, .5)); g.addColorStop(.9, css(c, .82)); g.addColorStop(.955, css(c, .3)); g.addColorStop(1, css(c, 0)); x.fillStyle = g; x.fillRect(0, 0, w, w); }));
    const P = many(Math.round(38 * area(e)), e.r, r => ({ x: r(), y: r(), s: .14 + r() ** 2.2 * .95, k: cyc(.012 + r() * .02, e.D), dx: (r() - .5) * .07, ph: r(), kt: cyc(.09 + r() * .16, e.D), c: r() * 4 | 0, a: .22 + r() * .5 })); const dt = dither(e);
    return (x, t, f) => { x.globalCompositeOperation = 'lighter'; for (const p of P) { const u = wrap(p.y - p.k * t / e.D), edge = Math.sin(Math.PI * u) ** .5; stamp(x, sp[p.c], wrap(p.x) * e.W + p.dx * e.W * Math.sin(TAU * (t / e.D + p.ph)), lerp(-R, e.H + R, u), p.s, p.a * edge * (.6 + .4 * Math.sin(TAU * (p.kt * t / e.D + p.ph))) * (1.05 - .5 * p.s)); } dt(x, f); };
  } },
  { id: 'isik-sizmasi', name: 'Işık Sızması', blend: 'screen', category: 'ışık', description: 'Kenardan giren turuncu-pembe analog ışık sızmaları.', build(e) {
    const M = Math.max(e.W, e.H), q = 1 / 8, w = Math.ceil(e.W * q), h = Math.ceil(e.H * q), low = createCanvas(w, h), lx = low.getContext('2d'), cols = ['#ff7a2f', '#ff4d5e', '#ffb14a', '#ff8f6b', '#d9477f'];
    const P = many(8, e.r, (r, i) => ({ side: i % 4, u: r(), s: .3 + r() * .38, c: cols[i % 5], ph: r(), ph2: r(), a: .45 + r() * .45, k: cyc(.09 + r() * .09, e.D) })), dt = dither(e);
    return (x, t, f) => { lx.globalCompositeOperation = 'source-over'; lx.globalAlpha = 1; lx.fillStyle = '#000'; lx.fillRect(0, 0, w, h); lx.globalCompositeOperation = 'lighter'; for (const p of P) { const a = p.a * Math.max(0, .5 + .5 * Math.sin(TAU * (p.k * t / e.D + p.ph))) ** 1.8, z = p.u + .18 * Math.sin(TAU * (t / e.D + p.ph2)), [cx, cy] = [[-.04, z], [1.04, z], [z, -.06], [z, 1.06]][p.side], R = p.s * M * q; lx.save(); lx.translate(cx * w, cy * h); lx.scale(p.side < 2 ? .8 : 1.5, p.side < 2 ? 1.5 : .7); const g = lx.createRadialGradient(0, 0, 0, 0, 0, R); for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, css(p.c, a * (.5 + .5 * Math.cos(Math.PI * i / 8)) ** 1.4)); lx.fillStyle = g; lx.fillRect(-R, -R, 2 * R, 2 * R); lx.restore(); } x.globalAlpha = 1; x.imageSmoothingQuality = 'high'; x.drawImage(low, 0, 0, e.W, e.H); dt(x, f); };
  } },
  { id: 'isik-huzmesi', name: 'Işık Huzmesi', blend: 'screen', category: 'ışık', description: 'Üst köşeden süzülen güneş ışınları.', build(e) {
    const q = 1 / 6, w = Math.ceil(e.W * q), h = Math.ceil(e.H * q), low = createCanvas(w, h), lx = low.getContext('2d'), soft = createCanvas(w, h), sx = soft.getContext('2d'), L = Math.hypot(w, h) * 1.15, dt = dither(e);
    const P = many(15, e.r, (r, i) => ({ a: lerp(.12, 1.5, (i + r() * .8) / 15), w: .02 + r() * .055, ph: r(), k: cyc(.06 + r() * .1, e.D), al: .3 + r() * .5 }));
    return (x, t, f) => { lx.globalCompositeOperation = 'source-over'; lx.fillStyle = '#000'; lx.globalAlpha = 1; lx.fillRect(0, 0, w, h); lx.globalCompositeOperation = 'lighter'; const ox = w * .96, oy = -h * .08; for (const p of P) { const al = p.al * (.55 + .45 * Math.sin(TAU * (p.k * t / e.D + p.ph))), an = Math.PI - p.a + .03 * Math.sin(TAU * (t / e.D + p.ph)), g = lx.createRadialGradient(ox, oy, 0, ox, oy, L); g.addColorStop(0, css('#ffe6b0', al)); g.addColorStop(.45, css('#ffcf86', al * .5)); g.addColorStop(1, css('#ffb765', 0)); lx.fillStyle = g; lx.beginPath(); lx.moveTo(ox, oy); lx.lineTo(ox + Math.cos(an - p.w) * L, oy + Math.sin(an - p.w) * L); lx.lineTo(ox + Math.cos(an + p.w) * L, oy + Math.sin(an + p.w) * L); lx.fill(); } sx.globalCompositeOperation = 'copy'; sx.filter = `blur(${(9 * e.S * q * 2).toFixed(2)}px)`; sx.drawImage(low, 0, 0); sx.filter = 'none'; x.globalAlpha = 1; x.imageSmoothingQuality = 'high'; x.drawImage(soft, 0, 0, e.W, e.H); dt(x, f); };
  } },
  { id: 'altin-tozu', name: 'Altın Tozu', blend: 'screen', category: 'parçacık', description: 'Havada uçuşan ince altın toz zerreleri.', build(e) {
    const sp = [glow(9 * e.S, [[0, 'rgba(255,248,220,1)'], [.28, 'rgba(255,208,120,.85)'], [1, 'rgba(255,170,70,0)']]), glow(26 * e.S, [[0, 'rgba(255,214,140,.5)'], [.5, 'rgba(255,190,100,.28)'], [1, 'rgba(255,170,70,0)']])];
    const P = many(Math.round(330 * area(e)), e.r, r => ({ x: r(), y: r(), z: r(), k: cyc(.015 + r() * .035, e.D), ax: .01 + r() * .03, kx: cyc(.05 + r() * .1, e.D), ph: r(), kt: cyc(.3 + r() * .9, e.D), pt: r(), a: .35 + r() * .65 }));
    return (x, t) => { x.globalCompositeOperation = 'lighter'; for (const p of P) { const u = wrap(p.y - p.k * t / e.D), tw = .5 + .5 * Math.sin(TAU * (p.kt * t / e.D + p.pt)), big = p.z > .93; stamp(x, sp[big ? 1 : 0], (p.x + p.ax * Math.sin(TAU * (p.kx * t / e.D + p.ph))) * e.W, lerp(-30 * e.S, e.H + 30 * e.S, u), big ? .6 + p.z * .8 : .3 + p.z * .85, p.a * (.18 + .82 * tw ** 3)); } };
  } },
  { id: 'isiltilar', name: 'Işıltılar', blend: 'screen', category: 'parçacık', description: 'Yıldız uçlu, kısa ömürlü zarif parıltılar.', build(e) {
    const R = 64 * e.S, star = sprite(R * 2, R * 2, (x, w) => { const c = w / 2, g = x.createRadialGradient(c, c, 0, c, c, c * .55); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.12, 'rgba(255,240,205,.75)'); g.addColorStop(1, 'rgba(255,205,130,0)'); x.fillStyle = g; x.fillRect(0, 0, w, w); x.fillStyle = 'rgba(255,250,235,.95)'; for (const [a, b] of [[c * .98, c * .035], [c * .035, c * .98]]) { x.beginPath(); x.moveTo(c - a, c); x.quadraticCurveTo(c, c, c, c - b); x.quadraticCurveTo(c, c, c + a, c); x.quadraticCurveTo(c, c, c, c + b); x.quadraticCurveTo(c, c, c - a, c); x.fill(); x.fillRect(c - a * .6, c - Math.min(b, 1), a * 1.2, Math.min(b, 1) * 2); } });
    const P = many(Math.round(60 * area(e)), e.r, r => ({ k: cyc(.22 + r() * .26, e.D), ph: r(), s: .22 + r() ** 2 * .9, seed: r() * 1e3 }));
    return (x, t) => { x.globalCompositeOperation = 'lighter'; for (const p of P) { const v = p.k * t / e.D + p.ph, i = Math.floor(v) % p.k, u = v - Math.floor(v), life = clamp(u / .38), a = Math.sin(Math.PI * life) ** 2; if (life >= 1) continue; const h = n => wrap(Math.sin(p.seed + i * 17.13 + n * 91.7) * 43758.54); stamp(x, star, h(1) * e.W, h(2) * e.H, p.s * (.45 + .55 * a), a, (h(3) - .5) * .35 + life * .2); } };
  } },
  { id: 'peri-isiklari', name: 'Peri Işıkları', blend: 'screen', category: 'ışık', description: 'Üst kenarda sarkan, usulca göz kırpan ışık dizileri.', build(e) {
    const g1 = glow(60 * e.S, [[0, 'rgba(255,244,214,1)'], [.09, 'rgba(255,226,160,.95)'], [.2, 'rgba(255,184,96,.42)'], [1, 'rgba(255,150,60,0)']]), L = many(e.H > e.W ? 4 : 3, e.r, (r, i) => ({ y: (.02 + i * .075) * e.H, d: (.1 + r() * .07) * Math.min(e.H, e.W), n: 2 + (i + (r() * 2 | 0)) % 2, off: r(), ph: r() })), B = [];
    for (const l of L) { const cnt = Math.round(e.W / (62 * e.S)); for (let i = 0; i <= cnt; i++) { const u = i / cnt * l.n + l.off, s = wrap(u); B.push({ x: i / cnt, y: l.y + l.d * 4 * s * (1 - s), ph: e.r(), k: cyc(.18 + e.r() * .5, e.D), s: .55 + e.r() * .4, l }); } }
    return (x, t) => { x.globalCompositeOperation = 'lighter'; for (const b of B) stamp(x, g1, b.x * e.W, b.y + 5 * e.S * Math.sin(TAU * (cyc(.12, e.D) * t / e.D + b.x + b.l.ph)), b.s, .35 + .65 * (.5 + .5 * Math.sin(TAU * (b.k * t / e.D + b.ph))) ** 1.6); };
  } },
  { id: 'kar', name: 'Kar', blend: 'screen', category: 'parçacık', description: 'Derinlikli, yumuşak ve sakin kar yağışı.', build(e) {
    const sp = [glow(10 * e.S, [[0, 'rgba(255,255,255,1)'], [.45, 'rgba(255,255,255,.8)'], [1, 'rgba(255,255,255,0)']]), glow(40 * e.S, [[0, 'rgba(255,255,255,.42)'], [.6, 'rgba(255,255,255,.26)'], [1, 'rgba(255,255,255,0)']])], P = many(Math.round(300 * area(e)), e.r, (r, i) => { const z = r(); return { ...faller(e, .07 + z * .13, (10 + z * 34) * e.S)(r), z }; });
    return (x, t) => { x.globalCompositeOperation = 'lighter'; for (const p of P) { const [cx, cy] = fall(p, t, e.D, e.W, e.H, 45 * e.S), big = p.z > .94; stamp(x, sp[big ? 1 : 0], cx, cy, big ? .5 + p.c * .7 : .22 + p.z * .8, big ? .8 : .45 + p.z * .5); } };
  } },
  { id: 'gul-yapraklari', name: 'Gül Yaprakları', blend: 'normal', category: 'parçacık', description: 'Dönerek düşen pembe ve krem gül yaprakları.', build(e) {
    const mk = (a, b, c) => sprite(92 * e.S, 100 * e.S, (x, w, h) => { x.translate(w / 2, h * .94); const p = () => { x.beginPath(); x.moveTo(0, 0); x.bezierCurveTo(-w * .5, -h * .2, -w * .56, -h * .78, -w * .16, -h * .86); x.quadraticCurveTo(0, -h * .76, w * .13, -h * .87); x.bezierCurveTo(w * .54, -h * .78, w * .46, -h * .2, 0, 0); x.closePath(); }; const g = x.createLinearGradient(-w * .3, -h * .8, w * .3, 0); g.addColorStop(0, a); g.addColorStop(.55, b); g.addColorStop(1, c); p(); x.fillStyle = g; x.fill(); x.clip(); x.strokeStyle = 'rgba(255,255,255,.2)'; x.lineWidth = 1.6 * e.S; for (let i = -3; i <= 3; i++) { x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(i * w * .1, -h * .4, i * w * .15, -h * .9); x.stroke(); } const s = x.createRadialGradient(w * .16, -h * .5, 0, w * .16, -h * .5, w * .55); s.addColorStop(0, 'rgba(90,20,35,.2)'); s.addColorStop(1, 'rgba(90,20,35,0)'); x.fillStyle = s; x.fillRect(-w, -h, 2 * w, 2 * h); });
    const base = [mk('#f8cfd0', '#ec9fa8', '#c9647a'), mk('#fbe6dd', '#f4c9bd', '#dc9a92'), mk('#f2a9b4', '#d95f78', '#a83a55')], far = base.map(c => blurred(c, 2.2 * e.S)), near = base.map(c => blurred(c, 9 * e.S)), P = many(Math.round(30 * area(e)), e.r, faller(e, .11, 46 * e.S)).sort((a, b) => a.z - b.z);
    return (x, t) => { for (const p of P) { const [cx, cy] = fall(p, t, e.D, e.W, e.H, 130 * e.S), set = p.z < .35 ? far : p.z > .9 ? near : base, s = .34 + p.z * .55 + (p.z > .9 ? .5 : 0), fl = Math.cos(TAU * (p.kf * t / e.D + p.pf)); stamp(x, set[p.c * 3 | 0], cx, cy, s, p.z > .9 ? .8 : .96, p.rot + TAU * p.kr * t / e.D, s * (.28 + .72 * Math.abs(fl)) * Math.sign(fl || 1)); } };
  } },
  { id: 'konfeti', name: 'Konfeti', blend: 'normal', category: 'parçacık', description: 'Altın, pudra ve beyaz kâğıt konfeti; abartısız.', build(e) {
    const cols = ['#e6bf72', '#f3dca6', '#f2c4c0', '#ffffff', '#c98f86', '#d8c7ae'], P = many(Math.round(80 * area(e)), e.r, faller(e, .2, 40 * e.S)).sort((a, b) => a.z - b.z);
    return (x, t) => { for (const p of P) { const [cx, cy] = fall(p, t, e.D, e.W, e.H, 40 * e.S), s = (.6 + p.z * .95) * e.S, fl = Math.cos(TAU * (p.kf * 2 * t / e.D + p.pf)), c = cols[p.c * 6 | 0]; x.save(); x.globalAlpha = 1; x.translate(cx, cy); x.rotate(p.rot + TAU * p.kr * t / e.D); x.scale(s, s * Math.max(.08, Math.abs(fl))); x.fillStyle = css(mix(c, fl > 0 ? '#ffffff' : '#5c3d20', fl > 0 ? .28 * fl : .3 * -fl)); if (p.pf < .3) { x.beginPath(); x.arc(0, 0, 9, 0, TAU); x.fill(); } else if (p.pf < .8) x.fillRect(-7, -12, 14, 24); else x.fillRect(-3.5, -20, 7, 40); x.restore(); } };
  } },
  { id: 'kalpler', name: 'Kalpler', blend: 'normal', category: 'parçacık', description: 'Seyrek, ince çizgili ve yarı saydam yükselen kalpler.', build(e) {
    const mk = (c, line) => sprite(100 * e.S, 100 * e.S, (x, w) => { x.translate(w / 2, w / 2 - 2 * e.S); heartPath(x, w * .34); if (line) { x.strokeStyle = c; x.lineWidth = 4.5 * e.S; x.lineJoin = 'round'; x.stroke(); } else { x.fillStyle = c; x.fill(); } }), sp = [mk('#ffffff', 1), mk('#f3b9b4', 0), mk('#fbe3dc', 0), mk('#f0a7a5', 1)], bl = sp.map(c => blurred(c, 6 * e.S)), P = many(Math.round(20 * area(e)), e.r, faller(e, .075, 30 * e.S));
    return (x, t) => { for (const p of P) { const [cx, cy, u] = fall(p, t, e.D, e.W, e.H, 70 * e.S, true), s = .3 + p.z * .62; stamp(x, (p.z > .82 ? bl : sp)[p.c * 4 | 0], cx, cy, s, .85 * Math.sin(Math.PI * u) ** .6, .28 * Math.sin(TAU * (p.kf * t / e.D + p.pf))); } };
  } },
  { id: 'film-greni', name: 'Film Greni', blend: 'normal', light: true, category: 'film', description: 'İnce organik gren; parlaklığı değiştirmez.', build(e) {
    const n = 512, tiles = many(6, e.r, r => { const v = new Float32Array(n * n); for (let i = 0; i < v.length; i += 2) { const a = Math.sqrt(-2 * Math.log(1 - r() + 1e-9)), b = TAU * r(); v[i] = a * Math.cos(b); v[i + 1] = a * Math.sin(b); } const c = createCanvas(n, n), x = c.getContext('2d'), id = x.createImageData(n, n); for (let y = 0; y < n; y++) for (let X = 0; X < n; X++) { const at = (i, j) => v[((j + n) % n) * n + (i + n) % n], s = at(X, y) * .62 + (at(X + 1, y) + at(X - 1, y) + at(X, y + 1) + at(X, y - 1)) * .2, k = (y * n + X) * 4, q = s > 0 ? 255 : 0; id.data[k] = id.data[k + 1] = id.data[k + 2] = q; id.data[k + 3] = Math.min(40, Math.round(Math.max(0, Math.abs(s) * 8 - 1.5) / 4) * 4); } x.putImageData(id, 0, 0); return c; }), z = Math.max(1, 1.4 * e.S);
    return (x, t, f) => { const h = k => wrap(Math.sin((f + 1) * k + e.seed) * 43758.54), c = tiles[f % 6], ox = h(12.99) * n * z | 0, oy = h(78.23) * n * z | 0; x.globalAlpha = 1; x.imageSmoothingEnabled = false; for (let y = -oy; y < e.H; y += n * z) for (let X = -ox; X < e.W; X += n * z) x.drawImage(c, X, y, n * z, n * z); };
  } },
  { id: 'eski-film', name: 'Eski Film', blend: 'normal', category: 'film', description: 'Tek tük toz, saç teli ve ince dikey çizikler, hafif titreme.', build(e) {
    return (x, t, f) => { const h = f >> 1, r = rng(e.seed * 977 + h); x.lineCap = 'round'; for (let i = 0; i < 9; i++) if (r() < .55) { x.fillStyle = r() < .6 ? 'rgba(250,244,230,.75)' : 'rgba(25,18,14,.6)'; x.beginPath(); x.ellipse(r() * e.W, r() * e.H, (1 + r() * 3.4) * e.S, (1 + r() * 2.2) * e.S, r() * 3, 0, TAU); x.fill(); } if (r() < .22) { const X = r() * e.W, Y = r() * e.H, q = 60 * e.S; x.strokeStyle = 'rgba(30,22,16,.55)'; x.lineWidth = 1.6 * e.S; x.beginPath(); x.moveTo(X, Y); x.bezierCurveTo(X + (r() - .5) * 2 * q, Y + r() * q, X + (r() - .5) * 3 * q, Y - r() * q, X + (r() - .5) * 2 * q, Y + (r() - .5) * q); x.stroke(); } const g = rng(e.seed * 31 + (f / 14 | 0)); for (let i = 0; i < 3; i++) { const X = g() * e.W, on = g() < .5; if (on) { x.fillStyle = `rgba(250,244,230,${.1 + r() * .22})`; x.fillRect(X + (r() - .5) * 2 * e.S, 0, 1.4 * e.S, e.H); } } x.fillStyle = `rgba(30,20,10,${r() * .035})`; x.fillRect(0, 0, e.W, e.H); };
  } },
  { id: 'vinyet', name: 'Vinyet', blend: 'normal', category: 'çerçeve', description: 'Kenarları yumuşakça koyulaştırır, bakışı ortaya toplar.', still: true, build(e) {
    return x => { const id = x.createImageData(e.W, e.H), p = new Uint32Array(id.data.buffer); for (let y = 0; y < e.H; y++) for (let X = 0; X < e.W; X++) { const u = X / e.W * 2 - 1, v = y / e.H * 2 - 1, d = Math.sqrt(u * u * .82 + v * v * .82), s = clamp((d - .52) / .78), a = s * s * (3 - 2 * s) * 132; p[y * e.W + X] = Math.round(a) << 24 | 0x0a0c12; } x.putImageData(id, 0, 0); };
  } },
  { id: 'sinema-bantlari', name: 'Sinema Bantları', blend: 'normal', category: 'çerçeve', description: '2.39:1 siyah bantlar başta kapanır, sonda açılır.', loop: false, build(e) {
    const bar = e.W > e.H ? Math.max(0, (e.H - e.W / 2.39) / 2) : e.H * .1; return (x, t) => { const p = ease.inOutCubic(clamp(t / 1.1)) * ease.inOutCubic(clamp((e.D - t) / 1.1)), h = Math.round(bar * p); x.fillStyle = '#000'; if (h) { x.fillRect(0, 0, e.W, h); x.fillRect(0, e.H - h, e.W, h); } };
  } },
  { id: 'yumusak-cerceve', name: 'Yumuşak Çerçeve', blend: 'normal', category: 'çerçeve', description: 'Kenarlarda krem beyazı tül gibi eriyen çerçeve; anı sahneleri için.', still: true, build(e) {
    return x => { const id = x.createImageData(e.W, e.H), p = new Uint32Array(id.data.buffer), m = Math.min(e.W, e.H) * .3; for (let y = 0; y < e.H; y++) for (let X = 0; X < e.W; X++) { const dx = Math.max(0, m - Math.min(X, e.W - 1 - X)) / m, dy = Math.max(0, m - Math.min(y, e.H - 1 - y)) / m, d = Math.min(1, (dx ** 2.4 + dy ** 2.4) ** (1 / 2.4)), a = d * d * (3 - 2 * d) * 225; p[y * e.W + X] = Math.round(a) << 24 | 0xe6f3fc; } x.putImageData(id, 0, 0); };
  } },
  { id: 'altin-cerceve', name: 'Altın Çerçeve', blend: 'normal', category: 'çerçeve', description: 'İnce çift altın çizgi çizilir; köşeleri zarifçe kesik.', loop: false, build(e) {
    const m = 46 * e.S, g = 13 * e.S, path2 = (d, c) => { const l = m + d, t = m + d, r = e.W - l, b = e.H - t; return [[e.W / 2, t], [r - c, t], [r - c, t + c], [r, t + c], [r, b - c], [r - c, b - c], [r - c, b], [l + c, b], [l + c, b - c], [l, b - c], [l, t + c], [l + c, t + c], [l + c, t], [e.W / 2, t]]; }, A = path2(0, 34 * e.S), B = path2(g, 34 * e.S), len = p => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0), la = len(A), lb = len(B);
    return (x, t) => { const p = ease.inOutCubic(clamp(t / 1.8)), v = ease.inOutSine(clamp((e.D - t) / .9)), gr = x.createLinearGradient(0, 0, e.W, e.H); [['#c9974a', 0], ['#f7e3ad', .22], ['#c9974a', .45], ['#fff1c9', .62], ['#b98438', .82], ['#f0d490', 1]].forEach(([c, s]) => gr.addColorStop(s, c)); x.strokeStyle = gr; x.globalAlpha = v; for (const [P, L, w] of [[A, la, 3.6], [B, lb, 1.8]]) { x.lineWidth = w * e.S; x.beginPath(); P.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.setLineDash([L * p, L * 1.01]); if (p > 0) x.stroke(); } x.setLineDash([]); x.globalAlpha = 1; };
  } },
];
const byId = new Map(DEF.map(o => [o.id, o]));
export const listOverlays = () => DEF.map(({ id, name, category, description, blend }) => ({ id, name, category, description, blend }));

export function createOverlay({ id, width = 1920, height = 1080, fps = 25, duration = 10, seed = 1 } = {}) {
  const o = byId.get(id); if (!o) throw new Error(`Bilinmeyen efekt: ${id}`);
  const W = Math.round(clamp(+width || 1920, 64, 8192)) & ~1, H = Math.round(clamp(+height || 1080, 64, 8192)) & ~1, rate = clamp(+fps || 25, 1, 120), total = clamp(+duration || 10, .2, 3600);
  const loop = o.loop !== false, D = loop ? Math.min(total, LOOP_MAX) : total, s = Number(seed) || 0;
  const e = { W, H, S: Math.min(W, H) / 1080, D, seed: s, r: rng(s + 1), r2: rng(s + 99) }, draw = o.build(e), c = createCanvas(W, H), x = c.getContext('2d'); let done = false;
  return {
    width: W, height: H, fps: rate, blend: o.blend, loop, still: !!o.still, light: !!o.light, period: D, frames: Math.max(1, Math.round(D * rate)), totalFrames: Math.max(1, Math.round(total * rate)),
    paint(t) { if (o.still && done) return c; x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; if (o.blend === 'screen') { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); } else x.clearRect(0, 0, W, H); x.save(); draw(x, t, Math.round(t * rate)); x.restore(); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; done = true; return c; },
  };
}
function run(bin, args) { return new Promise((res, rej) => { const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); let e = ''; p.stderr.on('data', d => { e = (e + d).slice(-2000); }); p.on('error', x => rej(new Error(`ffmpeg başlatılamadı: ${x.message}`))); p.on('close', c => c === 0 ? res() : rej(new Error(`ffmpeg hata verdi (${c}): ${e.trim()}`))); }); }

/** screen overlays: ProRes 422 on black; normal overlays: ProRes 4444 with straight alpha. transparent: true turns screen overlays into alpha clips too (no blend mode needed). Clips over 20 s are looped by stream copy. */
export async function renderOverlay({ id, duration = 10, width, height, fps, seed = 1, transparent = false, outPath, ffmpegPath, onProgress } = {}) {
  if (!outPath) throw new Error('Çıktı dosyası (outPath) belirtilmedi.');
  const o = createOverlay({ id, duration, width, height, fps, seed }), light = o.blend === 'screen', alpha = !light || transparent, n = o.still ? Math.min(o.totalFrames, Math.round(o.fps)) : o.frames, looped = o.totalFrames > n, target = looped ? outPath.replace(/(\.[^.\\/]+)?$/, '.dongu.mov') : outPath;
  const enc = openEncoder({ ffmpegPath, outPath: target, width: o.width, height: o.height, fps: o.fps, alpha, light: o.light }); let pending = Promise.resolve(), still = null;
  try {
    for (let i = 0; i < n; i++) {
      const t = o.loop ? i / o.fps : n < 2 ? 0 : i / (n - 1) * o.period; // non-looping overlays end exactly on their last pose
      const c = o.still && still ? null : o.paint(t), d = c ? c.getContext('2d').getImageData(0, 0, o.width, o.height).data  : still; if (c && alpha && light) lightToAlpha(d); if (c && alpha) bleed(d, o.width, o.height); if (o.still) still = d;
      await pending; pending = enc.write(d); pending.catch(() => {});
      if (onProgress && (i % 5 === 4 || i === n - 1)) onProgress(Math.round((i + 1) / n * (looped ? 95 : 100)));
      await new Promise(r => setImmediate(r));
    }
    await pending; await enc.finish();
  } catch (err) { await enc.abort(); throw err; }
  if (looped) { try { await run(ffmpegBin(ffmpegPath), ['-hide_banner', '-loglevel', 'error', '-y', '-stream_loop', '-1', '-i', target, '-frames:v', String(o.totalFrames), '-c', 'copy', '-movflags', '+write_colr', outPath]); } finally { rmSync(target, { force: true }); } onProgress?.(100); }
  return { path: outPath, blend: alpha ? 'normal' : o.blend, duration: o.totalFrames / o.fps, width: o.width, height: o.height, hasAlpha: alpha };
}
/** PNG buffer of one frame (black background for screen overlays). */
export function previewOverlay(args = {}, { time } = {}) { const o = createOverlay(args); return o.paint(clamp(time ?? o.period * .5, 0, o.period)).toBuffer('image/png'); }
