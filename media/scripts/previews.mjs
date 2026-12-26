// Contact sheets -> media/previews/*.jpg. Usage: node scripts/previews.mjs [titles|strips|looks|fonts|overlays ...]
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { listFonts, useFont, MEDIA_DIR } from '../lib/fonts.mjs';
import { createTitle, listTitleStyles } from '../titles.mjs';
import { scene, SWATCHES } from './scene.mjs';

const OUT = path.join(MEDIA_DIR, 'previews'); mkdirSync(OUT, { recursive: true });
const want = process.argv.slice(2), on = k => !want.length || want.includes(k);
const save = (n, c, q = 82) => { writeFileSync(path.join(OUT, n + '.jpg'), c.toBuffer('image/jpeg', q)); console.log(n, c.width, c.height); };
const label = (x, s, X, Y) => { x.font = `15px "${useFont('montserrat')}"`; x.fillStyle = '#cfc8c0'; x.fillText(s, X, Y); };

export const SAMPLE = {
  'çift isimleri': ['Ayşegül & Çağrı', '12 Eylül 2026 · İzmir'], 'tarih/mekân': ['12 Eylül 2026', 'Çırağan Sarayı, İstanbul'], 'bölüm başlığı': ['Gelin Hazırlığı', 'Sabahın ilk ışıkları'],
  'alt bant': ['Ayşegül Yıldız', 'Gelinin kız kardeşi'], sinematik: ['Sonsuza Dek', 'Bir Ayşegül & Çağrı filmi'], reels: ['En güzel günümüz başlıyor', '12.09.2026'], 'bitiş/teşekkür': ['Teşekkür Ederiz', 'Ayşegül & Çağrı'],
  'altyazı-söz': ['Seninle geçen her gün, ömrümün en güzel günü.', 'Çağrı'],
};
const OVER = { 'mekan-pini': ['Çırağan Sarayı', 'Beşiktaş, İstanbul'], 'bolum-numarasi': ['1. Gelin Hazırlığı', 'Sabahın ilk ışıkları'], 'yumusak-serit': ['Seni ilk gördüğüm günü dün gibi hatırlıyorum.', ''], 'vurgulu-altyazi': ['Seni ilk gördüğüm günü hatırlıyorum', ''], neon: ['Kına Gecesi', 'ışıl ışıl'], 'film-jenerigi': ['Gelin: Ayşegül Yıldız\nDamat: Çağrı Özdemir\nGelinin Ailesi: Şükran ve İsmail Yıldız\nDamadın Ailesi: Gülşen ve Uğur Özdemir\nÇekim ve Kurgu: Digituva Kurgu', 'Emeği Geçenler'], 'cizgi-arasi': ['12 Eylül 2026', 'İzmir'] };
const args = (s, w, h, x = {}) => { const [text, subtitle] = OVER[s.id] || SAMPLE[s.category]; return { style: s.id, text, subtitle, width: w, height: h, ...x }; };
const styles = listTitleStyles();

