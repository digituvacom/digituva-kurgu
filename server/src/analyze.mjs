import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { averageStats, frameStats, globalShift, histDistance, meanAbsDiff } from './frames.mjs';
import {
  CancelledError, UserError, assertFile, clamp, ffmpeg, ffprobePath, mapLimit, mean, median, normFps, readJson, round, run, sha, std, throwIfAborted, workDir, writeJson,
} from './util.mjs';

export const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.mxf', '.mts', '.m2ts', '.avi', '.mkv', '.insv', '.lrv', '.3gp', '.mpg', '.mpeg', '.wmv', '.webm', '.ts', '.braw', '.r3d', '.crm']);
/** Needs a vendor decoder; ffmpeg cannot read these. */
const RAW_ONLY = new Set(['.braw', '.r3d', '.crm']);
/** Low-res proxies written by GoPro / Insta360: never use as footage. */
const PROXY_ONLY = new Set(['.lrv']);
const CACHE_VERSION = 7;

/** Thresholds, in one place so they are easy to tune. */
export const T = {
  sampleLong: 320, burstFps: 8, burstSec: 0.5, denseFps: 4,
  densePixelBudget: 1920 * 1080 * 30 * 30, // decode in one pass when cheaper than 30 s of 1080p30
  minInterval: 2, maxInterval: 8, targetSamples: 1200,
  dark: 0.17, bright: 0.8, clipHi: 0.12, blurry: 45, sharpGood: 400, shake: 0.012, cutHist: 0.42, cutDiff: 0.16,
  usable: 0.42, minSegment: 0.8, edgeTrim: 0.3,
  logP5: 0.1, logRange: 0.5, logSat: 0.11,
};
export const cpuJobs = () => clamp(Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2), 2, 6);

export function listVideos({ folder, files, recursive = true }) {
  const out = []; const skipped = [];
  const add = (p) => {
    const ext = path.extname(p).toLowerCase();
    if (path.basename(p).startsWith('._')) return;
    if (PROXY_ONLY.has(ext)) return;
    if (RAW_ONLY.has(ext)) return void skipped.push({ path: p, neden: 'RAW biçim: analiz edilemiyor, Premiere\'de elle ekleyin ya da önce dönüştürün.' });
    out.push(p);
  };
  for (const f of files ?? []) { assertFile(f, 'Video'); add(path.normalize(f)); }
  if (folder) {
    if (!path.isAbsolute(folder)) throw new UserError(`Klasör için tam yol gerekli: ${folder}`, 'YOL');
    let st; try { st = fs.statSync(folder); } catch { throw new UserError(`Klasör bulunamadı: ${folder}`, 'YOL'); }
    if (!st.isDirectory()) throw new UserError(`Bu bir klasör değil: ${folder}`, 'YOL');
    const seen = new Set(); // folder links must not loop
    const walk = (dir, depth) => {
      let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { skipped.push({ path: dir, neden: 'Klasör okunamadı.' }); return; }
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name, 'tr'))) {
        const p = path.join(dir, e.name);
        let isDir = e.isDirectory(), isFile = e.isFile();
        // OneDrive files and folder links are reported as links on Windows
        if (e.isSymbolicLink()) { try { const s = fs.statSync(p); isFile = s.isFile(); isDir = s.isDirectory(); if (isDir) { const real = fs.realpathSync(p); if (seen.has(real)) continue; seen.add(real); } } catch { continue; } }
        if (isDir) { if (recursive && depth < 8 && !e.name.startsWith('.')) walk(p, depth + 1); }
        else if (isFile && VIDEO_EXT.has(path.extname(e.name).toLowerCase())) add(p);
      }
    };
    seen.add(fs.realpathSync(folder)); walk(folder, 0);
  }
  const unique = [...new Map(out.map((p) => [process.platform === 'win32' ? p.toLowerCase() : p, p])).values()];
  if (!unique.length) throw new UserError(skipped.length ? `Kullanılabilir video yok. ${skipped[0].neden}` : 'Klasörde video bulunamadı.', 'VIDEO_YOK');
  return { files: unique, skipped };
}

const rate = (s) => { const [a, b] = String(s ?? '').split('/').map(Number); return a > 0 && (b || 1) > 0 ? a / (b || 1) : 0; };

