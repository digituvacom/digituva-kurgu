// Library files: the real panel on its Premiere mock asks, the server draws with the real media module and ffmpeg.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { freePort, tmp } from './helpers.mjs';

const dir = tmp('digituva şablon ğış'); process.env.DIGITUVA_WORKDIR = dir; process.env.DIGITUVA_TOKEN = 'k'.repeat(48);
const { Templates } = await import('../src/templates.mjs'); const { Bridge } = await import('../src/bridge.mjs'); const { RealPanel, T, mediaInfo } = await import('./real-panel.mjs');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const size = { width: 320, height: 180, fps: 25 };
const make = () => { const seen = []; const t = new Templates({ send: (e) => seen.push(e) }); return { t, seen, last: () => seen.at(-1) }; };
/** RGBA of one frame, through the finished file. */
const frame = (file, at) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 });

test('ışık efekti gerçekten saydam: bırakınca altındaki görüntüyü kapatmaz', async () => {
  const { t, last } = make(); await t.request({ key: 'a', kind: 'overlay', id: 'altin-bokeh', duration: 2, ...size });
  assert.equal(last().state, 'ready', JSON.stringify(last())); const px = frame(last().path, 1); const alpha = []; for (let i = 3; i < px.length; i += 4) alpha.push(px[i]);
  assert.equal(alpha.length, 320 * 180); assert.ok(alpha.filter((a) => a < 40).length > alpha.length * 0.3, 'zemin saydam değil'); assert.ok(alpha.some((a) => a > 60), 'ışık yok');
  const info = mediaInfo(last().path); assert.ok(Math.abs(info.duration - 2) < 0.05);
});
test('yazı: aynı ayar ikinci kez çizilmez, farklı yazı ayrı dosya olur', async () => {
  const { t, seen, last } = make(); const ask = (key, text) => t.request({ key, kind: 'title', id: 'ipek-imza', text, duration: 1, ...size });
  await Promise.all([ask('1', 'Çağrı & Işıl'), ask('2', 'Çağrı & Işıl')]); const ready = seen.filter((e) => e.state === 'ready'); assert.deepEqual(ready.map((e) => e.key).sort(), ['1', '2']); assert.equal(ready[0].path, ready[1].path);
  const at = fs.statSync(ready[0].path).mtimeMs; seen.length = 0; await ask('3', 'Çağrı & Işıl'); assert.deepEqual(seen.map((e) => e.state), ['ready']); assert.equal(fs.statSync(ready[0].path).mtimeMs, at);
  await ask('4', 'Elif / Mert: "son?"'); assert.equal(last().state, 'ready'); assert.notEqual(last().path, ready[0].path); assert.deepEqual(fs.readdirSync(path.join(dir, 'sablonlar')).filter((f) => f.includes('yarim')), []);
});
test('hatalı istekler Türkçe açıklanır, sunucu düşmez', async () => {
  const { t, seen, last } = make();
  for (const [m, want] of [[{ kind: 'title', id: 'yok', text: 'a' }, /sürümde yok/], [{ kind: 'title', id: 'ipek-imza', text: '  ' }, /yazıyı girin/], [{ kind: 'overlay', id: '../../etc' }, /sürümde yok/], [{ kind: 'x' }, /Bilinmeyen/]]) { await t.request({ key: 'k', ...m }); assert.equal(last().state, 'failed'); assert.match(last().error, want); }
  const n = seen.length; await t.request(null); await t.request({}); assert.equal(seen.length, n); // nobody to answer
  const job = t.request({ key: 'z', kind: 'overlay', id: 'kar', duration: 20, ...size }); setTimeout(() => t.close(), 300); await job; assert.ok(!seen.some((e) => e.key === 'z' && e.state === 'ready')); assert.equal(t.busy(), false);
});
test('uçtan uca: panel ister, sunucu çizer, panel oynatma çubuğuna koyar', async () => {
  let templates; const bridge = new Bridge({ port: await freePort(), token: process.env.DIGITUVA_TOKEN, onRequest: (m) => templates.request(m) }); templates = new Templates({ send: (e) => bridge.event(e) }); await bridge.start();
  const p = await new RealPanel({ port: bridge.port }).connect(); const seq = p.host.addSequence('Kına'); seq.playhead = 3 * T;
  const spot = (await p.run('template_target', {})).result; assert.ok(p.bridge.template({ key: 'e2e', kind: 'title', id: 'neon', text: 'Kına Gecesi', duration: 1, width: spot.width, height: spot.height, fps: spot.fps }));
  let ready; for (let i = 0; i < 600 && !ready; i++) { await new Promise((r) => setTimeout(r, 50)); ready = p.events.find((e) => e.type === 'template' && e.state !== 'drawing'); } assert.equal(ready?.state, 'ready', JSON.stringify(ready));
  const r = await p.run('insert_template', { path: ready.path, start: spot.playhead, duration: ready.duration, bin: 'Digituva Kurgu/Şablonlar' }); assert.ok(r.ok, r.error); assert.deepEqual([r.result.track, r.result.start, r.result.end], [1, 3, 4]); assert.equal(seq.video[1].items.length, 1);
  p.stop(); bridge.close();
});
