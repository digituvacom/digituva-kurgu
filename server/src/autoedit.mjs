import fs from 'node:fs';
import path from 'node:path';
import { analyzeSet, probe, statsBetween, analyzeFile } from './analyze.mjs';
import { combine, matchColors, renderSlowMotion } from './color.mjs';
import { findLook, media } from './media.mjs';
import { analyzeMusic, layoutSongs, renderMusicMix } from './music.mjs';
import { TEMPLATES, TRACK, buildPlan, fit } from './plan.mjs';
import { CancelledError, UserError, assertFile, ffmpegPath, log, mapLimit, round, samePath, sleep, throwIfAborted, workDir, workFile, writeJson, readJson, normFps } from './util.mjs';

const FATAL = new Set(['IPTAL', 'PANEL_YOK', 'PORT_DOLU']);
const LOST = new Set(['BAGLANTI_KOPTU', 'ZAMAN_ASIMI']);
const RECONNECT_MS = Number(process.env.DIGITUVA_RECONNECT_MS) || 45000;
export const stateFile = () => path.join(workDir('durum'), 'son-kurgu.json');
export const loadState = () => readJson(stateFile());

/** Panel access for long jobs: survives a short disconnect without doing anything twice. */
export class Panel {
  constructor(bridge, signal, sequence) { Object.assign(this, { bridge, signal, sequence }); }
  raw(cmd, args = {}) { return this.bridge.call(cmd, this.sequence ? { sequence: this.sequence, ...args } : args, { signal: this.signal }); }
  async back() { if (!(await this.bridge.waitForPanel(RECONNECT_MS, this.signal))) throw new UserError(`Premiere paneliyle bağlantı koptu ve ${Math.round(RECONNECT_MS / 1000)} saniye içinde geri gelmedi. Premiere'i ve paneli açıp yeniden deneyin.`, 'PANEL_YOK'); }
  /** Commands that may safely run twice. */
  async again(cmd, args) { for (let i = 0; ; i++) { try { return await this.raw(cmd, args); } catch (e) { if (!LOST.has(e.code) || i >= 2) throw e; await this.back(); } } }
  /** Commands that must not run twice: after a lost answer `probe` tells whether it happened. */
  async once(cmd, args, probeDone) { try { return await this.raw(cmd, args); } catch (e) { if (!LOST.has(e.code)) throw e; await this.back(); const r = await probeDone(); return r ?? this.raw(cmd, args); } }
  async place(clips) {
    const key = (c) => c.videoTrack ?? `a${c.audioTrack}`;
    return this.once('place_clips', { clips }, async () => {
      const tl = await this.again('timeline_info'); const has = (c) => { const audio = /\.(wav|mp3|m4a|aac|aiff?|flac)$/i.test(c.path); const t = (audio ? tl.audio : tl.video)?.find((x) => x.track === (audio ? c.audioTrack : c.videoTrack)); return t?.items?.some((i) => Math.abs(i.start - c.start) < 0.05 && samePath(i.path, c.path)); };
      const todo = clips.filter((c) => !has(c)); const r = todo.length ? (await this.raw('place_clips', { clips: todo })).placed : [];
      return { placed: clips.map((c) => (todo.includes(c) ? r[todo.indexOf(c)] : { ref: `v${key(c)}`, start: c.start, end: c.start + c.out - c.in, ok: true })) };
    });
  }
}
/** Non-essential step: failure becomes a warning, unless the job is cancelled or the panel is gone. */
export async function soft(warnings, text, fn, time = 0) {
  try { return await fn(); } catch (e) { if (e instanceof CancelledError || FATAL.has(e.code)) throw e; log(text, e.stack ?? e.message); warnings.push({ time: round(time, 2), severity: 'elle', text: `${text}: ${e.message}` }); return null; }
}
/** Exported frame on disk. The panel may be unable to look at the file itself (verified: false) or miss it, so the server checks too. */
export async function exportFrame(call, args, signal) {
  let r = null, err = null; try { r = await call('export_frame', args); } catch (e) { if (e.code !== 'EXPORT_FAILED') throw e; err = e; }
  const names = [...new Set([r?.path, args.path, `${args.path}.png`].filter(Boolean))]; const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  if (r && r.verified !== false && size(r.path)) return { ...r };
  const until = Date.now() + (err ? 1500 : 10000); let last = new Map();
  while (Date.now() < until) { for (const f of names) { const s = size(f); if (s && s === last.get(f)) return { ...r, path: f }; last.set(f, s); } await sleep(200, signal); }
  throw err ?? new UserError('Premiere kareyi aktardığını söyledi ama dosya oluşmadı.', 'EXPORT_FAILED');
}
/** Failed entries of a batched command become warnings. */
const report = (warnings, res, list, text) => { (res?.results ?? []).forEach((r, i) => { if (r?.ok && r.warning) warnings.push({ time: list[i]?.start ?? 0, severity: 'bilgi', text: r.warning }); if (r && r.ok === false) warnings.push({ time: list[i]?.start ?? 0, severity: 'elle', text: `${text}${r.error ? `: ${r.error}` : ''}` }); }); };

