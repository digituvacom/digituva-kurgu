// Everything the panel's template library shows: panel/library/catalog.js plus, per card, a small still and a <id>-film.jpg strip.
// A strip is FRAMES pictures side by side; the panel slides it while the pointer is over the card.
// Usage: node --expose-gc scripts/library.mjs   (run again after changing titles, overlays, looks or panel/motions.js)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { MEDIA_DIR } from '../lib/fonts.mjs';
import { applyCube, readCube } from '../lib/lut.mjs';
import { createOverlay, listOverlays } from '../overlays.mjs';
import { createTitle, listTitleStyles } from '../titles.mjs';
import { scene } from './scene.mjs';

const OUT = path.join(MEDIA_DIR, '..', 'panel', 'library'), W = 256, H = 144, FRAMES = 10;
const CW = 192, CH = 108; // stored card size; UXP keeps every picture on screen decoded
const { MOTIONS, motionFrames } = createRequire(import.meta.url)('../../panel/motions.js');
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
async function each(items, fn) { const out = []; for (const i of items) { out.push(fn(i)); await new Promise((r) => setImmediate(r)); globalThis.gc(); } return out; }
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
const second = createCanvas(1280, 720), sx = second.getContext('2d'); sx.drawImage(empty, 0, 0); sx.fillStyle = 'rgba(142,92,247,.3)'; sx.fillRect(0, 0, 1280, 720);
const transitions = [['cross_dissolve', 'Yumuşak Geçiş', null], ['film_dissolve', 'Film Geçişi', null], ['dip_black', 'Karartarak', '#000'], ['dip_white', 'Beyaza Dönerek', '#fff']].map(([id, name, through]) => {
  const film = strip('gecis-' + id, (x, i, n) => { const u = Math.min(1, Math.max(0, (i - 1.5) / (n - 4))); x.drawImage(u < .5 || !through ? photo : second, 0, 0, W, H); if (through) { x.globalAlpha = 1 - Math.abs(u * 2 - 1); x.fillStyle = through; x.fillRect(0, 0, W, H); } else { x.globalAlpha = id === 'film_dissolve' ? u * u * (3 - 2 * u) : u; x.drawImage(second, 0, 0, W, H); } });
  still('gecis-' + id, film, 4);
  return { id, name, group: '' };
});
const LOOKS = JSON.parse(readFileSync(path.join(MEDIA_DIR, 'looks.json'), 'utf8')); const looks = await each(LOOKS, (l) => {
  const c = createCanvas(W, H), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(photo, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H); applyCube(readCube(path.join(MEDIA_DIR, 'luts', l.id + '.cube')), d.data); x.putImageData(d, 0, 0); save('renk-' + l.id, shrink(c, CW, CH), 84);
  return { id: l.id, name: l.name, group: l.category, about: l.description, params: l.params };
});
writeFileSync(path.join(OUT, 'catalog.js'), `"use strict";\n// Made by media/scripts/library.mjs. Do not edit by hand.\nmodule.exports = ${JSON.stringify({ frames: FRAMES, titles, overlays, motions, transitions, looks }, null, 1)};\n`);
console.log(titles.length, 'yazı', overlays.length, 'efekt', motions.length, 'hareket', transitions.length, 'geçiş', looks.length, 'renk');