if (on('titles')) for (const [suffix, W, H, tw, th, cols, per] of [['16x9', 1920, 1080, 640, 360, 3, 15], ['9x16', 1080, 1920, 300, 533, 7, 21]]) {
  const bg = scene(W, H);
  for (let pg = 0; pg * per < styles.length; pg++) {
    const list = styles.slice(pg * per, (pg + 1) * per), c = createCanvas(cols * (tw + 8) + 8, Math.ceil(list.length / cols) * (th + 30) + 8), x = c.getContext('2d'); x.fillStyle = '#1b1918'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    list.forEach((s, i) => { const X = 8 + i % cols * (tw + 8), Y = 8 + Math.floor(i / cols) * (th + 30), t = createTitle(args(s, W, H)); x.drawImage(bg, X, Y, tw, th); x.drawImage(t.full(t.duration * (s.id === 'film-jenerigi' ? .5 : s.category === 'reels' ? .72 : .66)), X, Y, tw, th); label(x, `${s.name} (${s.id})`, X + 2, Y + th + 18); });
    save(`basliklar-${suffix}-${pg + 1}`, c);
  }
}
if (on('strips')) {
  const bg = scene(960, 540, { people: false }), tw = 300, th = 169, F = [.05, .12, .2, .32, .6, .9, .96], per = 13;
  for (let pg = 0; pg * per < styles.length; pg++) {
    const list = styles.slice(pg * per, (pg + 1) * per), c = createCanvas(F.length * (tw + 4) + 4, list.length * (th + 24) + 4), x = c.getContext('2d'); x.fillStyle = '#1b1918'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    list.forEach((s, r) => { const Y = 4 + r * (th + 24), t = createTitle(args(s, 960, 540)); F.forEach((f, i) => { const X = 4 + i * (tw + 4); const lo = /lower|bottom/.test(s.defaults.position) ? 162 : 81, k = s.defaults.position === 'center' || s.defaults.position === 'bottom' ? 144 : 0, z = ['kemer', 'ritim-yigini', 'ikiye-bolunme', 'dalga-harf'].includes(s.id) || s.id === 'film-jenerigi' || s.id === 'defne-celengi' ? [0, 0, 960, 540] : [k, lo, 672, 378]; x.drawImage(bg, ...z, X, Y, tw, th); x.drawImage(t.full(t.duration * f), ...z, X, Y, tw, th); }); label(x, s.id, 6, Y + th + 16); });
    save(`hareket-${pg + 1}`, c);
  }
}
if (on('fonts')) {
  const L = listFonts(), cols = 2, cw = 940, rh = 78, c = createCanvas(cols * cw, Math.ceil(L.length / cols) * rh + 12), x = c.getContext('2d'); x.fillStyle = '#fbf7f1'; x.fillRect(0, 0, c.width, c.height); x.lang = 'tr';
  L.forEach((f, i) => { const X = 18 + i % cols * cw, Y = 8 + Math.floor(i / cols) * rh; x.font = `13px "${useFont('montserrat')}"`; x.fillStyle = '#a08d78'; x.fillText(`${f.family} · ${f.id} · ${f.category}`, X, Y + 13); const s = f.capsOnly ? 'AYŞEGÜL & ÇAĞRI İPEK ĞÜŞIÖÇ' : 'Ayşegül & Çağrı İpek ğüşıöç'; let z = 44; x.font = `${z}px "${useFont(f.id)}"`; z = Math.min(z, z * (cw - 50) / x.measureText(s).width); x.font = `${z}px "${useFont(f.id)}"`; x.fillStyle = '#2c2420'; x.fillText(s, X, Y + 60); });
  save('yazi-tipleri', c);
}
if (on('looks') && existsSync(path.join(MEDIA_DIR, 'looks.json'))) {
  const { applyCube, readCube } = await import('../lib/lut.mjs'), looks = JSON.parse(readFileSync(path.join(MEDIA_DIR, 'looks.json'), 'utf8')), tw = 400, th = 225, cols = 5, per = 20;
  const base = createCanvas(tw, th), b = base.getContext('2d'); b.imageSmoothingQuality = 'high'; b.drawImage(scene(1920, 1080, { sharp: true }), 0, 0, tw, th - 26); SWATCHES.forEach((s, i) => { b.fillStyle = s; b.fillRect(i * tw / SWATCHES.length, th - 26, tw / SWATCHES.length + 1, 26); });
  const src = b.getImageData(0, 0, tw, th), all = [{ id: null, name: 'Orijinal' }, ...looks];
  for (let pg = 0; pg * per < all.length; pg++) {
    const list = all.slice(pg * per, (pg + 1) * per), c = createCanvas(cols * (tw + 8) + 8, Math.ceil(list.length / cols) * (th + 30) + 8), x = c.getContext('2d'); x.fillStyle = '#1b1918'; x.fillRect(0, 0, c.width, c.height);
    list.forEach((l, i) => { const X = 8 + i % cols * (tw + 8), Y = 8 + Math.floor(i / cols) * (th + 30), d = x.createImageData(tw, th); d.data.set(src.data); if (l.id) applyCube(readCube(path.join(MEDIA_DIR, 'luts', l.id + '.cube')), d.data); x.putImageData(d, X, Y); label(x, l.name, X + 2, Y + th + 18); });
    save(`renkler-${pg + 1}`, c, 88);
  }
}
if (on('overlays') && existsSync(path.join(MEDIA_DIR, 'overlays.mjs'))) {
  const { listOverlays, createOverlay } = await import('../overlays.mjs'), L = listOverlays(), W = 1280, H = 720, tw = 440, th = 248, F = [.15, .5, .8], bg = scene(W, H, { sharp: true }), per = 9;
  for (let pg = 0; pg * per < L.length; pg++) {
    const list = L.slice(pg * per, (pg + 1) * per), c = createCanvas(F.length * (tw + 6) + 6, list.length * (th + 26) + 6), x = c.getContext('2d'); x.fillStyle = '#1b1918'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high';
    list.forEach((o, r) => { const t = createOverlay({ id: o.id, width: W, height: H, duration: 8, fps: 25 }), Y = 6 + r * (th + 26); F.forEach((f, i) => { const X = 6 + i * (tw + 6); x.drawImage(bg, X, Y, tw, th); if (o.blend === 'screen') { x.fillStyle = 'rgba(18,16,30,.62)'; x.fillRect(X, Y, tw, th); } x.globalCompositeOperation = o.blend === 'screen' ? 'screen' : 'source-over'; x.drawImage(t.paint(f * 8), X, Y, tw, th); x.globalCompositeOperation = 'source-over'; }); label(x, `${o.name} (${o.id}, ${o.blend})`, 8, Y + th + 17); });
    save(`efektler-${pg + 1}`, c);
  }
}
