// Server against the real panel code: argument names, result shapes and the finished timeline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { beatWav, ff, freePort, scene, speech, tmp } from './helpers.mjs';
import { RealPanel, T, mediaInfo } from './real-panel.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)); const dir = tmp('digituva gerçek panel ğış'); const footage = path.join(dir, 'Gülşah & Çağrı – düğün', 'uzun bir klasör adı '.repeat(6).trim()); const open = [];
const at = (m) => `2026-09-12T12:${String(m).padStart(2, '0')}:00Z`; let song;
async function start(work, panel = {}) {
  const port = await freePort(); const c = new Client({ name: 't', version: '1' }); await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(here, '..', 'src', 'index.mjs')], env: { ...process.env, DIGITUVA_PORT: String(port), DIGITUVA_WORKDIR: path.join(dir, work), DIGITUVA_MEDIA: path.join(here, 'fake-media.mjs') }, stderr: 'ignore' }));
  const p = await new RealPanel({ port, ...panel }).connect(); const call = async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 60000 }); const text = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); let data; try { data = JSON.parse(text); } catch { data = text; } return { data, text, isError: !!r.isError, image: r.content.find((x) => x.type === 'image') }; };
  const edit = async (args) => { const j = await call('start_auto_edit', args); if (j.isError) return { durum: 'hata', hata: j.text }; for (;;) { const r = (await call('job_status', { job_id: j.data.job_id, wait_seconds: 20 })).data; if (r.durum !== 'çalışıyor') return r; } }; const s = { c, p, call, edit }; open.push(s); return s;
}
before(() => {
  fs.mkdirSync(footage, { recursive: true }); const f = (n) => path.join(footage, n);
  scene(f('01 hazırlık.mp4'), { dur: 9, created: at(0), fps: '24000/1001' }); scene(f('02 giriş.mp4'), { dur: 8, created: at(5), fps: '30000/1001', cast: 'colorchannelmixer=rr=1.12:bb=0.74' });
  scene(f('tek ses.mp4'), { dur: 12, audio: speech(1, 11, 12) }); ff(['-i', f('tek ses.mp4'), '-map', '0:v', '-map', '0:a', '-map', '0:a', '-map', '0:a', '-map', '0:a', '-c:v', 'copy', '-c:a', 'pcm_s16le', '-metadata', `creation_time=${at(10)}`, f('03 nikâh (4 kanal).mov')]); fs.rmSync(f('tek ses.mp4'));
  scene(f('04 dikey şölen.mp4'), { dur: 8, size: '360x640', created: at(20) }); scene(f('05 ilk dans.mp4'), { dur: 8, fps: 50, created: at(30), audio: speech(1, 7, 8) }); scene(f('06 son.mp4'), { dur: 8, created: at(40), audio: speech(1, 7, 8) });
  song = beatWav(path.join(dir, 'kısa müzik.wav'), 120, 14);
});
after(async () => { for (const s of open) { s.p.stop(); await s.c.close().catch(() => {}); } fs.rmSync(dir, { recursive: true, force: true }); });

function assertFilm(p) {
  const v = p.view(); const main = v.video[0]; assert.ok(main.length, 'boş'); const frame = 1 / v.fps; assert.ok(main[0].start === 0); for (let i = 1; i < main.length; i++) assert.ok(Math.abs(main[i].start - main[i - 1].end) < 1e-6, `boşluk ${main[i - 1].end}-${main[i].start}`);
  for (const c of [...v.video, ...v.audio].flat()) { assert.ok(c.in >= -1e-6 && c.out <= c.length + 1e-6, `kaynak dışı ${path.basename(c.path)} ${c.in}-${c.out}/${c.length}`); assert.ok(c.end <= main.at(-1).end + frame + 1e-6, 'film sonunda artık klip'); }
  for (const a of v.audio[0]) { const pic = main.find((c) => Math.abs(c.start - a.start) < 1e-6); assert.ok(pic && pic.path === a.path && Math.abs(pic.in - a.in) < 1e-6 && Math.abs(pic.end - a.end) < 1e-6, 'ses görüntüsünden ayrı'); }
  const walk = (f) => f.children.flatMap((c) => (c.children ? walk(c) : [c])); for (const m of walk(p.host.project.root)) assert.equal(m.marks, null, 'proje öğesinde işaret kaldı'); assert.equal(p.host.project.saved, 0); return v;
}
const scenes = ['hazırlık', 'giriş', 'nikah', 'eğlence', 'ilk_dans', 'final'].map((label, i) => ({ clip: i + 1, label }));