export async function loadSongs(music, signal) { const list = (Array.isArray(music) ? music : [music]).filter(Boolean); const out = []; for (const m of list) out.push(await analyzeMusic(m, { signal })); return out; }

export async function preparePlan(opt, { signal, progress }) {
  for (const m of [opt.music ?? []].flat()) assertFile(m, 'Müzik'); if (opt.look) { try { await findLook(opt.look); } catch (e) { if (e.code !== 'MEDIA_YOK') throw e; } }
  const set = await analyzeSet({ folder: opt.folder, files: opt.files, recursive: opt.recursive }, { signal, progress: (p, t) => progress(p * 0.4, t) });
  const songs = opt.music ? (progress(41, 'Müziğin ritmi bulunuyor'), await loadSongs(opt.music, signal)) : []; const tpl = TEMPLATES[opt.template];
  const make = (fps, size) => {
    const longest = (opt.targetDuration ?? tpl?.def ?? set.totalDuration) * 1.6 + 60; const grid = songs.length ? layoutSongs(songs, Math.min(longest, 4 * 3600)) : null;
    const plan = buildPlan({ ...opt, clips: set.clips, music: grid, fps, size }); plan.warnings.push(...set.skipped.map((s) => ({ time: 0, severity: 'bilgi', text: `Atlandı: ${path.basename(s.path)} – ${s.neden}` }))); return plan;
  };
  return { set, songs, make };
}

