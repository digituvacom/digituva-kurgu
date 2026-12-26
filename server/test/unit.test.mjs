import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { beatWav, ff, scene, speech, tmp } from './helpers.mjs';
const dir = tmp(); process.env.DIGITUVA_WORKDIR = path.join(dir, 'iş klasörü');
const { analyzeFile, analyzeSet, listVideos, statsBetween } = await import('../src/analyze.mjs');
const { globalShift } = await import('../src/frames.mjs');
const { analyzeMusic, gainAt, layoutSongs, renderMusicMix } = await import('../src/music.mjs');
const { buildPlan, checkPlan, fit } = await import('../src/plan.mjs');
const { chooseReference, combine, desired, toParams, renderSlowMotion } = await import('../src/color.mjs');
const { overviewSheet } = await import('../src/contact.mjs');
const { probe } = await import('../src/analyze.mjs');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const P = (n) => path.join(dir, n);

test('analiz: Türkçe yol, ses olayı, önbellek, değişmeyen kaynak', async () => {
  const f = scene(P('gelin çıkışı ğüş.mp4'), { dur: 12, audio: speech(3, 9, 12), created: '2026-06-01T12:00:00Z' }); const before = fs.statSync(f).mtimeMs;
  const a = await analyzeFile(f); assert.equal(a.width, 640); assert.equal(a.fps, 25); assert.equal(a.createdAt, Date.parse('2026-06-01T12:00:00Z')); assert.ok(a.segments.length >= 1 && a.segments[0].end - a.segments[0].start > 9, JSON.stringify(a.segments)); assert.ok(a.stats.skin > 0.03, `ten ${a.stats.skin}`);
  const e = a.audio.events.find((x) => x.kind === 'konuşma'); assert.ok(e && e.start >= 2 && e.end <= 10, JSON.stringify(a.audio)); assert.equal(a.cached, false); assert.equal((await analyzeFile(f)).cached, true); assert.equal(fs.statSync(f).mtimeMs, before);
});
test('analiz: karanlık, bulanık, log, kesme ve döndürme', async () => {
  const dark = await analyzeFile(scene(P('karanlık.mp4'), { cast: 'eq=brightness=-0.42' })); assert.ok(dark.samples.every((s) => s.why.includes('karanlık')));
  const blur = await analyzeFile(scene(P('bulanık.mp4'), { cast: 'gblur=sigma=12' })); const sharp = await analyzeFile(scene(P('net.mp4'))); assert.ok(blur.score < sharp.score - 0.15, `${blur.score} ${sharp.score}`); assert.ok(blur.samples[2].why.includes('bulanık'));
  const lg = await analyzeFile(scene(P('log.mp4'), { cast: 'eq=contrast=0.4:saturation=0.4:brightness=0.02' })); assert.ok(lg.flags.includes('log'), JSON.stringify(lg.stats)); assert.ok(!sharp.flags.includes('log'));
  ff(['-i', P('net.mp4'), '-f', 'lavfi', '-i', 'mandelbrot=s=640x360:r=25', '-filter_complex', '[1:v]trim=duration=5,setsar=1,format=yuv420p[b];[0:v]setsar=1[a];[a][b]concat', '-c:v', 'libx264', '-preset', 'ultrafast', P('iki plan.mp4')]);
  const two = await analyzeFile(P('iki plan.mp4')); assert.ok(two.cuts.some((c) => Math.abs(c - 6) < 0.5), JSON.stringify(two.cuts)); assert.ok(two.segments.every((s) => s.end <= 6.2 || s.start >= 5.8));
  ff(['-display_rotation', '90', '-i', P('net.mp4'), '-c', 'copy', P('dönük.mp4')]); const rot = await analyzeFile(P('dönük.mp4')); assert.deepEqual([rot.width, rot.height], [360, 640]); assert.ok(rot.flags.includes('dikey'));
});
test('analiz: uzun dosya arama ile örneklenir, bozuk dosya atlanır', async () => {
  const d = path.join(dir, 'alt klasör'); fs.mkdirSync(d); scene(path.join(d, 'uzun.mp4'), { dur: 4, size: '1920x1080', fps: 50, extra: ['-g', '50'] }); ff(['-stream_loop', '40', '-i', path.join(d, 'uzun.mp4'), '-c', 'copy', '-t', '150', path.join(d, 'uzun kayıt.mp4')]); fs.rmSync(path.join(d, 'uzun.mp4')); fs.writeFileSync(path.join(d, 'bozuk.mp4'), 'x'); fs.writeFileSync(path.join(d, 'GX01.LRV'), 'x');
  const r = await analyzeSet({ folder: d }); assert.equal(r.clips.length, 1); assert.equal(r.skipped.length, 1); assert.ok(r.clips[0].samples.length < 80 && r.clips[0].samples.length > 30); assert.throws(() => listVideos({ folder: path.join(d, 'yok') }), /bulunamadı/);
});
test('titreme: kaydırma ölçümü', () => { const w = 160, h = 90; const g = (dx, dy) => Uint8Array.from({ length: w * h }, (_, i) => { const x = (i % w) + dx, y = ((i / w) | 0) + dy; return 128 + 60 * Math.sin(x / 7) + 50 * Math.cos(y / 5) + (x > 80 ? 15 : 0); }); const [x, y] = globalShift(g(0, 0), g(-4, 2), w, h); assert.ok(Math.abs(Math.abs(x) - 4 / w) < 0.006 && Math.abs(Math.abs(y) - 2 / h) < 0.011, `${x * w} ${y * h}`); });

