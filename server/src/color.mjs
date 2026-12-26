// Shot matching. Differences are measured on frames, turned into Lumetri values with an assumed
// response, then checked on exported frames; the measured response corrects the assumption once.
import { frameStats } from './frames.mjs';
import { grabFrames } from './analyze.mjs';
import { CancelledError, clamp, discard, ffmpeg, median, round, workFile } from './util.mjs';

/** Every threshold used for corrections and for the final "fix by hand" list. */
export const C = {
  damp: { stops: 0.8, warm: 0.8, green: 0.8, con: 0.6, sat: 0.5 }, // never force an exact match: scenes really differ
  dead: { stops: 0.12, warm: 0.05, green: 0.03, con: 0.15, sat: 0.2 }, // smaller differences are left alone
  max: { stops: [-1.3, 1.6], warm: [-0.7, 0.7], green: [-0.35, 0.35], con: [-0.5, 0.5], sat: [-0.4, 0.4] },
  // assumed Lumetri response: param units per measured unit (stops / log2 ratios). Verified at run time.
  unit: { stops: 1, warm: 130, green: -180, con: 70, sat: 70 },
  key: { stops: 'exposure', warm: 'temperature', green: 'tint', con: 'contrast', sat: 'saturation' },
  limit: { exposure: [-2, 2.5], temperature: [-70, 70], tint: [-50, 50], contrast: [-60, 60], saturation: [60, 145] },
  colouredLight: 0.3, // mean saturation above this is stage/DJ light: its colour is intended
  residual: { stops: 0.45, warm: 0.2, green: 0.12 }, // still off by more than this after refinement -> warning
  skinMin: 0.02, skinDark: 0.3, frameDark: 0.12, clipHi: 0.15,
  maxVerify: 40,
};
const KEYS = Object.keys(C.unit); const lg = (a, b) => Math.log2((a + 0.004) / (b + 0.004));

/** Measured difference "after minus before" (or reference minus clip) in the model's units. */
export function difference(to, from) {
  return { stops: 2.2 * lg(to.luma, from.luma), warm: to.warm - from.warm, green: to.green - from.green, con: lg(to.contrast, from.contrast), sat: lg(to.sat, from.sat) };
}
export function desired(clip, ref) {
  const d = difference(ref, clip); if (clip.skin > C.skinMin && ref.skin > C.skinMin && clip.skin < 0.5 && ref.skin < 0.5) d.stops = 0.5 * d.stops + 0.5 * 2.2 * lg(ref.skinLuma, clip.skinLuma);
  const stage = clip.sat > C.colouredLight || ref.sat > C.colouredLight; const out = {};
  for (const k of KEYS) { let v = Math.abs(d[k]) < C.dead[k] ? 0 : d[k] * C.damp[k]; if (stage && (k === 'warm' || k === 'green' || k === 'sat')) v *= 0.25; out[k] = clamp(v, ...C.max[k]); }
  return out;
}

export function toParams(want, response = {}) {
  const p = {}; for (const k of KEYS) { const key = C.key[k]; const v = (want[k] * C.unit[k]) / (response[k] ?? 1); p[key] = round(clamp(key === 'saturation' ? 100 + v : v, ...C.limit[key]), 2); } return p;
}
/** Correction and look are additive; saturation is centred on 100. */
export function combine(a = {}, b = {}) {
  const out = { ...a }; const lim = { exposure: [-5, 5], saturation: [0, 200], sharpen: [-100, 100] };
  for (const [k, v] of Object.entries(b ?? {})) { if (typeof v !== 'number') continue; const s = k === 'saturation' ? (out[k] ?? 100) + v - 100 : (out[k] ?? 0) + v; out[k] = round(clamp(s, ...(lim[k] ?? [-100, 100])), 2); }
  return out;
}