export async function runAutoEdit(opt, { bridge, signal, progress }) {
  if (!opt.dryRun) await bridge.ensure({ signal });
  const { set, songs, make } = await preparePlan(opt, { signal, progress }); let plan = make(opt.fps, opt.size); const planFile = workFile('planlar', plan.sequence.name, '.json'); writeJson(planFile, plan);
  const brief = (p) => ({ sure_sn: round(p.sequence.duration, 1), boyut: `${p.sequence.width}x${p.sequence.height}`, fps: round(p.sequence.fps, 3), klip: p.clips.length, kaynak: p.stats.usedSources, ritimde_kesme: p.stats.cutsOnBeat, sahneler: p.stats.scenes ?? undefined, plan_dosyasi: planFile });
  if (opt.dryRun) return { deneme: true, ...brief(plan), kesmeler: plan.clips.map((c) => `${c.start.toFixed(1)}-${c.end.toFixed(1)} sn: #${c.clipNo} [${c.in.toFixed(1)}-${c.out.toFixed(1)}] ${c.scene ?? ''}${c.label ? ` ${c.label}` : ''}`), uyarilar: plan.warnings };

  // ---- sequence first: its real size and frame rate decide the final plan
  progress(44, 'Klipler projeye alınıyor'); const root = new Panel(bridge, signal, null); const warnings = [];
  const wanted = [...new Set(plan.clips.map((c) => c.path))]; const imported = new Set(); const refused = new Map();
  for (let i = 0; i < wanted.length; i += 40) { const part = wanted.slice(i, i + 40); try { const r = await root.again('import_files', { paths: part, bin: 'Digituva Kurgu/Görüntüler' }); for (const x of r.items ?? []) if (x.id != null) imported.add(x.path); for (const x of r.failed ?? []) refused.set(x.path, x.error); } catch (e) { if (e.code !== 'IMPORT_FAILED') throw e; for (const p of part) refused.set(p, e.message); } }
  for (const p of wanted) if (!imported.has(p)) warnings.push({ time: 0, severity: 'elle', text: `Premiere bu dosyayı içe aktaramadı: ${path.basename(p)}${refused.get(p) ? ` (${refused.get(p)})` : ''}` });
  if (!imported.size) throw new UserError('Premiere hiçbir klibi içe aktaramadı. Dosya biçimini ve projeyi kontrol edin.', 'ICE_AKTARMA');
  const based = plan.clips.find((c) => imported.has(c.path) && Math.abs(normFps(set.clips[c.clipNo - 1].fps) - plan.sequence.fps) < 0.01) ?? plan.clips.find((c) => imported.has(c.path)); const existing = new Set(((await root.again('project_info')).sequences ?? []).map((s) => s.name));
  let name = opt.name || `${TEMPLATES[opt.template].name} - Digituva`; const base = name; for (let i = 2; existing.has(name); i++) name = `${base} ${i}`; const seqArgs = { name, basedOnPath: based.path, width: plan.sequence.width, height: plan.sequence.height, fps: plan.sequence.fps };
  // a half-finished sequence is only used when it is empty, and always with its real size and frame rate
  const findSeq = async () => { const s = (await root.again('project_info')).sequences?.find((x) => x.name === seqArgs.name); if (!s) return null; const t = await root.again('timeline_info', { sequence: s.id }); return [...(t.video ?? []), ...(t.audio ?? [])].some((x) => x.items?.length) ? null : { id: s.id, name: t.name ?? s.name, width: t.width, height: t.height, fps: t.fps }; };
  let seq; try { seq = await root.once('create_sequence', seqArgs, findSeq); } catch (e) { if (e instanceof CancelledError || FATAL.has(e.code)) throw e; log('create_sequence', e.message); seq = await findSeq(); if (!seq) { seqArgs.name = `${name} (yeni)`; seq = await root.once('create_sequence', { ...seqArgs, basedOnPath: undefined }, findSeq); } }
  const seqId = seq.id ?? seq.name ?? name; const W = seq.width || plan.sequence.width, H = seq.height || plan.sequence.height, fps = seq.fps ? normFps(seq.fps) : plan.sequence.fps;
  if (W !== plan.sequence.width || H !== plan.sequence.height || Math.abs(fps - plan.sequence.fps) > 1e-3) { plan = make(fps, [W, H]); writeJson(planFile, plan); warnings.push({ time: 0, severity: 'bilgi', text: `Premiere sekansı ${W}x${H}, ${round(fps, 2)} kare/sn olarak açtı; kurgu buna göre yapıldı.` }); }
  plan.sequence.name = seq.name ?? name; warnings.unshift(...plan.warnings); for (const w of seq.warnings ?? []) warnings.push({ time: 0, severity: 'bilgi', text: w }); const panel = new Panel(bridge, signal, seqId); const state = { sequence: seqId, name: plan.sequence.name, plan, planFile, colors: [], look: opt.look ?? null, warnings, at: Date.now() }; const save = () => writeJson(stateFile(), state); save();

  // ---- slow motion renders
  const slow = plan.clips.filter((c) => c.slow); for (const [i, c] of slow.entries()) {
    progress(46 + (4 * i) / slow.length, 'Ağır çekim hazırlanıyor'); const src = set.clips[c.clipNo - 1];
    const r = await soft(warnings, `Ağır çekim hazırlanamadı, normal hızda kondu (${path.basename(c.path)})`, () => renderSlowMotion({ file: c.path, ...c.slow, fps, srcFps: src.fps, srcDur: src.duration }, { signal }), c.start);
    if (r) { const m = await probe(r.path, { signal }); c.file = r.path; const spare = Math.max(0, c.out - m.duration); if (spare > 0) { c.out = round(c.out - spare, 6); if (spare > 0.5 / fps) warnings.push({ time: c.start, severity: 'elle', text: `Ağır çekimin sonunda ${round(spare, 2)} saniyelik boşluk kaldı: ${path.basename(c.path)}` }); } await soft(warnings, 'Ağır çekim içe aktarılamadı', () => panel.again('import_files', { paths: [r.path], bin: 'Digituva Kurgu/Ağır Çekim' }), c.start); }
    else { c.in = c.slow.srcIn; const real = Math.min(c.out - 0, src.duration - c.in - 0.05); c.out = round(c.in + Math.min(real, c.end - c.start), 6); c.slow = null; }
  }

  // ---- clips
  const ok = []; for (let i = 0; i < plan.clips.length; i += 15) {
    throwIfAborted(signal); progress(50 + (12 * i) / plan.clips.length, `Klipler diziliyor (${i}/${plan.clips.length})`); const part = plan.clips.slice(i, i + 15);
    const r = await panel.place(part.map((c) => ({ path: c.file ?? c.path, in: c.in, out: c.out, start: c.start, videoTrack: c.videoTrack, audioTrack: c.audioTrack, keepAudio: c.keepAudio })));
    part.forEach((c, j) => { const p = r.placed?.[j]; if (p?.ok) { ok.push(c); if (p.warning && c.keepAudio) warnings.push({ time: c.start, severity: 'elle', text: `${path.basename(c.path)}: ${p.warning}` }); } else warnings.push({ time: c.start, severity: 'elle', text: `Klip yerleştirilemedi, burada boşluk var: ${path.basename(c.path)}${p?.error ? ` (${p.error})` : ''}` }); }); for (const w of r.warnings ?? []) warnings.push({ time: part[0].start, severity: 'bilgi', text: w });
  }
  if (!ok.length) throw new UserError(`Hiçbir klip zaman çizelgesine yerleştirilemedi. ${warnings.at(-1)?.text ?? ''}`, 'YERLESTIRME');
  progress(62, 'Çerçeveleme ayarlanıyor'); const tf = ok.map((c) => { const [w, h] = [set.clips[c.clipNo - 1].width, set.clips[c.clipNo - 1].height]; return Math.abs(c.transform.scale - 100) > 0.05 || w !== W || h !== H ? { track: 0, start: c.start, ...c.transform } : null; }).filter(Boolean);
  for (let i = 0; i < tf.length; i += 40) { const part = tf.slice(i, i + 40); report(warnings, await soft(warnings, 'Çerçeveleme uygulanamadı', () => panel.again('set_transform', { items: part }), part[0].start), part, 'Çerçeveleme uygulanamadı'); }

  // ---- colour, before anything covers the picture
  let look = null; if (opt.look) look = await soft(warnings, 'Görünüm uygulanamadı', () => findLook(opt.look));
  if (opt.matchColors !== false || look) {
    const items = ok.map((c) => { const src = set.clips[c.clipNo - 1]; return { track: 0, start: c.start, end: c.end, file: c.file ?? c.path, in: c.in, srcW: src.width, srcH: src.height, stats: statsBetween(src, c.slow ? c.slow.srcIn : c.in, c.slow ? c.slow.srcOut : c.out), view: c.view, log: src.flags.includes('log'), name: src.name }; });
    const refPath = opt.referenceClip != null ? set.clips.find((c) => c.no === opt.referenceClip || c.path === opt.referenceClip) : null; const refIdx = refPath ? ok.findIndex((c) => c.path === refPath.path) : -1; if (opt.referenceClip != null && refIdx < 0) warnings.push({ time: 0, severity: 'bilgi', text: 'İstenen renk referansı klip filmde yok; referans otomatik seçildi.' });
    const col = await soft(warnings, 'Renk eşitleme tamamlanamadı', () => matchColors({ items, look: look?.params, match: opt.matchColors !== false, reference: refIdx >= 0 ? refIdx : null, seqW: W, seqH: H, signal, onProgress: (p) => progress(63 + p * 0.2, 'Renkler eşitleniyor ve kontrol ediliyor'), io: { setColor: (x) => panel.again('set_color', { items: x }), exportFrame: (time, p, w, h) => exportFrame((c, x) => panel.again(c, x), { time, path: p, width: w, height: h }, signal) } }));
    if (col) { warnings.push(...col.warnings); state.colorReport = col.report; state.colors = col.items.map((x) => ({ track: x.track, start: x.start, params: x.params, correction: x.correction, lookId: look?.id ?? null })); save(); }
  }

  if (plan.transitions.length) { progress(84, 'Geçişler ekleniyor'); const list = plan.transitions.filter((t) => ok.some((c) => c.start === t.start)); const r = await soft(warnings, 'Geçişler eklenemedi', () => panel.raw('add_transitions', { items: list })); report(warnings, r, list, 'Geçiş eklenemedi'); }

  // ---- music
  if (songs.length) {
    // cameras with several audio channels also fill A2 and beyond; the music gets the first empty track
    const used = (await soft(warnings, 'Ses parçaları okunamadı', () => panel.again('timeline_info')))?.audio ?? []; state.musicTrack = TRACK.music; while (used.find((t) => t.track === state.musicTrack)?.items?.length) state.musicTrack++; save();
    const r = await soft(warnings, 'Müzik eklenemedi', async () => { const out = workFile('muzik', 'muzik', '.wav'); await renderMusicMix({ songs, ...plan.music, length: plan.sequence.duration, outPath: out }, { signal, onProgress: (p) => progress(85 + p * 0.04, 'Müzik hazırlanıyor') }); await panel.again('import_files', { paths: [out], bin: 'Digituva Kurgu/Müzik' }); return panel.place([{ path: out, in: 0, out: plan.sequence.duration, start: 0, audioTrack: state.musicTrack, videoTrack: null, keepAudio: true }]); });
    if (r && !r.placed?.[0]?.ok) warnings.push({ time: 0, severity: 'elle', text: `Müzik zaman çizelgesine yerleşmedi${r.placed?.[0]?.error ? `: ${r.placed[0].error}` : ''}` });
  } else if (opt.template === 'klip' || opt.template === 'reels') warnings.push({ time: 0, severity: 'bilgi', text: 'Müzik verilmedi; kesmeler ritme göre yapılamadı.' });

  // ---- overlays, titles
  const graphics = [...plan.overlays.map((o) => ({ kind: 'overlay', o })), ...plan.titles.map((o) => ({ kind: 'title', o }))];
  const label = ({ kind, o }) => (kind === 'title' ? `"${o.text}" yazısı eklenemedi` : `"${o.id}" ışık efekti eklenemedi`); let drawn = 0;
  for (const { kind, o } of graphics) if (kind === 'overlay' && HEAVY.has(o.id) && o.duration > HEAVY_MAX) { o.duration = HEAVY_MAX; warnings.push({ time: o.start, severity: 'bilgi', text: `"${o.id}" çok büyük dosya ürettiği için ${HEAVY_MAX} saniyeyle sınırlandı.` }); }
  // drawing is slow (4-17 s each): two at a time; placing stays strictly one by one
  await mapLimit(graphics, 2, async (g) => {
    Object.assign(g.o, { width: W, height: H, fps }); g.rendered = await soft(warnings, label(g), () => (g.kind === 'title' ? renderTitleFile : renderOverlayFile)(g.o, { signal }), g.o.start); progress(90 + (6 * ++drawn) / graphics.length, 'Yazılar ve ışık efektleri hazırlanıyor');
  }, signal);
  for (const g of graphics) if (g.rendered) await soft(warnings, label(g), () => (g.kind === 'title' ? addTitle : addOverlay)(panel, { ...g.o, rendered: g.rendered }, { signal }), g.o.start);

  await finishWarnings(panel, state, bridge); progress(99, 'Bitiyor');
  const manual = state.warnings.filter((w) => w.severity === 'elle').length;
  return { sekans: plan.sequence.name, ...brief(plan), yerlesen_klip: `${ok.length}/${plan.clips.length}`, muzik_parcasi: state.musicTrack, renk: state.colorReport, elle_duzeltilecek: manual, uyarilar: state.warnings, not: 'Orijinal dosyalar değişmedi. Proje kaydedilmedi; kullanıcı isterse save_project çağrılabilir.' };
}

