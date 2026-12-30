import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as media from '../index.mjs';
import { createTitle } from '../titles.mjs';
import { createOverlay } from '../overlays.mjs';
import { MEDIA_DIR, findFont, useFont } from '../lib/fonts.mjs';
import { face, fit, upperTR } from '../lib/type.mjs';
import { grade, readCube } from '../lib/lut.mjs';
import { parseDate, splitNames } from '../lib/styles.mjs';

const FF = process.env.FFMPEG_PATH || 'ffmpeg', FP = process.env.FFPROBE_PATH || 'ffprobe';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'düğün çıktısı ')); test.after(() => rmSync(tmp, { recursive: true, force: true }));
const LONG = 'Abdurrahman Müslümanoğulları & Şükriye Gülşah Karaağaçlıgil', LONG2 = 'Muvaffakiyetsizleştiricileştiriveremeyebileceklerimizdenmişsinizcesine';
const px = c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
const ink = d => { let m = 0, n = 0; for (let i = 3; i < d.length; i += 4) { if (d[i] > m) m = d[i]; if (d[i] > 100) n++; } return { max: m, n }; };
const styles = media.listTitleStyles();

test('API shape', () => {
  assert.ok(styles.length >= 30); assert.ok(media.listFonts().length >= 40); assert.ok(media.listLooks().length >= 30); assert.ok(media.listOverlays().length >= 12);
  for (const s of styles) { for (const k of ['id', 'name', 'description', 'category', 'defaultFont']) assert.ok(s[k], `${s.id}.${k}`); assert.ok(findFont(s.defaultFont), s.defaultFont); assert.ok(s.defaults.duration > 0); }
  for (const list of [styles, media.listFonts(), media.listLooks(), media.listOverlays()]) assert.equal(new Set(list.map(x => x.id)).size, list.length);
  assert.deepEqual([...new Set(styles.map(s => s.category))].sort(), ['alt bant', 'altyazı-söz', 'bitiş/teşekkür', 'bölüm başlığı', 'reels', 'sinematik', 'tarih/mekân', 'çift isimleri'].sort());
});

test('fonts: files, licences, Turkish glyphs drawn (not .notdef)', () => {
  const c = createCanvas(160, 160), x = c.getContext('2d', { willReadFrequently: true });
  const shape = (f, ch) => { x.clearRect(0, 0, 160, 160); x.font = `70px "${useFont(f)}"`; x.fillText(ch, 40, 100); return Buffer.from(px(c)).toString('base64'); };
  for (const f of media.listFonts()) {
    assert.ok(existsSync(path.join(MEDIA_DIR, f.file)), f.id); assert.ok(statSync(path.join(MEDIA_DIR, f.licenseFile)).size > 1000, f.id);
    const none = shape(f.id, '\u{10FFFD}');
    for (const [ch, base] of [['ğ', 'g'], ['Ğ', 'G'], ['ü', 'u'], ['Ü', 'U'], ['ş', 's'], ['Ş', 'S'], ['ı', 'x'], ['İ', 'I'], ['ö', 'o'], ['Ö', 'O'], ['ç', 'c'], ['Ç', 'C'], ['â', 'a'], ['î', 'ı'], ['û', 'u']]) { const s = shape(f.id, ch); assert.notEqual(s, none, `${f.id} ${ch}`); assert.notEqual(s, shape(f.id, base), `${f.id} ${ch}=${base}`); }
  }
});

