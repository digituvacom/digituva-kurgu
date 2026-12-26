// One test per defect found in the independent review.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { ff, scene, tmp } from './helpers.mjs';
const dir = tmp('digituva inceleme ğış'); process.env.DIGITUVA_WORKDIR = path.join(dir, 'iş'); const P = (n) => path.join(dir, n);
const { UserError, discard, longPath, readJson, samePath, writeJson } = await import('../src/util.mjs'); const { analyzeFile, listVideos, probe } = await import('../src/analyze.mjs');
const { matchColors, renderSlowMotion } = await import('../src/color.mjs'); const { Panel, exportFrame, runAutoEdit } = await import('../src/autoedit.mjs'); const { Jobs } = await import('../src/jobs.mjs'); const { buildPlan } = await import('../src/plan.mjs');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('Windows: uzun yol öneki, yol karşılaştırma', () => {
  const long = `C:\\Düğün\\${'a'.repeat(260)}.mp4`; assert.equal(longPath(long, 'win32'), `\\\\?\\${long}`); assert.equal(longPath('C:\\kısa.mp4', 'win32'), 'C:\\kısa.mp4'); assert.equal(longPath(`setpts=${'x'.repeat(300)}`, 'win32'), `setpts=${'x'.repeat(300)}`); assert.ok(longPath(`\\\\nas\\pay\\${'a'.repeat(260)}`, 'win32').startsWith('\\\\?\\UNC\\nas\\pay\\'));
  assert.ok(samePath('C:/Çekim/a.MP4', 'c:\\çekim\\A.mp4', 'win32')); assert.ok(!samePath('/a/B', '/a/b', 'linux'));
});
test('kilitli geçici dosya ya da kayıt işi düşürmez', () => {
  const d = P('dolu'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'x'), '1'); assert.doesNotThrow(() => discard(d, undefined, P('yok'))); assert.doesNotThrow(() => writeJson(d, { a: 1 })); assert.ok(fs.existsSync(path.join(d, 'x'))); writeJson(P('a.json'), { a: 2 }); assert.deepEqual(readJson(P('a.json')), { a: 2 }); assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
});
test('süre görüntünün süresidir, daha uzun sesin değil', async () => {
  scene(P('g.mp4'), { dur: 4 }); ff(['-i', P('g.mp4'), '-f', 'lavfi', '-i', 'sine=d=5', '-c:v', 'copy', '-c:a', 'aac', P('uzun ses.mp4')]); assert.ok(Math.abs((await probe(P('uzun ses.mp4'))).duration - 4) < 0.05);
});
test('bağlantı (OneDrive) dosyaları bulunur, döngü sonsuza gitmez', () => { const d = P('bağ'); fs.mkdirSync(d); fs.symlinkSync(P('g.mp4'), path.join(d, 'bağlı.mp4')); fs.symlinkSync(d, path.join(d, 'döngü')); assert.deepEqual(listVideos({ folder: d }).files.map((f) => path.basename(f)), ['bağlı.mp4']); });
test('ağır çekim istenen süreyi tam doldurur (siyah kare yok)', async () => {
  scene(P('elli.mp4'), { dur: 4, fps: 50 }); for (const [file, srcFps] of [['g.mp4', 25], ['elli.mp4', 50]]) for (const [a, b] of [[1, 2], [2, 4]]) for (const fps of [25, 24000 / 1001]) { const r = await renderSlowMotion({ file: P(file), srcIn: a, srcOut: b, factor: 2, fps, srcFps, srcDur: 4 }); const d = (await probe(r.path)).duration; assert.ok(d >= Math.floor((b - a) * 2 * fps) / fps - 0.002, `${file} ${a}-${b} ${fps}: ${d}`); }
});
test('kare alınamıyorsa renk denetimi dakikalarca denemez', async () => {
  const a = await analyzeFile(P('g.mp4')); let n = 0; const items = Array.from({ length: 30 }, (_, i) => ({ track: 0, start: i, end: i + 1, file: P('g.mp4'), in: 1, srcW: 640, srcH: 360, stats: a.stats, name: 'g' }));
  const r = await matchColors({ items, seqW: 1920, seqH: 1080, io: { setColor: async (x) => ({ results: x.map(() => ({ ok: true })) }), exportFrame: async () => { n++; throw new UserError('yok', 'EXPORT_FAILED'); } } }); assert.equal(n, 4); assert.ok(r.warnings.some((w) => /^30 klipte/.test(w.text)), JSON.stringify(r.warnings));
});
test('dışa aktarılan kareyi panel göremese de sunucu bulur', async () => { const p = P('kare.png'); const r = await exportFrame(async () => { setTimeout(() => fs.writeFileSync(`${p}.png`, 'x'), 300); return { path: p, verified: false }; }, { path: p }); assert.equal(r.path, `${p}.png`); await assert.rejects(exportFrame(async () => { throw new UserError('yok', 'EXPORT_FAILED'); }, { path: P('hiç.png') }), /yok/); });
test('kopmadan sonra başka bir klip "yerleşti" sayılmaz', async () => {
  const sent = []; let first = true; const bridge = { waitForPanel: async () => true, call: async (cmd, args) => { if (cmd === 'timeline_info') return { video: [{ track: 0, items: [{ path: '/v/a.mp4', start: 0 }, { path: '/v/başka.mp4', start: 5 }] }], audio: [] }; if (first) { first = false; throw new UserError('koptu', 'BAGLANTI_KOPTU'); } sent.push(...args.clips); return { placed: args.clips.map(() => ({ ok: false, error: 'dolu' })) }; } };
  const r = await new Panel(bridge, null, 's').place([{ path: '/v/a.mp4', start: 0, in: 0, out: 5, videoTrack: 0 }, { path: '/v/b.mp4', start: 5, in: 0, out: 5, videoTrack: 0 }]); assert.deepEqual(sent.map((c) => c.path), ['/v/b.mp4']); assert.deepEqual(r.placed.map((p) => p.ok), [true, false]);
});
test('yarım kalan sekans: doluysa kullanılmaz, boşsa gerçek boyutuyla planlanır', async () => {
  for (const full of [true, false]) {
    const made = []; const placed = []; const bridge = { ensure: async () => {}, waitForPanel: async () => true, event() {}, call: async (cmd, a) => {
      if (cmd === 'import_files') return { items: a.paths.map((p) => ({ path: p, id: p })), failed: [] }; if (cmd === 'project_info') return { sequences: made.map((n) => ({ id: n, name: n })) };
      if (cmd === 'create_sequence') { made.push(a.name); if (made.length === 1) throw new UserError('ayar olmadı', 'SETTINGS_REJECTED'); return { id: a.name, name: a.name, width: 1920, height: 1080, fps: 25 }; }
      if (cmd === 'timeline_info') return { id: a.sequence, name: a.sequence, width: 640, height: 360, fps: 25, video: [{ track: 0, items: full && a.sequence === made[0] ? [{ path: 'x', start: 0 }] : [] }], audio: [] }; if (cmd === 'place_clips') { placed.push(a.sequence); return { placed: a.clips.map((c) => ({ ok: true, start: c.start })) }; } return { results: [] };
    } };
    const r = await runAutoEdit({ files: [P('g.mp4')], template: 'klip', matchColors: false, transitions: 'none' }, { bridge, progress() {} }); assert.equal(made.length, full ? 2 : 1); assert.ok(placed.every((s) => s === made.at(-1))); assert.equal(r.boyut, full ? '1920x1080' : '640x360');
  }
});
test('hatalı ve iptal edilen iş panele "bitti" diye bildirilir', async () => { const seen = []; const jobs = new Jobs({ onProgress: (j) => seen.push(!!j.finishedAt) }); await jobs.start('x', async ({ progress }) => { progress(10, 'a'); throw new UserError('olmadı'); }).done; assert.deepEqual([seen[0], seen.at(-1)], [false, true]); });
test('klip yolu Claude tarafından farklı yazılsa da bulunur', () => { const c = { no: 1, path: '/v/ğ.mp4'.normalize('NFD'), name: 'x', width: 1920, height: 1080, fps: 25, duration: 9, createdAt: 0, hasAudio: false, flags: [], cuts: [], segments: [{ start: 0, end: 9, score: 1, best: 4, bestScore: 1, reasons: [] }], samples: [{ t: 1, score: 1, skin: 0, why: [] }] }; assert.ok(buildPlan({ clips: [c], template: 'klip', mustInclude: [{ clip: '/v/ğ.mp4'.normalize('NFC'), time: 2 }] }).clips.length); });