export async function probe(file, { signal } = {}) {
  assertFile(file, 'Medya');
  const { stdout } = await run(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { signal, timeout: 60000 });
  let j; try { j = JSON.parse(stdout); } catch { throw new UserError(`Dosya okunamadı: ${path.basename(file)}`, 'BOZUK'); }
  const v = j.streams?.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1); const a = j.streams?.find((s) => s.codec_type === 'audio');
  const tags = { ...(j.format?.tags ?? {}), ...(v?.tags ?? {}) };
  const tag = (...k) => { for (const x of k) for (const t of Object.keys(tags)) if (t.toLowerCase() === x) return tags[t]; return null; };
  const st = fs.statSync(file);
  const created = [tag('com.apple.quicktime.creationdate'), tag('creation_time')].map((x) => Date.parse(x)).find((x) => x > Date.UTC(2000, 0, 1));
  const meta = {
    path: file, name: path.basename(file), size: st.size, mtime: st.mtimeMs, duration: Number(j.format?.duration) || Number(v?.duration) || Number(a?.duration) || 0,
    createdAt: created ?? st.mtimeMs, createdFrom: created ? 'kayıt' : 'dosya tarihi', hasVideo: !!v, hasAudio: !!a, camera: tag('com.apple.quicktime.model', 'model', 'com.android.model') ?? null,
  };
  if (a) Object.assign(meta, { audioChannels: a.channels, audioRate: Number(a.sample_rate) });
  if (v) {
    let rot = Number(v.tags?.rotate ?? v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0); rot = ((Math.round(rot) % 360) + 360) % 360;
    const swap = rot === 90 || rot === 270; const sar = rate(String(v.sample_aspect_ratio ?? '1:1').replace(':', '/')) || 1;
    const avg = rate(v.avg_frame_rate); const real = rate(v.r_frame_rate); const fps = normFps(avg || real || 25);
    const w = Math.round(v.width * sar);
    // the sound often runs a little longer than the picture; cutting there would show black
    if (Number(v.duration) > 0) meta.duration = Math.min(meta.duration || Infinity, Number(v.duration));
    Object.assign(meta, {
      codec: v.codec_name, width: swap ? v.height : w, height: swap ? w : v.height, rotation: rot, fps, vfr: !!(avg && real && Math.abs(avg - real) / real > 0.02),
      pixFmt: v.pix_fmt, transfer: v.color_transfer ?? null, hdr: ['arib-std-b67', 'smpte2084'].includes(v.color_transfer),
    });
  }
  return meta;
}

function sampleSize(meta) {
  const k = T.sampleLong / Math.max(meta.width, meta.height); const even = (x) => Math.max(16, Math.round((x * k) / 2) * 2);
  return [even(meta.width), even(meta.height)];
}

/**
 * Decodes [t, t+dur) to small rgb24 frames with input seeking.
 * fast: start at the keyframe at or before t (2-3x quicker, up to one GOP early); needs `frames`.
 */
export async function grabFrames(file, { t = 0, dur, fps, w, h, frames, signal, timeout = 60000, pad = false, fast = false }) {
  const scale = pad ? `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=area,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2` : `scale=${w}:${h}:flags=area`;
  const args = [...(fast ? ['-noaccurate_seek'] : []), '-ss', String(round(Math.max(0, t), 4)), ...(dur && !fast ? ['-t', String(round(dur, 4))] : []), '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', `${fast ? 'setpts=PTS-STARTPTS,' : ''}${fps ? `fps=${fps},` : ''}${scale},setsar=1`,
    ...(frames ? ['-frames:v', String(frames)] : []), '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'];
  const { stdout } = await ffmpeg(args, { signal, timeout });
  const len = w * h * 3; const out = []; for (let o = 0; o + len <= stdout.length; o += len) out.push(stdout.subarray(o, o + len));
  return out;
}

function measureRun(frames, w, h, t0, dt) {
  let prev = null; const rows = [];
  for (const [i, f] of frames.entries()) {
    const m = frameStats(f, w, h); const row = { t: t0 + i * dt, ...m.stats, diff: 0, dx: 0, dy: 0, hist: m.hist, hd: 0 };
    if (prev) { row.diff = meanAbsDiff(prev.grey, m.grey); [row.dx, row.dy] = globalShift(prev.grey, m.grey, w, h); row.hd = histDistance(prev.hist, m.hist); }
    prev = m; rows.push(row);
  }
  return rows;
}
/** Shake = irregular movement (std of the shift); pan = steady movement (mean shift). Units: frame fraction at 8 fps. */
function motionOf(rows, dt) {
  const r = rows.slice(1); if (!r.length) return { motion: 0, shake: 0, pan: 0 };
  const k = 0.125 / dt; const X = r.map((v) => v.dx * k), Y = r.map((v) => v.dy * k);
  return { motion: mean(r.map((v) => v.diff)), shake: r.length > 1 ? Math.hypot(std(X), std(Y)) : 0, pan: Math.hypot(mean(X), mean(Y)) };
}