test('müzik: tempo ve vuruşlar', async () => { for (const bpm of [84, 100, 128]) { const m = await analyzeMusic(beatWav(P(`müzik ${bpm}.wav`), bpm)); assert.ok(Math.abs(m.bpm - bpm) < 0.6, `${bpm} -> ${m.bpm}`); const p = 60 / bpm; const off = m.beats.slice(4, -4).map((b) => Math.abs(b / p - Math.round(b / p)) * p); assert.ok(off.reduce((a, b) => a + b) / off.length < 0.025, 'vuruş kayması'); } });
test('müzik: döngü, kısma, üzerine yazmama', async () => {
  const s = await analyzeMusic(P('müzik 100.wav')); const g = layoutSongs([s], 100); assert.ok(g.parts.length >= 3); for (let i = 1; i < g.beats.length; i++) { const d = g.beats[i] - g.beats[i - 1]; assert.ok(d > 0.14 && d < 1.3, `${d}`); }
  const out = P('karışım.wav'); await renderMusicMix({ songs: [s], length: 90, duck: [{ start: 30, end: 50 }], outPath: out }); assert.equal(fs.statSync(out).size, 44 + 90 * 48000 * 4); const rms = (a, b) => { const buf = fs.readFileSync(out); let e = 0, n = 0; for (let i = 44 + a * 192000; i < 44 + b * 192000; i += 4) { e += buf.readInt16LE(i) ** 2; n++; } return Math.sqrt(e / n); };
  assert.ok(rms(35, 45) < rms(15, 25) * 0.3); assert.ok(rms(89.8, 90) < rms(15, 25) * 0.2); await assert.rejects(renderMusicMix({ songs: [s], length: 5, outPath: out }), /zaten var/); assert.equal(gainAt(40, { length: 90, duck: [{ start: 30, end: 50 }], duckDb: -20 }), 0.1);
});