/** Well exposed, neutral, sharp, with faces, and close to the typical clip. */
export function chooseReference(stats) {
  const med = { luma: median(stats.map((s) => s.luma)), warm: median(stats.map((s) => s.warm)), green: median(stats.map((s) => s.green)) }; let best = 0, bv = -Infinity;
  stats.forEach((s, i) => {
    const v = -2.5 * Math.abs(s.luma - 0.44) - 1.2 * Math.abs(s.warm - 0.08) - 1.5 * Math.abs(s.green) - 1.5 * Math.abs(s.luma - med.luma) - 0.8 * Math.abs(s.warm - med.warm) - Math.abs(s.green - med.green)
      - 3 * s.clipHi - (s.sat > C.colouredLight ? 0.5 : 0) + (s.skin > C.skinMin && s.skin < 0.5 ? 0.25 : 0) + 0.5 * Math.min(s.contrast, 0.2) + 0.03 * Math.log10(1 + s.sharp);
    if (v > bv + 1e-9) { bv = v; best = i; }
  });
  return best;
}
/** Log footage gets a mild base contrast/saturation lift; a real camera LUT is still advised. */
export const logBase = { contrast: 35, saturation: 125 };

function crop(buf, w, h, r) {
  const x0 = clamp(Math.round(r[0] * w), 0, w - 16), x1 = clamp(Math.round(r[2] * w), x0 + 16, w), y0 = clamp(Math.round(r[1] * h), 0, h - 16), y1 = clamp(Math.round(r[3] * h), y0 + 16, h);
  if (!x0 && !y0 && x1 === w && y1 === h) return [buf, w, h]; const out = Buffer.alloc((x1 - x0) * (y1 - y0) * 3); for (let y = y0; y < y1; y++) buf.copy(out, (y - y0) * (x1 - x0) * 3, (y * w + x0) * 3, (y * w + x1) * 3); return [out, x1 - x0, y1 - y0];
}
async function measure(file, t, srcW, srcH, region, signal) {
  const k = 320 / Math.max(srcW, srcH); const w = Math.max(32, Math.round((srcW * k) / 2) * 2), h = Math.max(32, Math.round((srcH * k) / 2) * 2);
  const [f] = await grabFrames(file, { t, frames: 1, w, h, signal, timeout: 30000 }); return f ? frameStats(...crop(f, w, h, region)).stats : null;
}

/**
 * items: [{track,start,end,file,in,srcW,srcH,stats,view,log,name}] ; look: params or null.
 * io: {setColor(items) -> results, exportFrame(time,path,w,h)}. Returns final params, warnings, report.
 */