/** Sends the list to the panel and drops red markers on the timeline. */
export async function finishWarnings(panel, state, bridge) {
  const seen = new Set(); state.warnings = state.warnings.filter((w) => { const k = `${w.time}|${w.text}`; return !seen.has(k) && seen.add(k); }).sort((a, b) => a.time - b.time); writeJson(stateFile(), state);
  const marks = state.warnings.filter((w) => w.severity === 'elle'); bridge.event({ type: 'warnings', sequence: state.sequence, items: state.warnings });
  if (marks.length) { try { const r = await panel.raw('add_markers', { items: marks.map((w) => ({ time: w.time, name: 'Elle düzelt', comment: w.text, color: 'red' })) }); const bad = (r.results ?? []).filter((x) => x.ok === false); if (bad.length) { state.warnings.push({ time: 0, severity: 'bilgi', text: `${bad.length} kırmızı işaret eklenemedi: ${bad[0].error ?? ''}` }); writeJson(stateFile(), state); } } catch (e) { if (e instanceof CancelledError || FATAL.has(e.code)) throw e; state.warnings.push({ time: 0, severity: 'bilgi', text: `Kırmızı işaretler eklenemedi: ${e.message}` }); writeJson(stateFile(), state); } }
}

const placedOk = (r) => { const p = r.placed?.[0]; if (!p?.ok) throw new UserError(p?.error || 'Premiere klibi yerleştirmedi.', 'YERLESTIRME'); return p; };
/** The media module has no abort signal; throwing from its progress callback stops the render. */
const stopper = (signal, onProgress) => (p) => { throwIfAborted(signal); onProgress?.(p); };
const mustRender = (r) => { if (!r?.path || !fs.existsSync(r.path)) throw new UserError('Görüntü dosyası oluşturulamadı.', 'RENDER'); return r; };

