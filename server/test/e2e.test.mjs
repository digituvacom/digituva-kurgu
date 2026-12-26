import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { WebSocket } from 'ws';
import { beatWav, ff, freePort, scene, speech, tmp } from './helpers.mjs';
import { FakePanel } from './fake-panel.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)); const dir = tmp('digituva uçtan uca ğış'); const footage = path.join(dir, 'Ayşe & Çağrı düğünü'); const open = [];
const REAL_MEDIA = path.join(here, '..', '..', 'media', 'index.mjs'); let song;
async function start({ port, env = {}, work = 'iş', mediaFile = path.join(here, 'fake-media.mjs') } = {}) {
  port ??= await freePort(); const c = new Client({ name: 'test', version: '1' }); const t = new StdioClientTransport({ command: process.execPath, args: [path.join(here, '..', 'src', 'index.mjs')], env: { ...process.env, DIGITUVA_PORT: String(port), DIGITUVA_WORKDIR: path.join(dir, work), DIGITUVA_MEDIA: mediaFile, ...env }, stderr: 'pipe' });
  let err = ''; t.stderr?.on('data', (d) => { err += d; }); await c.connect(t); const s = { c, port, pid: t.pid, err: () => err, call: async (name, args = {}) => { const t0 = Date.now(); const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 60000 }); assert.ok(Date.now() - t0 < 45000, `${name} 45 sn aştı`); const text = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('\n'); let data; try { data = JSON.parse(text); } catch { data = text; } return { data, text, isError: !!r.isError, image: r.content.find((x) => x.type === 'image') }; } }; open.push(s); return s;
}
const finish = async (s, id) => { for (let i = 0; i < 40; i++) { const r = await s.call('job_status', { job_id: id, wait_seconds: 20 }); if (r.data.durum !== 'çalışıyor') return r.data; } throw new Error('iş bitmedi'); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const warp = 'colorchannelmixer=rr=1.12:bb=0.74';

before(() => {
  fs.mkdirSync(footage, { recursive: true }); const at = (m) => `2026-09-12T12:${String(m).padStart(2, '0')}:00Z`;
  scene(path.join(footage, '01 hazırlık.mp4'), { dur: 9, created: at(0) }); scene(path.join(footage, '02 giriş.mp4'), { dur: 9, created: at(5), cast: warp }); scene(path.join(footage, '03 nikâh.mp4'), { dur: 14, created: at(10), audio: speech(1, 13, 14) }); scene(path.join(footage, '04 ilk dans.mp4'), { dur: 9, created: at(20), cast: 'colorchannelmixer=rr=0.68:gg=0.68:bb=0.68', fps: 50 }); scene(path.join(footage, '05 eğlence.mp4'), { dur: 9, created: at(30), cast: 'eq=brightness=-0.03' }); scene(path.join(footage, '06 son.mp4'), { dur: 9, created: at(40) });
  song = beatWav(path.join(dir, 'müzik şarkı.wav'), 120, 24);
});
after(async () => { for (const s of open) await s.c.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); });

const scenes = [['hazırlık', 1], ['giriş', 2], ['nikah', 3], ['ilk_dans', 4], ['eğlence', 5], ['final', 6]].map(([label, clip]) => ({ label, clip }));
function assertTimeline(seq) {
  for (const kind of ['video', 'audio']) for (const t of seq[kind]) for (let i = 1; i < (t ?? []).length; i++) assert.ok(t[i].start >= t[i - 1].end - 1e-3, `${kind} çakışma`); const v = seq.video[0]; for (let i = 1; i < v.length; i++) assert.ok(Math.abs(v[i].start - v[i - 1].end) < 1e-3, 'boşluk');
}