export async function matchColors({ items, look = null, reference = null, seqW, seqH, io, match = true, signal, onProgress }) {
  const warnings = []; const warn = (time, severity, text) => warnings.push({ time: round(time, 2), severity, text }); if (!items.length) return { items: [], warnings, report: {} };
  const candidates = items.map((x, i) => i).filter((i) => !items[i].log); const pool = candidates.length ? candidates : items.map((x, i) => i);
  const refI = reference ?? pool[chooseReference(pool.map((i) => items[i].stats))]; const ref = items[refI].stats;
  for (const [i, x] of items.entries()) { x.want = !match || i === refI ? Object.fromEntries(KEYS.map((k) => [k, 0])) : desired(x.stats, ref); x.base = x.log && i !== refI ? logBase : null; if (x.base) { x.want.con = 0; x.want.sat = 0; } }
  const response = Object.fromEntries(KEYS.map((k) => [k, 1])); const paramsOf = (x, r) => { x.correction = combine(toParams(x.want, r), x.base ? { ...x.base } : null); return combine(x.correction, look); }; const missing = new Set();
  const send = async (list) => {
    for (let i = 0; i < list.length; i += 25) {
      const part = list.slice(i, i + 25); const res = (await io.setColor(part.map((x) => ({ track: x.track, start: x.start, params: x.params })))).results ?? [];
      part.forEach((x, j) => { const r = res[j]; const partial = r?.missingParams?.length > 0 && r.missingParams.length < Object.keys(x.params).length; x.applied = !!r && (r.ok !== false || partial); if (!x.applied) warn(x.start, 'elle', `Renk ayarı uygulanamadı: ${x.name}${r?.error ? ` (${r.error})` : ''}`); for (const m of r?.missingParams ?? []) missing.add(m); });
    }
  };
  for (const x of items) x.params = paramsOf(x, response); await send(items); onProgress?.(25);
  if (missing.size) warn(0, 'elle', `Lumetri'de bulunamayan ayarlar: ${[...missing].join(', ')}. Renk eşitleme eksik kalmış olabilir.`);

  // ---- verification on exported frames
  const size = seqW >= seqH ? [640, Math.round((640 * seqH) / seqW / 2) * 2] : [Math.round((640 * seqW) / seqH / 2) * 2, 640];
  const strength = (x) => KEYS.reduce((s, k) => s + Math.abs(x.want[k]) / C.max[k][1], 0) + (x.stats.skinLuma < C.skinDark && x.stats.skin > C.skinMin ? 1 : 0);
  const check = [refI, ...items.map((_, i) => i).filter((i) => i !== refI && items[i].applied).sort((a, b) => strength(items[b]) - strength(items[a]) || a - b).slice(0, C.maxVerify - 1)]; let exportFailed = 0; let stopped = false; // four failures in a row: every further frame would only waste minutes
  const verify = async (idx, from, to) => {
    let n = 0; let inRow = 0; for (const i of idx) { if (stopped) break; // one at a time: Premiere renders frames serially
      const x = items[i]; const mid = (x.end - x.start) / 2; const time = x.start + mid; const png = workFile('kareler', 'kontrol', '.png');
      try { x.before ??= await measure(x.file, x.in + mid, x.srcW, x.srcH, x.view?.src ?? [0, 0, 1, 1], signal); const r = await io.exportFrame(time, png, ...size); x.after = await measure(r?.path ?? png, 0, ...size, x.view?.out ?? [0, 0, 1, 1], signal); inRow = 0; }
      catch (e) { if (e instanceof CancelledError || e.code === 'BAGLANTI_KOPTU' || e.code === 'PANEL_YOK') throw e; exportFailed++; x.after = null; if (++inRow >= 4) { exportFailed += idx.length - idx.indexOf(i) - 1; stopped = true; } } finally { discard(png, `${png}.png`); }
      onProgress?.(from + ((to - from) * ++n) / idx.length);
    }
  };
  await verify(check, 25, 65); const R = items[refI]; const done = check.filter((i) => items[i].after && items[i].before);
  if (R.after && R.before && match) {
    const refEffect = difference(R.after, R.before); const effectOf = (x) => { const d = difference(x.after, x.before); for (const k of KEYS) d[k] -= refEffect[k]; return d; }; const ratios = Object.fromEntries(KEYS.map((k) => [k, []]));
    for (const i of done) { if (i === refI || items[i].base) continue; const x = items[i]; x.effect = effectOf(x); for (const k of KEYS) if (Math.abs(x.want[k]) > C.dead[k] * 1.5) { const r = x.effect[k] / x.want[k]; if (r > 0.05) ratios[k].push(r); } }
    for (const k of KEYS) if (ratios[k].length) response[k] = round(clamp(median(ratios[k]), 0.3, 3), 3);
    const redo = [];
    for (const [i, x] of items.entries()) {
      if (i === refI || !x.applied) continue; const own = {}; const off = x.effect ? KEYS.some((k) => Math.abs(x.want[k] - x.effect[k]) > C.dead[k]) : KEYS.some((k) => Math.abs(response[k] - 1) > 0.15 && Math.abs(x.want[k]) > C.dead[k]); if (!off) continue;
      for (const k of KEYS) { const r = x.effect && Math.abs(x.want[k]) > C.dead[k] * 1.5 ? x.effect[k] / x.want[k] : NaN; own[k] = r > 0.3 && r < 3 ? r : response[k]; }
      const next = paramsOf(x, own); if (JSON.stringify(next) !== JSON.stringify(x.params)) { x.params = next; redo.push(i); }
    }
    if (redo.length) { await send(redo.map((i) => items[i])); await verify(redo.filter((i) => check.includes(i)), 65, 98); }
    // ---- whatever is still off goes to the hand-fix list
    let bad = 0; for (const i of done) {
      const x = items[i]; if (i === refI || !x.after) continue; const e = effectOf(x); const raw = difference(ref, x.stats); const stage = x.stats.sat > C.colouredLight || ref.sat > C.colouredLight; x.residual = Object.fromEntries(KEYS.map((k) => [k, round(x.want[k] - e[k], 3)]));
      const clamped = { stops: raw.stops * C.damp.stops - x.want.stops, warm: raw.warm * C.damp.warm - x.want.warm, green: raw.green * C.damp.green - x.want.green }; const over = (k) => Math.abs(x.residual[k] + (stage && k !== 'stops' ? 0 : clamped[k])) > C.residual[k];
      if (!x.base && (over('warm') || over('green'))) { bad++; warn(x.start, 'elle', `İki kameranın rengi tam tutmadı, elle eşitleyin: ${x.name}`); } else if (!x.base && over('stops')) { bad++; warn(x.start, 'elle', `Parlaklık diğer kliplere tam uymadı: ${x.name}`); }
    }
    R.mismatched = bad;
  }
  for (const i of done) {
    const x = items[i]; const a = x.after; if (!a) continue;
    if (a.skin > C.skinMin && a.skin < 0.5 && a.skinLuma < C.skinDark) warn(x.start, 'elle', `Yüz karanlık kaldı, elle düzelt: ${x.name}`); else if (a.luma < C.frameDark) warn(x.start, 'elle', `Görüntü çok karanlık kaldı, elle düzelt: ${x.name}`);
    if (a.clipHi > C.clipHi) warn(x.start, 'elle', `Parlak alanlar patlıyor, kontrol edin: ${x.name}`);
  }
  if (exportFailed) warn(0, 'bilgi', `${exportFailed} klipte renk sonucu görüntü üzerinden doğrulanamadı.`); else if (match && !R.after) warn(0, 'bilgi', 'Renk sonucu doğrulanamadı.');
  onProgress?.(100);
  return { items, warnings, reference: refI, report: { referans: R.name, dogrulanan: done.length, tepki_katsayilari: response, uymayan: R.mismatched ?? 0 } };
}