async function sampleVideo(meta, { signal, interval, onTick }) {
  const [w, h] = sampleSize(meta); const D = meta.duration; const samples = []; const cuts = [];
  if (meta.width * meta.height * meta.fps * D <= T.densePixelBudget) {
    const dt = 1 / T.denseFps;
    const rows = measureRun(await grabFrames(meta.path, { fps: T.denseFps, w, h, signal, timeout: 180000 }), w, h, 0, dt);
    rows.forEach((r, i) => {
      if (i && r.hd > T.cutHist && r.diff > T.cutDiff) cuts.push(r.t);
      // shifts across a cut are meaningless
      const win = rows.slice(Math.max(0, i - 2), i + 3).filter((x) => !(x.hd > T.cutHist && x.diff > T.cutDiff));
      samples.push({ ...r, ...motionOf([r, ...win], dt) });
    });
    onTick?.(1);
  } else {
    const n = Math.max(3, Math.ceil(D / interval)); const step = D / n; const dt = 1 / T.burstFps;
    const seg = await mapLimit(Array.from({ length: n }, (_, i) => clamp((i + 0.5) * step - T.burstSec / 2, 0, Math.max(0, D - T.burstSec - 0.1))), 2, async (t) => {
      let rows = [];
      try { rows = measureRun(await grabFrames(meta.path, { t, fast: true, frames: 4, fps: T.burstFps, w, h, signal }), w, h, t, dt); }
      catch (e) { if (e instanceof CancelledError) throw e; }
      onTick?.(1 / n); return rows;
    }, signal);
    let last = null; let refined = 0;
    for (const rows of seg) {
      if (!rows.length) continue;
      const m = rows[Math.floor(rows.length / 2)]; const s = { ...m, ...averageStats(rows.map(({ hist, ...x }) => x)), hist: m.hist, t: m.t, ...motionOf(rows, dt) };
      if (last && histDistance(last.hist, s.hist) > T.cutHist && refined < 12) {
        refined++; // a jump between samples: look closer to separate a real cut from a pan
        const fps = 6; const rs = measureRun(await grabFrames(meta.path, { t: last.t, dur: s.t - last.t + 0.2, fps, w, h, signal, timeout: 120000 }), w, h, last.t, 1 / fps);
        for (const r of rs) if (r.hd > T.cutHist && r.diff > T.cutDiff) cuts.push(r.t);
      }
      samples.push(s); last = s;
    }
  }
  if (!samples.length) throw new UserError(`Görüntü çözülemedi: ${meta.name}`, 'BOZUK');
  return { samples: samples.map(({ hist, dx, dy, hd, ...s }) => s), cuts };
}

/** 0.1 s RMS / zero-crossing profile, summarised in 1 s windows. Labels are estimates, not recognition. */
export async function audioProfile(file, { signal } = {}) {
  const rateHz = 8000; const win = 800; const rms = []; const zcr = []; let rest = Buffer.alloc(0);
  await ffmpeg(['-i', file, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(rateHz), '-f', 's16le', 'pipe:1'], {
    signal, timeout: 600000,
    onData: (d) => {
      const b = rest.length ? Buffer.concat([rest, d]) : d; let o = 0;
      for (; o + win * 2 <= b.length; o += win * 2) {
        let e = 0, z = 0, p = 0; for (let i = 0; i < win; i++) { const v = b.readInt16LE(o + i * 2); e += v * v; if ((v >= 0) !== (p >= 0)) z++; p = v; }
        rms.push(Math.sqrt(e / win) / 32768); zcr.push(z / win);
      }
      rest = b.subarray(o);
    },
  });
  const db = (x) => 20 * Math.log10(Math.max(x, 1e-6)); const secs = [];
  for (let i = 0; i < rms.length; i += 10) {
    const r = rms.slice(i, i + 10); const z = mean(zcr.slice(i, i + 10)); const m = mean(r); secs.push({ db: round(db(m), 1), mod: m > 1e-5 ? std(r) / m : 0, z });
  }
  const levels = secs.map((s) => s.db).sort((a, b) => a - b); const floor = levels[Math.floor(levels.length * 0.1)] ?? -90;
  const events = [];
  secs.forEach((s, i) => {
    let kind = null;
    if (s.db > -45 && s.db > floor + 4) {
      if (s.z > 0.26 && s.mod < 0.45) kind = 'alkış';
      else if (s.mod > 0.35 && s.z > 0.02 && s.z < 0.3) kind = 'konuşma';
    }
    if (!kind) return;
    const last = events.at(-1);
    if (last && last.kind === kind && i - last.end <= 2) { last.end = i + 1; last.db = Math.max(last.db, s.db); } else events.push({ kind, start: i, end: i + 1, db: s.db });
  });
  return { meanDb: round(db(Math.sqrt(mean(rms.map((x) => x * x)))), 1), peakDb: round(db(Math.max(0, ...rms)), 1), noiseDb: round(floor, 1), events: events.filter((e) => e.end - e.start >= 2) };
}