const mk = (n) => Array.from({ length: n }, (_, i) => ({ no: i + 1, path: `/v/${i}.mp4`, name: `${i}.mp4`, width: 3840, height: 2160, fps: [25, 50, 29.97][i % 3], duration: 20 + (i % 7) * 9, createdAt: i * 60000 + (i > n / 2 ? 3.6e6 : 0), hasAudio: true, flags: i === 3 ? ['log'] : [], cuts: [], audio: { events: i % 4 === 0 ? [{ kind: 'konuşma', start: 3, end: 9 }] : [] }, segments: [{ start: 0.5, end: 18 + (i % 7) * 9, score: 0.6, best: 6, bestScore: 0.8, reasons: ['net'] }], samples: Array.from({ length: 10 }, (_, k) => ({ t: k * 2 + 1, score: 0.5 + ((i * 7 + k * 3) % 10) / 25, skin: 0.05, skinX: 0.3, why: [] })) }));
const beats = Array.from({ length: 1200 }, (_, i) => i * 0.5); const music = { beats, energy: [] };
test('plan: her şablonda çakışma yok, kaynak içinde, belirlenimci', () => {
  for (const [template, n, dur] of [['dugun_filmi', 80, 300], ['klip', 80, 180], ['reels', 30, 60], ['uzun_film', 80, null], ['klip', 1, null]]) for (const m of [music, null]) {
    const o = { clips: mk(n), template, music: m, titles: { names: 'Ayşe & Çağrı', date: '12.09.2026', closing: 'Mutluluklar' }, overlays: [{ id: 'a', start: 2 }, { id: 'b', start: 3 }] }; const p = buildPlan(o); assert.deepEqual(checkPlan(p), []); assert.equal(JSON.stringify(p), JSON.stringify(buildPlan(o))); if (dur) assert.ok(Math.abs(p.sequence.duration - dur) < dur * 0.05, `${template} ${p.sequence.duration}`);
    if (m && template === 'klip' && n > 1) { assert.ok(p.stats.cutsOnBeat >= p.clips.length - 1); for (const c of p.clips.slice(1)) assert.ok(Math.abs(c.start * 2 - Math.round(c.start * 2)) < 0.05); } assert.equal(p.overlays.length, 1);
  }
});
test('plan: sahneler, mutlaka olacaklar, ağır çekim, nikah sesi', () => {
  const p = buildPlan({ clips: mk(80), template: 'dugun_filmi', music, scenes: [{ clip: 1, label: 'hazırlık' }, { clip: 60, label: 'nikah' }, { clip: 33, label: 'ilk_dans' }, { clip: 78, label: 'final' }], mustInclude: [{ clip: 61, time: 4, duration: 9, label: 'evet', scene: 'nikah' }], slowMotion: [{ clip: 50, start: 2, end: 4 }] });
  assert.deepEqual(checkPlan(p), []); assert.deepEqual(p.stats.scenes, ['hazırlık', 'nikah', 'ilk_dans', 'final']); const yes = p.clips.find((c) => c.label === 'evet'); assert.ok(yes.clipNo === 61 && yes.in <= 4.05 && yes.out >= 12.9 && yes.keepAudio); assert.ok(p.music.duck.some((d) => d.start === yes.start && d.end === yes.end)); const s = p.clips.find((c) => c.slow); assert.ok(s.in === 0 && Math.abs(s.out - 4) < 0.6);
  const order = p.clips.map((c) => ['hazırlık', 'nikah', 'ilk_dans', 'final'].indexOf(c.scene)); assert.deepEqual(order, [...order].sort((a, b) => a - b)); for (const t of p.transitions) assert.ok(p.clips.some((c) => c.start === t.start));
  assert.throws(() => buildPlan({ clips: mk(3), template: 'klip', mustInclude: [{ clip: 99, time: 1 }] }), /yok/); assert.throws(() => buildPlan({ clips: mk(3), template: 'klip', mustInclude: [{ clip: 1, time: 999 }] }), /saniye yok/);
});
test('plan: uzun film iyi bölümlerin hepsini tutar', () => { const p = buildPlan({ clips: mk(80), template: 'uzun_film' }); assert.equal(p.clips.length, 80); assert.ok(p.clips.every((c, i) => c.clipNo === i + 1 && c.keepAudio)); });
test('çerçeve: yatay kaynak dikey ekrana dolar', () => { const f = fit(3840, 2160, 1080, 1920, 0.1); assert.equal(f.scale, 88.89); assert.ok(f.position[0] > 0.5 && f.position[0] - (3840 * 0.8889) / 1080 / 2 <= 0.001); assert.ok(fit(1080, 1920, 1920, 1080).bars); });

test('renk: yön, sınır, görünümle toplama', async () => {
  const ref = await analyzeFile(P('net.mp4')); const warm = await analyzeFile(scene(P('sarı.mp4'), { cast: 'colorchannelmixer=rr=1.12:bb=0.72' })); const dim = await analyzeFile(scene(P('loş.mp4'), { cast: 'colorchannelmixer=rr=0.6:gg=0.6:bb=0.6' })); const st = [ref, warm, dim].map((c) => statsBetween(c, 0, 6));
  assert.equal(chooseReference(st), 0); const a = toParams(desired(st[1], st[0])), b = toParams(desired(st[2], st[0])); assert.ok(a.temperature < -15, JSON.stringify(a)); assert.ok(b.exposure > 0.7 && b.exposure <= 2.5, JSON.stringify(b)); assert.deepEqual(combine({ exposure: 1, saturation: 110 }, { saturation: 90, contrast: 5 }), { exposure: 1, saturation: 100, contrast: 5 });
});
test('ağır çekim ve kare tablosu', async () => {
  const r = await renderSlowMotion({ file: P('net.mp4'), srcIn: 1, srcOut: 3, factor: 2, fps: 25, srcFps: 25 }); assert.equal(r.smooth, false); assert.ok(Math.abs((await probe(r.path)).duration - 4) < 0.15); const clips = [await analyzeFile(P('net.mp4')), await analyzeFile(P('dönük.mp4'))].map((c, i) => ({ ...c, no: i + 1 })); const s = await overviewSheet(clips, { framesPerClip: 6 }); assert.equal(s.tiles.length, 12); const jpg = Buffer.from(s.image.data, 'base64'); assert.equal(jpg.readUInt16BE(0), 0xffd8); assert.ok(jpg.length < 1e6); assert.equal(s.image.failed.length, 0); if (process.env.SAVE_SHEET) fs.writeFileSync(process.env.SAVE_SHEET, jpg);
});