for (const [title, options] of [['sıradan', {}], ['kötümser', { floorMarks: true, overwriteCreatesTracks: false, readMarksAt: 'create' }]]) test(`gerçek panel: tam düğün filmi (${title} Premiere)`, async () => {
  const s = await start(`film ${title}`, { options }); const stats = () => fs.readdirSync(footage).map((f) => { const x = fs.statSync(path.join(footage, f)); return [x.size, x.mtimeMs]; }); const before = stats();
  const r = await s.edit({ folder: footage, template: 'dugun_filmi', target_duration: 180, music: song, look: 'sicak', scenes, titles: { names: 'Gülşah & Çağrı', closing: 'Teşekkürler' }, must_include: [{ clip: 3, time: 3, duration: 5 }], slow_motion: [{ clip: 5, start: 2, end: 4 }, { clip: 1, start: 7, end: 9 }], overlays: [{ id: 'isik', start: 9, duration: 3 }] });
  assert.equal(r.durum, 'bitti', JSON.stringify(r)); assert.deepEqual(s.p.failures, []); const v = assertFilm(s.p); assert.deepEqual([v.width, v.height, v.fps], [1920, 1080, 25]); assert.equal(r.sonuc.yerlesen_klip.split('/')[0], String(v.video[0].length));
  const manual = r.sonuc.uyarilar.filter((w) => w.severity === 'elle').map((w) => w.text); assert.ok(manual.some((x) => /Dikey/.test(x))); assert.ok(manual.every((x) => /Dikey|ara kareler/.test(x)), manual.join('\n')); assert.equal(v.markers.length, manual.length);
  // the four-channel wedding vow keeps all its channels; the music moved to the first empty track and covers the film
  const m = r.sonuc.muzik_parcasi; assert.equal(m, options.overwriteCreatesTracks === false ? 3 : 4); assert.equal(v.audio[m].length, 1); assert.ok(v.audio[m][0].start === 0 && Math.abs(v.audio[m][0].end - v.video[0].at(-1).end) < 0.05); assert.equal(v.audio[1].filter((c) => /nikâh/.test(c.path)).length, v.audio[0].filter((c) => /nikâh/.test(c.path)).length);
  const plan = JSON.parse(fs.readFileSync(r.sonuc.plan_dosyasi)); assert.equal(v.transitions, plan.transitions.length); for (const d of plan.music.duck) assert.ok(v.audio[0].some((a) => Math.abs(a.start - d.start) < 0.03 && Math.abs(a.end - d.end) < 0.03), 'kısma yanlış yerde');
  assert.equal(v.video[1][0].blend, 22); assert.equal(v.video[2].length, 2); const k = r.sonuc.renk.tepki_katsayilari; assert.ok(k.stops > 0.3 && r.sonuc.renk.dogrulanan >= 5, JSON.stringify(r.sonuc.renk)); assert.deepEqual(stats(), before);
  assert.ok((await s.call('show_timeline', { count: 3 })).image);
});