/** Score 0..1 with Turkish reasons. */
export function scoreSample(s) {
  const why = []; let q = 1;
  const sharp = clamp(Math.log(Math.max(s.sharp, 1) / T.blurry) / Math.log(T.sharpGood / T.blurry), 0, 1);
  if (s.sharp < T.blurry) { q *= 0.45 + 0.35 * (s.sharp / T.blurry); why.push('bulanık'); } else if (sharp > 0.6) why.push('net');
  if (s.shake > T.shake) { q *= clamp(1 - (s.shake - T.shake) * 25, 0.3, 0.9); why.push('sallantılı'); } else why.push('sabit');
  if (s.luma < T.dark) { q *= clamp(s.luma / T.dark, 0.3, 1); why.push('karanlık'); }
  if (s.luma > T.bright || s.clipHi > T.clipHi) { q *= 0.65; why.push('patlak ışık'); }
  let v = q * (0.62 + 0.18 * sharp);
  if (s.skin > 0.015 && s.skin < 0.5) { v += 0.14 * Math.min(1, s.skin / 0.08) * q; why.push('ten tonu var'); }
  if (s.pan > 0.004 && s.pan < 0.03 && s.shake <= T.shake) { v += 0.05; why.push('akıcı hareket'); }
  return { score: clamp(v, 0, 1), why };
}

export function pickSegments(samples, cuts, duration) {
  const bounds = [0, ...cuts, duration]; const segments = [];
  for (let b = 0; b < bounds.length - 1; b++) {
    const lo = bounds[b] + (b === 0 ? Math.min(T.edgeTrim, duration * 0.05) : 0.05); const hi = bounds[b + 1] - (b === bounds.length - 2 ? Math.min(T.edgeTrim, duration * 0.05) : 0.1);
    const inside = samples.filter((s) => s.t >= bounds[b] && s.t < bounds[b + 1]); if (hi - lo < T.minSegment) continue;
    let group = [];
    const flush = (endT) => {
      if (!group.length) return;
      const i0 = inside.indexOf(group[0]); const start = i0 > 0 ? (inside[i0 - 1].t + group[0].t) / 2 : lo; const end = Math.min(endT, hi);
      if (end - start >= T.minSegment) {
        const best = group.reduce((a, x) => (x.score > a.score ? x : a)); const count = {};
        for (const g of group) for (const y of g.why) count[y] = (count[y] ?? 0) + 1;
        segments.push({ start: round(start), end: round(end), score: round(mean(group.map((g) => g.score))), best: round(clamp(best.t, start, end)), bestScore: round(best.score), reasons: Object.entries(count).filter(([, c]) => c >= group.length / 2).map(([k]) => k) });
      }
      group = [];
    };
    inside.forEach((s, i) => { if (s.score >= T.usable) group.push(s); else flush(i ? (inside[i - 1].t + s.t) / 2 : s.t); });
    flush(hi);
  }
  return segments;
}