/** Slow motion is pre-rendered: the UXP API cannot change clip speed. Uses only ffmpeg 4.1 features. */
export async function renderSlowMotion({ file, srcIn, srcOut, factor, fps, srcFps, srcDur = Infinity }, { signal, onProgress } = {}) {
  const out = workFile('agir-cekim', 'agir', '.mov'); const smooth = srcFps / factor >= fps * 0.9; const rate = Math.abs(fps - Math.round(fps)) < 1e-6 ? String(Math.round(fps)) : `${Math.round(fps * 1001)}/1001`;
  // ffmpeg ends a slowed clip up to a few frames early (4.1 more than newer builds), which would leave a black
  // hole on the timeline: read a little more than asked and cut to the exact frame count.
  const need = Math.ceil((srcOut - srcIn) * factor * fps - 1e-6), margin = 4 / srcFps + 0.02; const to = Math.min(srcOut + margin, Math.max(srcDur, srcOut)), from = Math.max(0, srcIn - Math.max(0, srcOut + margin - to));
  const vf = `setpts=${factor}*(PTS-STARTPTS),${smooth ? `fps=${rate}` : `minterpolate=fps=${rate}:mi_mode=blend`}`;
  try { await ffmpeg(['-ss', String(round(from, 4)), '-t', String(round(to - from, 4)), '-i', file, '-map', '0:v:0', '-an', '-vf', vf, '-frames:v', String(need), '-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le', '-n', out], { signal, timeout: 900000 }); }
  catch (e) { discard(out); throw e; } onProgress?.(100); return { path: out, smooth };
}