test('gerçek panel: her araç panelin anladığı biçimde çağırır', async () => {
  const s = await start('araçlar', { blind: true }); const { host } = s.p; const clip = path.join(footage, '05 ilk dans.mp4'); const m = host.addMedia({ name: 'dans', path: clip, ...mediaInfo(clip) }); const seq = host.addSequence('Kullanıcının dikey sekansı', 25); seq.width = 1080; seq.height = 1920;
  const put = (a, b, i) => { host.put(seq, 'video', 0, m, a, b, i); host.put(seq, 'audio', 0, m, a, b, i); }; put(0, 3, 1); put(3, 5, 4); const good = async (n, a) => { const r = await s.call(n, a); assert.ok(!r.isError, `${n}: ${r.text}`); if (r.data?.job_id) for (;;) { const j = (await s.call('job_status', { job_id: r.data.job_id, wait_seconds: 20 })).data; if (j.durum !== 'çalışıyor') { assert.equal(j.durum, 'bitti', JSON.stringify(j)); return j.sonuc; } } return r.data; };
  const tl = await good('timeline_info'); assert.deepEqual([tl.width, tl.height], [1080, 1920]); const t = await good('add_title', { text: 'Şölen', start: 1, duration: 2 }); assert.deepEqual([mediaInfo(t.path).width, mediaInfo(t.path).height], [1080, 1920]); const o = await good('add_overlay', { id: 'isik', start: 0, duration: 1 }); assert.equal(mediaInfo(o.path).height, 1920);
  // the panel cannot see files on this machine: the server must find the exported frames itself
  const mc = await good('match_colors', { look: 'sicak' }); assert.equal(mc.dogrulanan, 2, JSON.stringify(mc)); const lum = seq.video[0].items[0].components.find((c) => /Lumetri/.test(c.matchName)); const val = (n) => lum.params.find((p) => p.name === n).value; assert.equal(val('Faded Film'), 5); await good('match_colors', {}); assert.equal(val('Faded Film'), 0, 'eski görünüm kalmamalı'); assert.equal((await good('apply_look', { look: 'sicak' })).basarisiz.length, 0); assert.ok((await s.call('show_timeline', { count: 2 })).image);
  await good('set_transform', { items: [{ track: 0, start: 0, scale: 120, position: [0.5, 0.5], keyframes: { opacity: [[0, 0], [1, 100]] } }] }); await good('set_blend', { items: [{ track: 1, start: 0, mode: 'softlight' }] }); await good('add_transitions', { items: [{ track: 0, start: 3, edge: 'start', duration: 0.4 }] }); await good('set_color', { items: [{ track: 0, start: 0, params: { exposure: 0.2 } }] }); await good('set_volume', { items: [{ track: 0, start: 0, db: -6 }, { track: 0, start: 3, keyframes: [[0, 0], [1, -20]] }] });
  const taken = await s.call('place_clips', { clips: [{ path: clip, in: 0, out: 1, start: 1, videoTrack: 0 }] }); assert.ok(taken.isError); assert.match(taken.text, /üzerine yazılmadı/); await good('place_clips', { clips: [{ path: clip, in: 0, out: 1, start: 6, videoTrack: 0 }] }); await good('move_clip', { track: 0, start: 6, to: 8 }); await good('trim_clip', { track: 0, start: 8, newEnd: 8.6 }); await good('split_clip', { track: 0, at: 8.2 });
  const rm = await good('remove_clips', { items: [{ track: 0, start: 8.2 }] }); assert.equal(rm.removed, 2); await good('mute_track', { track: 0, muted: true }); await good('add_effect', { items: [{ track: 0, start: 0, effect: 'PR.ADBE Gamma Correction', params: { Gamma: 12 } }] }); await good('dump_effect_params', { track: 0, start: 0 }); await good('list_effects'); await good('panel_diagnostics'); await good('project_info'); await good('set_playhead', { time: 1 });
  const own = await s.p.run('add_markers', { items: [{ time: 1, name: 'x' }] }); assert.ok(own.ok); seq.markers[0].comments = 'kullanıcının notu'; await good('add_markers', { items: [{ time: 2, name: 'bizim', color: 'purple', duration: 1 }] }); assert.equal((await good('clear_markers')).removed, 1); assert.equal(seq.markers.length, 1); await good('save_project');
});