test('cmap coverage read directly from the font files', () => {
  for (const f of media.listFonts()) {
    const b = readFileSync(path.join(MEDIA_DIR, f.file)), n = b.readUInt16BE(4); let cm = 0; for (let i = 0; i < n; i++) if (b.toString('latin1', 12 + i * 16, 16 + i * 16) === 'cmap') cm = b.readUInt32BE(12 + i * 16 + 8);
    const have = new Set(); for (let i = 0, k = b.readUInt16BE(cm + 2); i < k; i++) { const o = cm + b.readUInt32BE(cm + 4 + i * 8 + 4), fmt = b.readUInt16BE(o); if (fmt === 4) { const s = b.readUInt16BE(o + 6) / 2; for (let j = 0; j < s; j++) { const end = b.readUInt16BE(o + 14 + j * 2), st = b.readUInt16BE(o + 16 + s * 2 + j * 2), d = b.readUInt16BE(o + 16 + s * 4 + j * 2), rp = o + 16 + s * 6 + j * 2, ro = b.readUInt16BE(rp); for (const ch of 'ğĞüÜşŞıİöÖçÇâîû') { const c = ch.codePointAt(0); if (c < st || c > end) continue; let g = ro ? b.readUInt16BE(rp + ro + (c - st) * 2) : c; if (g) g = g + d & 0xffff; if (g) have.add(ch); } } } else if (fmt === 12) { const s = b.readUInt32BE(o + 12); for (let j = 0; j < s; j++) { const a = b.readUInt32BE(o + 16 + j * 12), z = b.readUInt32BE(o + 20 + j * 12); for (const ch of 'ğĞüÜşŞıİöÖçÇâîû') { const c = ch.codePointAt(0); if (c >= a && c <= z) have.add(ch); } } } }
    assert.equal(have.size, 15, f.id);
  }
});

test('Turkish text rules', () => {
  assert.equal(upperTR('ılık iğne'), 'ILIK İĞNE'); assert.deepEqual(splitNames('Ayşegül & Çağrı'), ['Ayşegül', 'Çağrı']); assert.deepEqual(splitNames('Elif ve Veli'), ['Elif', 'Veli']);
  assert.deepEqual(parseDate('12.09.2026'), { d: '12', m: 'Eylül', y: '2026', mi: 9 }); assert.equal(parseDate('3 Ağustos 2027 Salı').mi, 8);
  assert.equal(fit('Elif', { font: face('bebas-neue'), max: 50, maxW: 500 }).lines[0].str, 'ELİF');
});

for (const [name, width, height] of [['16:9', 640, 360], ['9:16', 360, 640]]) test(`every style renders ${name}: long text, empty subtitle, transparent ends, inside frame, deterministic`, () => {
  for (const s of styles) for (const [text, subtitle] of [[LONG, ''], [LONG2, 'Çırağan Sarayı, Beşiktaş / İstanbul · 12 Eylül 2026 Cumartesi'], ['Ece', '']]) {
    const a = { style: s.id, text, subtitle, width, height, fps: 25 }, t = createTitle(a), hold = t.duration * (s.id === 'film-jenerigi' ? .5 : .62), f = px(t.full(hold)), i = ink(f), tag = `${s.id} "${text.slice(0, 12)}"`;
    assert.ok(i.max > 170 && i.n > 40, `${tag} visible ${i.max} ${i.n}`);
    assert.equal(ink(px(t.full(t.timeOf(0)))).max, 0, tag + ' start'); assert.equal(ink(px(t.full(t.timeOf(t.frames - 1)))).max, 0, tag + ' end');
    let edge = 0; for (let y = 0; y < height; y++) for (const X of [0, 1, width - 2, width - 1]) edge = Math.max(edge, f[(y * width + X) * 4 + 3]); if (s.id !== 'film-jenerigi') assert.ok(edge < 150, `${tag} clipped at frame edge ${edge}`);
    if (text === 'Ece') { t.full(t.duration * .2); assert.deepEqual(Buffer.from(px(t.full(hold))), Buffer.from(px(createTitle(a).full(hold))), tag + ' deterministic'); }
  }
});

test('any style works with any font; odd inputs', () => {
  const fonts = media.listFonts(); styles.forEach((s, i) => { for (const k of [0, 17, 34]) { const f = fonts[(i + k) % fonts.length]; assert.ok(ink(px(createTitle({ style: s.id, text: 'Ayşegül & Çağrı', subtitle: 'İpek', font: f.id, width: 640, height: 360 }).full(2.6))).n > 20, `${s.id}+${f.id}`); } });
  for (const s of styles) { createTitle({ style: s.id, text: '', subtitle: '', width: 320, height: 180 }).full(1); createTitle({ style: s.id, text: '&', width: 320, height: 180, duration: .5 }).full(.25); createTitle({ style: s.id, text: 'Satır bir\nSatır iki', width: 400, height: 400, size: 2, position: 'top' }).full(1); }
  assert.throws(() => createTitle({ style: 'yok' }), /Bilinmeyen/);
});