test('araçlar, yönergeler, panelsiz durum', async () => {
  const s = await start(); const { tools } = await s.c.listTools(); const names = tools.map((t) => t.name);
  for (const n of ['status', 'analyze_footage', 'contact_sheet', 'start_auto_edit', 'job_status', 'job_cancel', 'get_warnings', 'show_timeline', 'match_colors', 'apply_look', 'add_title', 'add_overlay', 'export_video', 'panel_diagnostics', 'split_clip']) assert.ok(names.includes(n), n); assert.ok(tools.every((t) => /^[a-z_]+$/.test(t.name) && t.description.length > 15)); assert.match(s.c.getInstructions(), /nikah/);
  const st = await s.call('status'); assert.equal(st.data.baglanti, 'bağlı değil'); assert.match(st.text, /Digituva Kurgu panelini açın/); const e = await s.call('start_auto_edit', { folder: footage }); assert.ok(e.isError); assert.match(e.text, /bağlı değil/); const d = await s.call('start_auto_edit', { folder: footage, dry_run: true, template: 'klip', music: song }); assert.equal((await finish(s, d.data.job_id)).durum, 'bitti');
});

test('tam düğün filmi: plan, renk, yazı, müzik, uyarılar, sonraki düzeltmeler', async () => {
  const s = await start(); const p = await new FakePanel({ port: s.port }).connect(); p.doubleExt = true; const sum = fs.readdirSync(footage).map((f) => fs.statSync(path.join(footage, f)).mtimeMs);
  const st = await s.call('status'); assert.equal(st.data.baglanti, 'bağlı', st.text); const an = await s.call('analyze_footage', { folder: footage }); assert.equal(an.data.klip_sayisi, 6, an.text); assert.equal(path.basename(an.data.klipler[0].path), '01 hazırlık.mp4'); const sheet = await s.call('contact_sheet', { folder: footage }); assert.equal(sheet.image.mimeType, 'image/jpeg'); assert.ok(sheet.image.data.length < 1.4e6); assert.ok((await s.call('contact_sheet', { clip: path.join(footage, '03 nikâh.mp4'), frames: 6 })).image);
  const job = await s.call('start_auto_edit', { folder: footage, template: 'dugun_filmi', target_duration: 180, music: song, look: 'sicak', titles: { names: 'Ayşe & Çağrı', date: '12 Eylül 2026' }, scenes, must_include: [{ clip: 3, time: 3, duration: 6, label: 'evet' }], slow_motion: [{ clip: 4, start: 2, end: 4 }], overlays: [{ id: 'isik', start: 7, duration: 3 }] }); assert.ok(!job.isError, job.text);
  const r = await finish(s, job.data.job_id); assert.equal(r.durum, 'bitti', JSON.stringify(r)); const seq = p.sequences[0]; assert.equal(p.sequences.length, 1); assertTimeline(seq); assert.equal(seq.video[2].length, 1); assert.equal(seq.video[1][0].blend, 'screen'); assert.equal(seq.audio[1].length, 1); assert.ok(Math.abs(seq.audio[1][0].end - seq.video[0].at(-1).end) < 0.05);
  assert.ok(seq.video[0].some((c) => /agir/.test(c.path)), 'ağır çekim'); assert.ok(seq.audio[0]?.some((c) => c.path.includes('nikâh'))); const col = (n) => seq.video[0].find((c) => c.path.includes(n)).color; assert.ok(col('giriş').temperature < col('hazırlık').temperature - 8, JSON.stringify([col('giriş'), col('hazırlık')])); assert.ok(seq.video[0].find((c) => /agir|dans/.test(c.path)).color.exposure > 0.4);
  // the fake answers exposure at 0.7x; the loop must have measured that instead of trusting its assumption
  const k = r.sonuc.renk.tepki_katsayilari; assert.ok(k.stops > 0.55 && k.stops < 0.85, JSON.stringify(r.sonuc.renk)); assert.ok(p.calls.filter((c) => c === 'set_color').length >= 2); assert.ok(!r.sonuc.uyarilar.some((w) => /tam tutmadı/.test(w.text)), JSON.stringify(r.sonuc.uyarilar)); assert.ok(p.events.some((e) => e.type === 'progress' && e.pct > 0)); assert.equal(p.events.find((e) => e.type === 'warnings').sequence, seq.id);
  assert.equal(p.markers.length, r.sonuc.elle_duzeltilecek); assert.ok(!p.calls.includes('save_project') && !p.calls.includes('clear_markers')); assert.deepEqual(fs.readdirSync(footage).map((f) => fs.statSync(path.join(footage, f)).mtimeMs), sum); assert.deepEqual(fs.readdirSync(path.join(dir, 'iş', 'kareler')), []);

  // follow-up edits; the user has switched to another sequence in between
  assert.ok((await s.call('show_timeline', { count: 4 })).image); assert.ok(!(await s.call('get_warnings')).isError); const first = seq.video[0][0]; const look = await s.call('apply_look', { look: 'sicak', strength: 50 }); assert.equal(look.data.basarisiz.length, 0, look.text); const before = first.color.temperature; await s.call('apply_look', {}); assert.ok(first.color.temperature < before);
  assert.ok(!(await s.call('set_color', { items: [{ track: 0, start: first.start, params: { exposure: 0.4 } }] })).isError); await s.call('apply_look', { look: 'sicak' }); assert.equal(first.color.exposure, 0.4); const mc = await s.call('match_colors', { reference_start: 0 }); assert.ok(!mc.isError, mc.text);
  assert.ok((await s.call('preview_title', { text: 'Şölen' })).image); assert.ok((await s.call('add_title', { text: 'Çakışan', start: 2 })).isError); const t = await s.call('add_title', { text: 'İyi ki', start: 20, duration: 2 }); assert.ok(!t.isError, t.text); assert.equal((await s.call('list_looks')).data.length, 1);
  assert.ok(!(await s.call('set_volume', { items: [{ track: 1, start: 0, db: -6 }] })).isError); const rm = await s.call('remove_clips', { items: [{ track: 2, start: 20 }], ripple: true }); assert.equal(rm.data.rippled, false); assert.match(rm.text, /kapanmadı/); assert.ok(!(await s.call('split_clip', { track: 0, at: first.start + 1 })).isError); assert.ok((await s.call('trim_clip', { track: 0, start: 9999, newEnd: 1 })).isError); assert.ok(!(await s.call('panel_diagnostics')).isError);
  const target = path.join(dir, 'Film.mp4'); fs.writeFileSync(target, 'dokunma'); const ex = await s.call('export_video', { path: target }); const done = ex.data.job_id ? (await finish(s, ex.data.job_id)).sonuc : ex.data; assert.equal(path.basename(done.path), 'Film (2).mp4', ex.text); assert.equal(fs.readFileSync(target, 'utf8'), 'dokunma'); p.stop();
});