test('gerçek panel: tek klip, dikey reels, sessiz; hiç kullanılabilir görüntü yok', async () => {
  const s = await start('küçük'); const r = await s.edit({ files: [path.join(footage, '04 dikey şölen.mp4')], template: 'reels', target_duration: 10, music: song }); assert.equal(r.durum, 'bitti', JSON.stringify(r)); assert.deepEqual(s.p.failures, []); const v = assertFilm(s.p); assert.deepEqual([v.width, v.height], [1080, 1920]); assert.equal(v.audio[0].length, 0);
  const dark = path.join(dir, 'karanlık.mp4'); ff(['-f', 'lavfi', '-i', 'color=black:s=320x180:r=25:d=4', '-c:v', 'libx264', dark]); const n = s.p.host.project.sequences.length; const bad = await s.edit({ files: [dark], template: 'klip' }); assert.equal(bad.durum, 'hata'); assert.match(bad.hata, /Kullanılabilir hiçbir bölüm/); assert.equal(s.p.host.project.sequences.length, n, 'boş sekans açılmamalı');
});

test('gerçek panel: 300 klip, Windows yolları, karışık kare hızı', async () => {
  const { buildPlan, checkPlan } = await import('../src/plan.mjs'); const p = new RealPanel({ options: { floorMarks: true } }); const rates = [24000 / 1001, 25, 30000 / 1001, 50];
  const clips = Array.from({ length: 300 }, (_, i) => ({ no: i + 1, path: `D:\\Düğün Çekimi\\Kamera ${i % 3}\\${'uzun ad '.repeat(20)}${i}.MP4`, name: `${i}`, width: i % 9 ? 3840 : 2160, height: i % 9 ? 2160 : 3840, fps: rates[i % 4], duration: 11 + (i % 5) + 0.013, createdAt: i * 60000, hasAudio: i % 7 > 0, flags: [], cuts: [], audio: { events: i % 4 ? [] : [{ kind: 'konuşma', start: 2, end: 9 }] }, segments: [{ start: 0.3, end: 10.8 + (i % 5), score: 0.6, best: 5, bestScore: 0.8, reasons: ['net'] }], samples: Array.from({ length: 6 }, (_, k) => ({ t: k * 2 + 0.5, score: 0.5 + ((i + k) % 5) / 20, skin: 0, skinX: 0.5, why: [] })) }));
  for (const c of clips) p.host.addMedia({ name: c.name, path: c.path, duration: c.duration, video: 1, audio: c.hasAudio ? 1 : 0, fps: c.fps });
  for (const template of ['uzun_film', 'dugun_filmi']) { const plan = buildPlan({ clips, template }); assert.deepEqual(checkPlan(plan), []); const q = await p.run('create_sequence', { name: template, basedOnPath: clips[1].path.replace(/\\/g, '/').toUpperCase().replace('ÇEKIMI', 'ÇEKİMİ'), width: 1920, height: 1080, fps: plan.sequence.fps }); const id = q.ok ? q.result.id : (await p.run('create_sequence', { name: template, basedOnPath: clips[1].path, width: 1920, height: 1080, fps: plan.sequence.fps })).result.id; p.failures.length = 0;
    for (let i = 0; i < plan.clips.length; i += 15) await p.run('place_clips', { sequence: id, clips: plan.clips.slice(i, i + 15).map(({ path: f, in: a, out, start: st, videoTrack, audioTrack, keepAudio }) => ({ path: f, in: a, out, start: st, videoTrack, audioTrack, keepAudio })) }); await p.run('add_transitions', { sequence: id, items: plan.transitions }); assert.deepEqual(p.failures, []); const v = assertFilm(p); assert.equal(v.video[0].length, plan.clips.length); assert.ok(p.calls.at(-1).reply.result.results.every((x) => !x.warning), 'yedeksiz geçiş'); }
});