test('position is honoured', () => {
  const mid = pos => { const d = px(createTitle({ style: 'maske-kayma', text: 'Test', position: pos, width: 640, height: 360 }).full(2)); let sx = 0, sy = 0, n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { const k = i / 4; sx += k % 640; sy += k / 640 | 0; n++; } return [sx / n / 640, sy / n / 360]; };
  assert.ok(mid('lower-left')[0] < .35 && mid('sol-alt')[1] > .7); assert.ok(mid('top')[1] < .3); const [x, y] = mid([.7, .3]); assert.ok(Math.abs(x - .7) < .05 && Math.abs(y - .3) < .08);
});

test('previewTitle returns PNG', async () => { const b = media.previewTitle({ style: 'altin-varak', text: 'Ayşegül & Çağrı', width: 640, height: 360 }, { time: 3 }); assert.equal(b.toString('latin1', 1, 4), 'PNG'); assert.equal((await loadImage(b)).width, 640); });

const decode = (file, n) => spawnSync(FF, ['-v', 'error', '-i', file, '-vf', 'scale=in_color_matrix=bt709:in_range=tv:out_range=full,format=rgba', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 }).stdout;
test('ProRes 4444 output: probe, alpha, no dark fringe on a bright background', async () => {
  const out = path.join(tmp, 'Ayşegül & Çağrı başlık.mov'), a = { style: 'imza-bant', text: 'Ayşegül & Çağrı', subtitle: 'İzmir', width: 1280, height: 720, fps: 25, duration: 2, shadow: 0, color: '#ffffff' }; let last = 0;
  const r = await media.renderTitle({ ...a, outPath: out, onProgress: p => { last = p; } }); assert.deepEqual(r, { path: out, duration: 2, width: 1280, height: 720, hasAlpha: true }); assert.equal(last, 100);
  const p = JSON.parse(spawnSync(FP, ['-v', 'error', '-show_streams', '-of', 'json', out]).stdout).streams[0];
  assert.equal(p.codec_name, 'prores'); assert.equal(p.codec_tag_string, 'ap4h'); assert.match(p.pix_fmt, /^yuva444p1[02]le$/); assert.equal(+p.nb_frames, 50); assert.equal(p.color_space, 'bt709'); assert.equal(p.width, 1280);
  const raw = decode(out), N = 1280 * 720 * 4, at = i => raw.subarray(i * N, (i + 1) * N); assert.equal(ink(at(0)).max, 0); assert.equal(ink(at(49)).max, 0);
  const t = createTitle(a), ref = px(t.full(t.timeOf(30))), got = at(30); let worst = 0, sum = 0, n = 0; // composite white text over 80 % grey: result may never fall below the background
  for (let i = 0; i < N; i += 4) { const A = ref[i + 3] / 255, B = got[i + 3] / 255; if (!A && !B) continue; for (let k = 0; k < 3; k++) { const x = ref[i + k] * A + 204 * (1 - A), y = got[i + k] * B + 204 * (1 - B); worst = Math.min(worst, y - x); sum += Math.abs(y - x); n++; } }
  assert.ok(worst > -8, `darkest deviation ${worst}`); assert.ok(sum / n < 1.2, `mean error ${sum / n}`);
});

test('render failure is reported in Turkish and leaves no file', async () => {
  await assert.rejects(media.renderTitle({ style: 'neon', text: 'a', width: 320, height: 180, duration: 1, outPath: path.join(tmp, 'x.mov'), ffmpegPath: path.join(tmp, 'yok') }), /ffmpeg/); assert.ok(!existsSync(path.join(tmp, 'x.mov')));
});