test('reels ve uzun film; panel hataları uyarıya dönüşür', async () => {
  const s = await start({ work: 'iş2' }); const p = await new FakePanel({ port: s.port, fail: { add_transitions: 'Geçiş desteklenmiyor', set_blend: 'Karışım yok' } }).connect(); p.itemFail = { set_color: 'Lumetri yok' }; p.seqWarning = 'Kare hızı farklı oldu.';
  const j = await s.call('start_auto_edit', { folder: footage, template: 'reels', target_duration: 15, music: song, overlays: [{ id: 'isik' }] }); const r = await finish(s, j.data.job_id); assert.equal(r.durum, 'bitti', JSON.stringify(r)); const w = r.sonuc.uyarilar.map((x) => x.text).join('\n'); for (const x of [/Geçişler eklenemedi/, /Renk ayarı uygulanamadı/, /ışık efekti eklenemedi/, /Kare hızı farklı/]) assert.match(w, x); const seq = p.sequences[0]; assert.deepEqual([seq.width, seq.height], [1080, 1920]); assertTimeline(seq); assert.ok(seq.video[0].every((c) => c.transform.scale > 500)); assert.equal((seq.video[1] ?? []).length, 0, 'karışımı olmayan efekt geri alınmalı');
  p.fail = { set_volume: 'x' }; p.itemFail = null; p.forceFps = 30; const j2 = await s.call('start_auto_edit', { folder: footage, template: 'uzun_film', music: song }); const r2 = await finish(s, j2.data.job_id); assert.equal(r2.durum, 'bitti', JSON.stringify(r2)); assertTimeline(p.sequences[1]); assert.equal(r2.sonuc.fps, 30); assert.equal(p.sequences[1].video[0].length, 6); assert.ok(!p.calls.includes('set_volume')); p.stop();
});