export async function renderTitleFile(t, { signal, onProgress } = {}) {
  const render = await media('renderTitle'); const styles = await (await media('listTitleStyles'))(); const style = t.style ?? styles[0]?.id; if (!styles.some((s) => s.id === style)) throw new UserError(`"${style}" adında bir yazı stili yok. Seçenekler: ${styles.map((s) => s.id).join(', ')}`, 'STIL_YOK');
  const outPath = workFile('yazilar', t.text || 'yazi', '.mov'); throwIfAborted(signal);
  const args = { style, text: t.text, subtitle: t.subtitle || undefined, font: t.font ?? undefined, color: t.color ?? undefined, accent: t.accent ?? undefined, size: t.size ?? undefined, position: t.position ?? undefined, duration: t.duration, width: t.width, height: t.height, fps: t.fps, outPath, ffmpegPath: ffmpegPath(), onProgress: stopper(signal, onProgress) };
  const r = mustRender(await render(args)); throwIfAborted(signal); return { ...r, style };
}
export async function addTitle(panel, t, ctx = {}) {
  const r = t.rendered ?? await renderTitleFile(t, ctx); await panel.again('import_files', { paths: [r.path], bin: 'Digituva Kurgu/Yazılar' });
  const p = placedOk(await panel.place([{ path: r.path, in: 0, out: Math.min(t.duration, r.duration || t.duration), start: t.start, videoTrack: t.track ?? TRACK.title, audioTrack: TRACK.cameraAudio, keepAudio: false, name: `Yazı: ${t.text}`.slice(0, 60) }])); return { path: r.path, start: p.start, end: p.end, style: r.style };
}
/** Nearly incompressible overlays (18-53 MB/s): kept short so they cannot fill the disk. */
export const HEAVY = new Set(['film-greni', 'yumusak-cerceve', 'vinyet']); export const HEAVY_MAX = 8;
export async function renderOverlayFile(o, { signal, onProgress } = {}) {
  const render = await media('renderOverlay'); const outPath = workFile('isik', o.id, '.mov'); throwIfAborted(signal);
  const r = mustRender(await render({ id: o.id, duration: o.duration, width: o.width, height: o.height, fps: o.fps, seed: o.seed ?? 1, outPath, ffmpegPath: ffmpegPath(), onProgress: stopper(signal, onProgress) })); throwIfAborted(signal); return r;
}
export async function addOverlay(panel, o, ctx = {}) {
  if (HEAVY.has(o.id)) o = { ...o, duration: Math.min(o.duration, HEAVY_MAX) };
  const r = o.rendered ?? await renderOverlayFile(o, ctx); await panel.again('import_files', { paths: [r.path], bin: 'Digituva Kurgu/Işık Efektleri' });
  const track = o.track ?? TRACK.overlay; const p = placedOk(await panel.place([{ path: r.path, in: 0, out: o.duration, start: o.start, videoTrack: track, audioTrack: TRACK.cameraAudio, keepAudio: false, name: `Işık: ${o.id}` }]));
  if (r.blend && r.blend !== 'normal') {
    // a screen overlay left on "normal" would hide the picture behind a black frame
    let bad; try { bad = (await panel.again('set_blend', { items: [{ track, start: p.start ?? o.start, mode: r.blend }] })).results?.find((x) => x.ok === false); } catch (e) { if (e instanceof CancelledError || FATAL.has(e.code)) throw e; bad = { error: e.message }; }
    if (bad) { let gone = false; try { gone = (await panel.raw('remove', { items: [{ kind: 'video', track, start: p.start ?? o.start }], ripple: false })).results?.[0]?.ok !== false; } catch (e) { if (e instanceof CancelledError || FATAL.has(e.code)) throw e; } if (!gone) throw new UserError(`Karışım modu ayarlanamadı ve efekt silinemedi: V${track + 1} parçasındaki bu klip görüntüyü kapatıyor, elle silin.`, 'KARISIM'); throw new UserError(`Karışım modu ayarlanamadığı için efekt geri alındı${bad.error ? ` (${bad.error})` : ''}.`, 'KARISIM'); }
  }
  return { path: r.path, start: p.start, end: p.end, blend: r.blend };
}

