// Everything the panel's template library shows: panel/library/catalog.js plus, per card, a small still and a <id>-film.jpg strip.
// A strip is FRAMES pictures side by side; the panel slides it while the pointer is over the card.
// Usage: node --expose-gc scripts/library.mjs   (run again after changing titles, overlays, looks or panel/motions.js)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { MEDIA_DIR } from '../lib/fonts.mjs';
import { applyCube, grade, readCube } from '../lib/lut.mjs';
import { createOverlay, listOverlays } from '../overlays.mjs';
import { createTitle, listTitleStyles } from '../titles.mjs';
import { rng } from '../lib/util.mjs';
import { scene } from './scene.mjs';

const OUT = path.join(MEDIA_DIR, '..', 'panel', 'library'), W = 256, H = 144, FRAMES = 10;
const CW = 192, CH = 108; // stored card size; UXP keeps every picture on screen decoded
const { MOTIONS, motionFrames } = createRequire(import.meta.url)('../../panel/motions.js');
/** Film Impact looks cannot be imitated: these strips are frames Premiere 27 itself rendered from our own drawn test scene. */
const REAL = path.join(MEDIA_DIR, '..', 'build', 'previews'), real = async (name) => { const f = path.join(REAL, name + '.jpg'); if (!existsSync(f)) return null; const c = createCanvas(W * FRAMES, H); c.getContext('2d').drawImage(await loadImage(f), 0, 0); save(name + '-film', shrink(c, CW * FRAMES, CH)); return c; };
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const save = (name, c, q = 80) => writeFileSync(path.join(OUT, name + '.jpg'), c.toBuffer('image/jpeg', q));
function strip(name, draw, n = FRAMES) {
  const c = createCanvas(W * n, H), x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
  for (let i = 0; i < n; i++) { x.save(); x.beginPath(); x.rect(i * W, 0, W, H); x.clip(); x.translate(i * W, 0); draw(x, i, n); x.restore(); x.globalAlpha = 1; }
  save(name + '-film', shrink(c, CW * n, CH)); return c;
}
function shrink(c, w, h) { const s = createCanvas(w, h), x = s.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w, h); return s; }
/** The picture a resting card shows. */
function still(name, c, frame) { const s = createCanvas(CW, CH), x = s.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, frame * W, 0, W, H, 0, 0, CW, CH); save(name, s, 84); }
if (!globalThis.gc) throw new Error('node --expose-gc ile çalıştırın: tuvaller yoksa belleği doldurur.');
/** Canvas memory is invisible to V8, so it is freed by hand after every card. */
async function each(items, fn) { const out = []; for (const i of items) { out.push(await fn(i)); await new Promise((r) => setImmediate(r)); globalThis.gc(); } return out; }
const photo = scene(1280, 720, { sharp: true }), empty = scene(1280, 720, { people: false });