test('yanlış anahtar reddedilir, durum Türkçe açıklar', async () => {
  const s = await start({ work: 'iş3' }); const bad = new FakePanel({ port: s.port, token: 'yanlış' }); await bad.connect(); await new Promise((r) => setTimeout(r, 200)); assert.equal(bad.closed, 4003); const no = new WebSocket(`ws://127.0.0.1:${s.port}`); await new Promise((r) => no.on('open', r)); no.send('{"cmd":"x"}'); assert.equal(await new Promise((r) => no.on('close', r)), 4003); assert.match((await s.call('status')).text, /yanlış anahtar/);
});

test('iş sırasında kopma: geri gelirse kaldığı yerden, çift klip yok; gelmezse açık hata', async () => {
  const s = await start({ work: 'iş', env: { DIGITUVA_RECONNECT_MS: '2500' } }); const p = new FakePanel({ port: s.port, reconnect: true }); await p.connect(); let cut = 0;
  // the clips ARE placed but the answer is lost
  p.onCommand = async (m) => { if (m.cmd === 'place_clips' && !cut) { cut = 1; await p.place_clips(m.args); p.ws.terminate(); throw new Error('kopuk'); } }; const j = await s.call('start_auto_edit', { folder: footage, template: 'klip', target_duration: 60 }); const r = await finish(s, j.data.job_id); assert.equal(r.durum, 'bitti', JSON.stringify(r)); assert.equal(cut, 1); assertTimeline(p.sequences[0]); assert.equal(r.sonuc.yerlesen_klip.split('/')[0], r.sonuc.yerlesen_klip.split('/')[1]);
  p.reconnect = false; p.onCommand = (m) => { if (m.cmd === 'set_color') { p.ws.terminate(); throw new Error('kopuk'); } }; const j2 = await s.call('start_auto_edit', { folder: footage, template: 'klip', target_duration: 60 }); const r2 = await finish(s, j2.data.job_id); assert.equal(r2.durum, 'hata'); assert.match(r2.hata, /koptu/); assert.ok(!(await s.call('get_warnings')).isError);
});

test('iptal: panelden ve araçtan, alt işlemler kapanır', async () => {
  const s = await start({ work: 'iptal' }); const p = await new FakePanel({ port: s.port }).connect(); const big = path.join(dir, 'büyük'); fs.mkdirSync(big); const src = path.join(footage, '01 hazırlık.mp4'); for (let i = 0; i < 6; i++) ff(['-stream_loop', '60', '-i', src, '-c', 'copy', path.join(big, `uzun ${i}.mp4`)]);
  for (const how of ['panel', 'tool']) { const j = await s.call('start_auto_edit', { folder: big, template: 'klip' }); assert.equal(j.data.durum, 'çalışıyor', j.text); assert.ok((await s.call('start_auto_edit', { folder: big })).isError, 'ikinci iş reddedilmeli'); if (how === 'panel') p.request('cancel'); else await s.call('job_cancel', { job_id: j.data.job_id }); assert.equal((await finish(s, j.data.job_id)).durum, 'iptal'); const count = () => fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)).filter((x) => { try { const st = fs.readFileSync(`/proc/${x}/stat`, 'utf8').split(') ')[1].split(' '); return Number(st[1]) === s.pid && st[0] !== 'Z'; } catch { return false; } }).length; for (let i = 0; i < 20 && count(); i++) await new Promise((r) => setTimeout(r, 100)); assert.equal(count(), 0); }
  assert.equal(p.sequences.length, 0); p.stop();
});