const sameSequence = (state, sequence) => !!state && (!sequence || [state.sequence, state.name].includes(sequence));
const NEUTRAL = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, saturation: 100, vibrance: 0, fadedFilm: 0, sharpen: 0 };
/** Resetting a setting this Premiere does not have is not a failure. */
const forgiveNeutral = (res, items) => ({ ...res, results: (res.results ?? []).map((r, i) => { const all = r?.missingParams ?? [], sent = items[i]?.params ?? {}; const missing = all.filter((k) => sent[k] !== NEUTRAL[k]); return r?.ok === false && r.code === 'PARAMS_NOT_FOUND' && !missing.length && all.length && all.length < Object.keys(sent).length ? { ...r, ok: true, error: undefined, missingParams: [] } : { ...r, missingParams: missing.length ? missing : all.length === Object.keys(sent).length ? all : [] }; }) });
export const scaleLook = (params, k) => Object.fromEntries(Object.entries(params).map(([key, v]) => [key, round(key === 'saturation' ? 100 + (v - 100) * k : v * k, 2)]));

/** Applies (or with look:null removes) a look while keeping the colour matching of the last edit. */
export async function applyLook({ look, strength = 100, starts, sequence, track = 0 }, { bridge, signal, progress }) {
  const l = look ? await findLook(look) : null;
  const tl = await bridge.call('timeline_info', { sequence }, { signal });
  const items = (tl.video?.find((v) => v.track === track)?.items ?? []).filter((i) => !starts?.length || starts.some((s) => Math.abs(s - i.start) < 0.1));
  if (!items.length) throw new UserError('Görünüm uygulanacak klip bulunamadı.', 'BOS');
  const state = loadState();
  const known = !!state && (state.sequence === tl.id || state.name === tl.name || (!!sequence && sameSequence(state, sequence)));
  const list = items.map((i) => {
    const c = known ? state.colors.find((x) => x.track === track && Math.abs(x.start - i.start) < 0.05) : null;
    return { track, start: i.start, c, params: combine({ ...NEUTRAL, ...(c?.correction ?? {}) }, l ? scaleLook(l.params, strength / 100) : {}) };
  });
  const failed = [];
  for (let i = 0; i < list.length; i += 25) {
    throwIfAborted(signal); const part = list.slice(i, i + 25);
    const send = part.map(({ c, ...x }) => x); const r = forgiveNeutral(await bridge.call('set_color', { sequence: sequence ?? tl.id, items: send }, { signal }), send);
    part.forEach((x, j) => { if (r.results?.[j]?.ok === false) failed.push({ start: x.start, hata: r.results[j].error }); else if (x.c) Object.assign(x.c, { params: x.params, lookId: l?.id ?? null }); });
    progress((100 * (i + part.length)) / list.length, 'Görünüm uygulanıyor');
  }
  if (known) writeJson(stateFile(), state);
  return { uygulanan: list.length - failed.length, basarisiz: failed, ...(known ? {} : { not: 'Bu sekans son otomatik kurgu değil; kliplerdeki önceki Lumetri ayarlarının yerine geçti.' }) };
}