const SAMPLE = { 'çift isimleri': ['Elif & Mert', '12 Eylül 2026'], 'tarih/mekân': ['12 Eylül 2026', 'Çırağan, İstanbul'], 'bölüm başlığı': ['Gelin Hazırlığı', 'Sabahın ilk ışıkları'], 'alt bant': ['Elif Yıldız', 'Gelin'], sinematik: ['Sonsuza Dek', 'Bir Elif & Mert filmi'], reels: ['En güzel günümüz', '12.09.2026'], 'bitiş/teşekkür': ['Teşekkür Ederiz', 'Elif & Mert'], 'altyazı-söz': ['Seninle geçen her gün en güzeli', 'Mert'] };
const OWN = { 'mekan-pini': ['Çırağan Sarayı', 'İstanbul'], 'bolum-numarasi': ['1. Gelin Hazırlığı', 'Sabahın ilk ışıkları'], neon: ['Kına Gecesi', 'ışıl ışıl'], 'film-jenerigi': ['Gelin: Elif Yıldız\nDamat: Mert Özdemir\nKurgu: Digituva', 'Emeği Geçenler'] };
const WIDE = new Set(['film-jenerigi', 'ikiye-bolunme', 'ritim-yigini', 'kemer', 'defne-celengi', 'dalga-harf']);
const titles = await each(listTitleStyles(), (s) => {
  const [text, subtitle] = OWN[s.id] ?? SAMPLE[s.category] ?? ['Elif & Mert', ''];
  const t = createTitle({ style: s.id, text, subtitle, width: 1280, height: 720, fps: 25, size: Math.min(1.5, (s.defaults.size || 1) * 1.35) });
  // cards are small, so look closer at the part of the frame the title sits in
  const pos = String(s.defaults.position), z = WIDE.has(s.id) ? 1 : .72, crop = [1280 * (1 - z) * (/left/.test(pos) ? .15 : /right/.test(pos) ? .85 : .5), 720 * (1 - z) * (/lower|bottom/.test(pos) ? .9 : /top|upper/.test(pos) ? .1 : .5), 1280 * z, 720 * z];
  // half the frames show the entrance, one shows the exit
  const at = [.04, .08, .12, .17, .23, .3, .4, .6, .75, .95];
  const film = strip(s.id, (x, i) => { x.drawImage(empty, 0, 0, W, H); x.fillStyle = 'rgba(20,14,20,.38)'; x.fillRect(0, 0, W, H); x.drawImage(t.full(t.duration * at[i]), ...crop, 0, 0, W, H); });
  still(s.id, film, 7);
  return { id: s.id, name: s.name, group: s.category, about: s.description };
});
const overlays = await each(listOverlays(), (o) => {
  const t = createOverlay({ id: o.id, width: 1280, height: 720, duration: 4, fps: 25 });
  const film = strip(o.id, (x, i, n) => { x.drawImage(photo, 0, 0, W, H); if (o.blend === 'screen') { x.fillStyle = 'rgba(18,12,30,.5)'; x.fillRect(0, 0, W, H); } x.globalCompositeOperation = o.blend === 'screen' ? 'screen' : 'source-over'; x.drawImage(t.paint(4 * (i + .5) / n), 0, 0, W, H); });
  still(o.id, film, 5);
  return { id: o.id, name: o.name, group: o.category, about: o.description };
});
const between = (keys, t) => { if (t <= keys[0][0]) return keys[0][1]; for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const [a, v] = keys[i - 1], [b, w] = keys[i], k = (t - a) / (b - a); return Array.isArray(v) ? v.map((q, j) => q + (w[j] - q) * k) : v + (w - v) * k; } return keys.at(-1)[1]; };
const motions = MOTIONS.map((m) => {
  const d = 1.2, k = motionFrames(m.id, { duration: d, frame: 1 / 50, scale: 100, position: [.5, .5] });
  const film = strip('hareket-' + m.id, (x, i, n) => { const t = d * i / (n - 1), s = k.scale ? between(k.scale, t) / 100 : 1, [px, py] = k.position ? between(k.position, t) : [.5, .5]; x.fillStyle = '#0d0d0f'; x.fillRect(0, 0, W, H); x.globalAlpha = (k.opacity ? between(k.opacity, t) : 100) / 100; x.drawImage(photo, px * W - W * s / 2, py * H - H * s / 2, W * s, H * s); });
  still('hareket-' + m.id, film, m.group === 'Çıkış' ? 6 : m.group === 'Giriş' ? 2 : m.id === 'yanip-son' ? 9 : 0);
  return { ...m };
});
const { FX, fxLayers } = createRequire(import.meta.url)('../../panel/fx.js');
const small = (() => { const c = createCanvas(W, H), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(photo, 0, 0, W, H); return c; })();
/** Rough picture of what each Premiere effect does: only for the cards. */
function paintFx(x, layers, t) {
  const at = (l, name, d = 0) => { const q = (l.params || []).find((v) => v.name === name); return !q ? d : q.keys ? between(q.keys, t) : q.value; };
  let c = small;
  const next = (fn) => { const n = createCanvas(W, H), y = n.getContext('2d'); fn(y, c); c = n; };
  const pixels = (fn) => next((y, s) => { y.drawImage(s, 0, 0); const d = y.getImageData(0, 0, W, H), src = new Uint8ClampedArray(d.data); fn(d.data, src); y.putImageData(d, 0, 0); });
  const shift = (from) => pixels((o, s) => { for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) { const [a, b] = from(u, v), k = (Math.max(0, Math.min(H - 1, Math.round(b))) * W + Math.max(0, Math.min(W - 1, Math.round(a)))) * 4, q = (v * W + u) * 4; o[q] = s[k]; o[q + 1] = s[k + 1]; o[q + 2] = s[k + 2]; } });
  const grey = (o, k, m) => { const g = .3 * o[k] + .59 * o[k + 1] + .11 * o[k + 2]; for (let i = 0; i < 3; i++) o[k + i] += (g - o[k + i]) * m; };
  for (const l of layers) switch (l.effect.replace('AE.ADBE ', '')) {
    case 'Lumetri': { const v = Object.fromEntries(Object.entries(l.lumetri).map(([k, q]) => [k, Array.isArray(q) ? between(q, t) : q])); pixels((o) => { for (let k = 0; k < o.length; k += 4) { const r = grade([o[k] / 255, o[k + 1] / 255, o[k + 2] / 255], v); for (let i = 0; i < 3; i++) o[k + i] = r[i] * 255; } }); if (v.sharpen < 0) next((y, s) => { y.drawImage(s, 0, 0); y.globalAlpha = .55; y.filter = 'blur(3px)'; y.drawImage(s, 0, 0); }); break; }
    case 'Gaussian Blur 2': next((y, s) => { y.drawImage(s, 0, 0); y.filter = `blur(${at(l, 'Blurriness') / 9}px)`; y.drawImage(s, 0, 0); }); break;
    case 'Motion Blur': next((y, s) => { const n = at(l, 'Blur Length') / 4, flat = at(l, 'Direction') === 90; y.drawImage(s, 0, 0); for (let i = 1; i < 12; i++) { y.globalAlpha = 1 / (i + 1); const d = (i / 11 - .5) * n; y.drawImage(s, flat ? d : 0, flat ? 0 : d); } }); break;
    case 'Tint': pixels((o) => { const m = at(l, 'Amount to Tint') / 100; for (let k = 0; k < o.length; k += 4) grey(o, k, m); }); break;
    case 'Black & White': pixels((o) => { for (let k = 0; k < o.length; k += 4) grey(o, k, 1); }); break;
    case 'Invert': pixels((o) => { for (let k = 0; k < o.length; k++) if (k % 4 < 3) o[k] = 255 - o[k]; }); break;
    case 'Posterize': pixels((o) => { for (let k = 0; k < o.length; k++) if (k % 4 < 3) o[k] = Math.round(o[k] / 255 * 4) / 4 * 255; }); break;
    case 'AE.Impact_RGB_Split_FX': pixels((o, s) => { for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) { const q = (v * W + u) * 4; o[q] = s[(v * W + Math.max(0, u - 2)) * 4]; o[q + 2] = s[(v * W + Math.min(W - 1, u + 2)) * 4 + 2]; } }); break;
    case 'Noise2': pixels((o) => { const m = at(l, 'Amount of Noise') * 4, r = rng(Math.round(t * 1000) + 5); for (let k = 0; k < o.length; k += 4) { const g = (r() * 2 - 1) * m; for (let i = 0; i < 3; i++) o[k + i] += g; } }); break;
    case 'Unsharp Mask': pixels((o, s) => { for (let v = 1; v < H - 1; v++) for (let u = 1; u < W - 1; u++) for (let i = 0; i < 3; i++) { const k = (v * W + u) * 4 + i; o[k] = s[k] + 1.1 * (s[k] - (s[k - 4] + s[k + 4] + s[k - W * 4] + s[k + W * 4]) / 4); } }); break;
    case 'Find Edges': pixels((o, s) => { for (let v = 0; v < H - 1; v++) for (let u = 0; u < W - 1; u++) for (let i = 0; i < 3; i++) { const k = (v * W + u) * 4 + i; o[k] = 255 - 5 * (Math.abs(s[k] - s[k + 4]) + Math.abs(s[k] - s[k + W * 4])); } }); break;
    case 'Mosaic': next((y, s) => { const n = Math.min(W, at(l, 'Horizontal Blocks')), m = Math.min(H, at(l, 'Vertical Blocks')), q = createCanvas(Math.max(1, Math.round(n)), Math.max(1, Math.round(m))); q.getContext('2d').drawImage(s, 0, 0, q.width, q.height); y.imageSmoothingEnabled = false; y.drawImage(q, 0, 0, W, H); }); break;
    case 'Wave Warp': { const h = at(l, 'Wave Height') / 4, w = at(l, 'Wave Width') / 4; shift((u, v) => [u, v + h * Math.sin((u / w + t) * Math.PI * 2)]); break; }
    case 'Twirl': { const a = at(l, 'Angle') * Math.PI / 180; shift((u, v) => { const dx = u - W / 2, dy = v - H / 2, r = Math.hypot(dx, dy) / (W * .5), k = r < 1 ? a * (1 - r) ** 2 : 0; return [W / 2 + dx * Math.cos(k) - dy * Math.sin(k), H / 2 + dx * Math.sin(k) + dy * Math.cos(k)]; }); break; }
    case 'Replicate': next((y, s) => { const n = at(l, 'Count'); for (let u = 0; u < n; u++) for (let v = 0; v < n; v++) y.drawImage(s, u * W / n, v * H / n, W / n, H / n); }); break;
    case 'Vertical Flip': next((y, s) => { y.translate(0, H); y.scale(1, -1); y.drawImage(s, 0, 0); }); break;
    case 'Horizontal Flip': next((y, s) => { y.translate(W, 0); y.scale(-1, 1); y.drawImage(s, 0, 0); }); break;
    case 'AECrop': next((y, s) => { y.fillStyle = '#000'; y.fillRect(0, 0, W, H); const b = at(l, 'Top') / 100 * H, a = at(l, 'Left') / 100 * W; if (b < H / 2 && a < W / 2) y.drawImage(s, a, b, W - 2 * a, H - 2 * b, a, b, W - 2 * a, H - 2 * b); }); break;
    case 'Lens Flare': next((y, s) => { y.drawImage(s, 0, 0); y.globalCompositeOperation = 'lighter'; const [u, v] = at(l, 'Flare Center'); for (const [k, r, a] of [[0, 70, .95], [.55, 14, .3], [.8, 9, .3], [1.35, 22, .22]]) { const X = (u + (.5 - u) * 2 * k / 1.35) * W, Y = (v + (.5 - v) * 2 * k / 1.35) * H, g = y.createRadialGradient(X, Y, 0, X, Y, r); g.addColorStop(0, `rgba(255,240,205,${a})`); g.addColorStop(.35, `rgba(255,190,120,${a * .45})`); g.addColorStop(1, 'rgba(255,150,80,0)'); y.fillStyle = g; y.fillRect(0, 0, W, H); } }); break;
    case 'Posterize Time': break;
    default: throw new Error('önizlemesi yok: ' + l.effect);
  }
  x.drawImage(c, 0, 0);
}
const STILL_AT = { 'flas-patlamasi': 1, 'isik-nabzi': 1, 'gunes-parlamasi': 4, 'netleserek-basla': 1, 'bulanarak-bit': 8, 'odak-nefesi': 4, 'yatay-hiz': 1, 'dikey-hiz': 1, 'renklenerek-gel': 1, 'rengi-cekil': 8, 'piksel-acilis': 1, titresim: 1, 'girdap-acilis': 1, 'sinema-bandi': 9, 'uclu-flas': 2, 'siyahtan-acil': 1, 'siyaha-gomul': 8, 'beyaza-patla': 8, 'perde-acilis': 1, 'perde-kapanis': 8, 'yandan-perde': 1, 'piksel-kapanis': 8, 'girdap-kapanis': 8 };
const fx = await each(FX, async (f) => {
  const d = 1.6, layers = fxLayers(f.id, { duration: d, frame: 1 / 50 }), film = await real('efekt-' + f.id) ?? strip('efekt-' + f.id, (x, i, n) => paintFx(x, layers, f.id === 'kesik-cekim' ? d * Math.floor(i / 3) * 3 / n : (d - .02) * i / (n - 1)));
  still('efekt-' + f.id, film, STILL_AT[f.id] ?? 0);
  return { ...f };
});
const second = createCanvas(1280, 720), sx = second.getContext('2d'); sx.drawImage(empty, 0, 0); sx.fillStyle = 'rgba(142,92,247,.3)'; sx.fillRect(0, 0, 1280, 720);
const CUT_AT = { tv_power: 8, spin: 3, shape_flow: 7, c_push: 3, '3d_rotate': 2, '3d_block': 1, fold: 3, warp: 3, pull: 5, '3d_flip': 3, spinback_3d: 3, flash: 5, glow: 2, flare: 7, burn_white: 3, chroma_leaks: 2, fall: 3, pop: 5, spring: 5, rays: 5, light_leaks: 2, '3d_blinds': 3, earthquake: 5 };
const THROUGH = { dip_black: '#000', dip_white: '#fff' }, { TRANSITIONS } = createRequire(import.meta.url)('../../panel/transitions.js');
const transitions = await each(TRANSITIONS, async (tr) => {
  const { id } = tr, through = THROUGH[id];
  const film = await real('gecis-' + id) ?? strip('gecis-' + id, (x, i, n) => { const u = Math.min(1, Math.max(0, (i - 1.5) / (n - 4))); x.drawImage(u < .5 || !through ? photo : second, 0, 0, W, H); if (through) { x.globalAlpha = 1 - Math.abs(u * 2 - 1); x.fillStyle = through; x.fillRect(0, 0, W, H); } else { x.globalAlpha = id === 'film_dissolve' ? u * u * (3 - 2 * u) : u; x.drawImage(second, 0, 0, W, H); } });
  still('gecis-' + id, film, CUT_AT[id] ?? 4);
  return { ...tr };
});
const LOOKS = JSON.parse(readFileSync(path.join(MEDIA_DIR, 'looks.json'), 'utf8')); const looks = await each(LOOKS, (l) => {
  const c = createCanvas(W, H), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(photo, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H); applyCube(readCube(path.join(MEDIA_DIR, 'luts', l.id + '.cube')), d.data); x.putImageData(d, 0, 0); save('renk-' + l.id, shrink(c, CW, CH), 84);
  return { id: l.id, name: l.name, group: l.category, about: l.description, params: l.params };
});
writeFileSync(path.join(OUT, 'catalog.js'), `"use strict";\n// Made by media/scripts/library.mjs. Do not edit by hand.\nmodule.exports = ${JSON.stringify({ frames: FRAMES, titles, fx, overlays, motions, transitions, looks }, null, 1)};\n`);
console.log(titles.length, 'yazı', fx.length, 'efekt', overlays.length, 'kaplama', motions.length, 'hareket', transitions.length, 'geçiş', looks.length, 'renk');