test('port dolu: ikinci sunucu çökmez, boştaki bağlantıyı devralır; kapanınca süreç biter', async () => {
  const a = await start({ work: 'iş' }); const b = await start({ port: a.port, work: 'iş' }); const p = new FakePanel({ port: a.port, reconnect: true }); await p.connect(); assert.equal((await a.call('status')).data.baglanti, 'bağlı'); const st = await b.call('status'); assert.equal(st.data.baglanti, 'bağlı', st.text); p.stop(); const pid = b.pid; await b.c.close(); await new Promise((r) => setTimeout(r, 600)); assert.equal(alive(pid), false);
  const c = await start({ mediaFile: path.join(dir, 'yok.mjs'), work: 'iş4' }); assert.match((await c.call('list_looks')).text, /bulunamadı/); assert.ok((await c.call('contact_sheet', { folder: 'göreli/yol' })).isError);
});

test('gerçek media paketi ile uçtan uca', { skip: fs.existsSync(REAL_MEDIA) ? false : 'media/index.mjs henüz yok' }, async () => {
  const s = await start({ work: 'gerçek', mediaFile: REAL_MEDIA }); const p = await new FakePanel({ port: s.port }).connect(); const [looks, styles, ov, fonts] = await Promise.all(['list_looks', 'list_title_styles', 'list_overlays', 'list_fonts'].map(async (n) => (await s.call(n)).data)); assert.ok(looks.length && styles.length && ov.length && fonts.length); assert.ok((await s.call('preview_title', { text: 'Ayşe & Çağrı', subtitle: 'İyi ki', style: styles[0].id })).image);
  assert.ok((await s.call('preview_overlay', { id: ov[0].id })).image, 'ışık önizleme'); const { HEAVY } = await import('../src/autoedit.mjs'); for (const h of HEAVY) assert.ok(ov.some((o) => o.id === h), h); const scr = ov.find((o) => !HEAVY.has(o.id));
  const j = await s.call('start_auto_edit', { folder: footage, template: 'reels', target_duration: 14, music: song, look: looks[0].id, titles: { names: 'Ayşe & Çağrı', date: '12 Eylül 2026', style: styles[0].id }, overlays: [{ id: scr.id, start: 0, duration: 2 }, { id: 'vinyet', start: 3, duration: 10 }] }); const r = await finish(s, j.data.job_id); assert.equal(r.durum, 'bitti', JSON.stringify(r)); assert.equal(p.sequences[0].video[2]?.length, 1, JSON.stringify(r.sonuc.uyarilar)); const fx = p.sequences[0].video[1]; assert.equal(fx?.length, 2, JSON.stringify(r.sonuc.uyarilar)); assert.ok(fx[1].end - fx[1].start <= 8.05); assert.ok(r.sonuc.uyarilar.some((x) => /sınırlandı/.test(x.text))); assertTimeline(p.sequences[0]); p.stop();
});

test('gerçek media: iptal edilen yazı çizimi durur', { skip: !fs.existsSync(REAL_MEDIA) }, async () => {
  process.env.DIGITUVA_WORKDIR = path.join(dir, 'iptal yazı'); process.env.DIGITUVA_MEDIA = REAL_MEDIA; const { addTitle } = await import('../src/autoedit.mjs'); const { media } = await import('../src/media.mjs'); const styles = (await media('listTitleStyles'))(); const ac = new AbortController(); const t0 = Date.now();
  await assert.rejects(addTitle({ again: () => assert.fail('panele gidilmemeli') }, { style: styles[0].id, text: 'Uzun', duration: 60, start: 0, width: 1920, height: 1080, fps: 25 }, { signal: ac.signal, onProgress: () => ac.abort() }), /iptal/); assert.ok(Date.now() - t0 < 20000);
});