export async function analyzeFile(file, { signal, interval = 4, onTick } = {}) {
  const st = assertFile(file, 'Video'); const key = sha(`${CACHE_VERSION}|${file}|${st.size}|${st.mtimeMs}`); const cacheFile = path.join(workDir('cache', 'analiz'), `${key}.json`);
  const hit = readJson(cacheFile); if (hit?.interval <= interval + 0.01) { onTick?.(1); return { ...hit, cached: true }; }
  const meta = await probe(file, { signal });
  if (!meta.hasVideo || !(meta.duration > 0.2)) throw new UserError(`Görüntü yok ya da çok kısa: ${meta.name}`, 'BOZUK');
  const [vid, audio] = await Promise.all([
    sampleVideo(meta, { signal, interval, onTick }),
    meta.hasAudio ? audioProfile(file, { signal }).catch((e) => { if (e instanceof CancelledError) throw e; return null; }) : null,
  ]);
  const samples = vid.samples.map((s) => { const r = scoreSample(s); const o = {}; for (const [k, v] of Object.entries(s)) o[k] = round(v, 4); return { ...o, score: round(r.score), why: r.why }; });
  const logVotes = samples.filter((s) => s.p5 > T.logP5 && s.p95 - s.p5 < T.logRange && s.sat < T.logSat && s.contrast < 0.16 && s.contrast > 0.02).length / samples.length;
  const segments = pickSegments(samples, vid.cuts, meta.duration); const flags = [];
  if (logVotes >= 0.7) flags.push('log'); if (meta.hdr) flags.push('hdr'); if (meta.vfr) flags.push('vfr');
  if (meta.height > meta.width) flags.push('dikey'); if (!segments.length) flags.push('kullanışsız');
  const out = { ...meta, interval, cuts: vid.cuts.map((x) => round(x)), samples, segments, audio, flags, stats: averageStats(samples), score: round(segments.length ? Math.max(...segments.map((s) => s.bestScore)) : median(samples.map((s) => s.score))) };
  writeJson(cacheFile, out); return { ...out, cached: false };
}

/** Analyses a set; order (and therefore clip number) is recording time, then name. */
export async function analyzeSet(input, { signal, progress } = {}) {
  const { files, skipped } = listVideos(input); const jobs = cpuJobs();
  const metas = (await mapLimit(files, jobs * 2, async (f) => {
    try { return await probe(f, { signal }); } catch (e) { if (e instanceof CancelledError || e.code === 'FFMPEG_YOK') throw e; skipped.push({ path: f, neden: 'Dosya okunamadı (bozuk olabilir).' }); return null; }
  }, signal)).filter(Boolean);
  const total = metas.reduce((s, m) => s + m.duration, 0); const interval = clamp(total / T.targetSamples, T.minInterval, T.maxInterval);
  let done = 0; const tick = (m) => (x) => { done += x * m.duration; progress?.((100 * done) / Math.max(total, 1), `Görüntüler inceleniyor (${Math.min(100, Math.round((100 * done) / Math.max(total, 1)))}%)`); };
  // long clips first keeps the workers evenly loaded
  const order = [...metas].sort((a, b) => b.duration - a.duration);
  const clips = (await mapLimit(order, jobs, async (m) => {
    try { return await analyzeFile(m.path, { signal, interval, onTick: tick(m) }); }
    catch (e) { if (e instanceof CancelledError || e.code === 'FFMPEG_YOK') throw e; skipped.push({ path: m.path, neden: e.message }); return null; }
  }, signal)).filter(Boolean);
  throwIfAborted(signal);
  if (!clips.length) throw new UserError(`Hiçbir video okunamadı. ${skipped[0]?.neden ?? ''}`, 'VIDEO_YOK');
  clips.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name, 'tr', { numeric: true }) || (a.path < b.path ? -1 : 1));
  clips.forEach((c, i) => { c.no = i + 1; });
  return { clips, skipped, totalDuration: total, interval };
}

/** Average stats of the samples inside [from,to], or the nearest sample. */
export function statsBetween(clip, from, to) {
  const inside = clip.samples.filter((s) => s.t >= from - 0.1 && s.t <= to + 0.1); if (inside.length) return averageStats(inside);
  const mid = (from + to) / 2; return averageStats([clip.samples.reduce((a, s) => (Math.abs(s.t - mid) < Math.abs(a.t - mid) ? s : a))]);
}
export function summarize(set) {
  return {
    klip_sayisi: set.clips.length, toplam_sure: round(set.totalDuration, 1),
    klipler: set.clips.map((c) => ({
      no: c.no, path: c.path, sure: round(c.duration, 1), boyut: `${c.width}x${c.height}`, fps: round(c.fps, 2), ses: c.hasAudio, kamera: c.camera ?? undefined, puan: c.score, uyarilar: c.flags.length ? c.flags : undefined,
      iyi_bolumler: c.segments.slice().sort((a, b) => b.score - a.score).slice(0, 4).sort((a, b) => a.start - b.start).map((s) => ({ bas: s.start, son: s.end, puan: s.score, neden: s.reasons.join(', ') })),
      ses_olaylari: c.audio?.events.slice(0, 5).map((e) => `${e.kind} (tahmini) ${e.start}-${e.end} sn`),
    })),
    atlananlar: set.skipped,
  };
}