test('looks: contract keys, sane ranges, skin protected', () => {
  const K = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'saturation', 'vibrance', 'fadedFilm', 'sharpen'];
  for (const l of JSON.parse(readFileSync(path.join(MEDIA_DIR, 'looks.json'), 'utf8'))) {
    assert.deepEqual(Object.keys(l.params), K, l.id); const p = l.params; assert.ok(Math.abs(p.exposure) <= .5 && p.saturation >= 0 && p.saturation <= 125 && p.fadedFilm >= 0 && p.fadedFilm <= 50, l.id); for (const k of K.slice(1, 8)) assert.ok(Math.abs(p[k]) <= 40, `${l.id} ${k}`);
    if (p.saturation) for (const s of [[.93, .76, .64], [.85, .63, .49], [.54, .33, .22]]) { const [r, g, b] = grade(s, p, l.lutExtras); assert.ok(r > g && g > b, `${l.id} skin hue`); assert.ok((g - b) / (r - b) > .2 && (g - b) / (r - b) < .75, `${l.id} skin ${(g - b) / (r - b)}`); }
  }
  const id = grade([.2, .5, .8], { saturation: 100 }); [.2, .5, .8].forEach((v, i) => assert.ok(Math.abs(id[i] - v) < 1e-6));
});
test('cubes: 33 points, in range, neutral axis monotonic', () => {
  for (const l of media.listLooks()) { const c = readCube(media.lutPath(l.id)); assert.equal(c.size, 33, l.id); assert.equal(c.data.length, 33 ** 3 * 3, l.id); for (const v of c.data) assert.ok(v >= 0 && v <= 1); let prev = -1; for (let i = 0; i < 33; i++) { const k = (i + i * 33 + i * 33 * 33) * 3, y = .2126 * c.data[k] + .7152 * c.data[k + 1] + .0722 * c.data[k + 2]; assert.ok(y >= prev - 2e-4, `${l.id} ${i}`); prev = y; } }
  const f = media.lutPath('altin-saat').replace(/\\/g, '/').replace(/:/g, '\\:'); assert.equal(spawnSync(FF, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64:d=0.1', '-vf', `lut3d=${f}`, '-f', 'null', '-']).status, 0);
});

test('overlays: deterministic by seed, visible, seamless loop', () => {
  for (const o of media.listOverlays()) for (const [width, height] of [[640, 360], [360, 640]]) {
    assert.ok(['screen', 'normal'].includes(o.blend)); const a = { id: o.id, width, height, duration: 8, fps: 25, seed: 5 }, A = createOverlay(a), d = Buffer.from(px(A.paint(4))), i = ink(d); assert.ok(o.blend === 'screen' ? d.some((v, k) => k % 4 < 3 && v > 60) : i.max > 15, o.id); assert.deepEqual(d, Buffer.from(px(createOverlay(a).paint(4))), o.id);
    if (!A.still && !['sinema-bantlari', 'altin-cerceve', 'kamera-vizoru'].includes(o.id)) assert.notDeepEqual(d, Buffer.from(px(createOverlay({ ...a, seed: 6 }).paint(4))), o.id + ' seed');
    if (A.loop && !A.still && !['film-greni', 'eski-film'].includes(o.id)) { const p = px(createOverlay(a).paint(0)), q = px(createOverlay(a).paint(8)); let s = 0; for (let k = 0; k < p.length; k++) s += Math.abs(p[k] - q[k]); assert.ok(s / p.length < 1.2, `${o.id} loop ${s / p.length}`); }
  }
});
test('overlay files: screen, alpha and looped long clip', async () => {
  for (const [id, duration, prof, frames] of [['kar', 1, 'apcn', 25], ['gul-yapraklari', 1, 'ap4h', 25], ['vinyet', 24, 'ap4h', 600]]) {
    const outPath = path.join(tmp, id + '.mov'), r = await media.renderOverlay({ id, duration, width: 640, height: 360, fps: 25, seed: 2, outPath }); assert.equal(r.path, outPath); assert.equal(r.blend, media.listOverlays().find(o => o.id === id).blend);
    const s = JSON.parse(spawnSync(FP, ['-v', 'error', '-show_streams', '-of', 'json', outPath]).stdout).streams[0]; assert.equal(s.codec_tag_string, prof); assert.equal(+s.nb_frames, frames, id); assert.ok(Math.abs(+s.duration - duration) < .05, id + s.duration);
  }
  assert.equal(media.previewOverlay({ id: 'kar', width: 320, height: 180 }, { time: 1 }).toString('latin1', 1, 4), 'PNG');
});