/** Colour matching for whatever is on a track now (follow-up edits). */
export async function matchTimeline(opt, { bridge, signal, progress }) {
  const tl = await bridge.call('timeline_info', { sequence: opt.sequence }, { signal }); const track = opt.track ?? 0; const row = tl.video?.find((v) => v.track === track); const all = (row?.items ?? []).filter((i) => i.path && (!opt.starts?.length || opt.starts.some((s) => Math.abs(s - i.start) < 0.1))); if (!all.length) throw new UserError('Bu parçada eşitlenecek klip yok.', 'BOS');
  const W = tl.width || 1920, H = tl.height || 1080; const state = loadState(); const own = !!state && (state.sequence === tl.id || state.name === tl.name);
  const items = []; const warnings = []; for (const [i, it] of all.entries()) {
    progress((20 * i) / all.length, 'Klipler ölçülüyor'); try { const a = await analyzeFile(it.path, { signal }); const f = fit(a.width, a.height, W, H); items.push({ track, start: it.start, end: it.end, file: it.path, in: it.in ?? 0, srcW: a.width, srcH: a.height, stats: statsBetween(a, it.in ?? 0, it.out ?? a.duration), view: f.view, log: a.flags.includes('log'), name: a.name }); }
    catch (e) { if (e instanceof CancelledError) throw e; warnings.push({ time: it.start, severity: 'bilgi', text: `Renk ölçülemedi: ${it.name ?? it.path}` }); }
  }
  let reference = null; if (opt.referenceStart != null) { reference = items.findIndex((x) => Math.abs(x.start - opt.referenceStart) < 0.1); if (reference < 0) throw new UserError('Bu saniyede başlayan bir referans klip yok.', 'REFERANS'); } const look = opt.look ? await findLook(opt.look) : null; const panel = new Panel(bridge, signal, opt.sequence ?? tl.id);
  const col = await matchColors({ items, look: look?.params, reference, match: opt.match !== false, seqW: W, seqH: H, signal, onProgress: (p) => progress(20 + p * 0.78, 'Renkler eşitleniyor'), io: { setColor: async (x) => { const items = x.map((i) => ({ ...i, params: { ...NEUTRAL, ...i.params } })); return forgiveNeutral(await panel.again('set_color', { items }), items); }, exportFrame: (time, p, w, h) => exportFrame((c, x) => panel.again(c, x), { time, path: p, width: w, height: h }, signal) } });
  const list = [...warnings, ...col.warnings]; bridge.event({ type: 'warnings', sequence: opt.sequence ?? tl.id, items: list }); if (own) { for (const x of col.items) { const o = state.colors.find((c) => c.track === x.track && Math.abs(c.start - x.start) < 0.05); if (o) Object.assign(o, { params: x.params, correction: x.correction, lookId: look?.id ?? null }); else state.colors.push({ track: x.track, start: x.start, params: x.params, correction: x.correction, lookId: look?.id ?? null }); } writeJson(stateFile(), state); }
  return { ...col.report, uyarilar: list, ayarlar: col.items.map((x) => ({ start: x.start, name: x.name, params: x.params, kalan_fark: x.residual })) };
}
