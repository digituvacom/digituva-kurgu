// Pure planner: analysis + wishes -> JSON edit plan. No I/O, no clock, no randomness.
// Everything runs on integer sequence frames, so clips can neither overlap nor drift.
import { UserError, clamp, normFps, round, samePath } from './util.mjs';

export const SCENES = ['hazırlık', 'giriş', 'nikah', 'ilk_dans', 'eğlence', 'takı', 'final'];
const WEIGHT = { hazırlık: 0.12, giriş: 0.13, nikah: 0.2, ilk_dans: 0.17, eğlence: 0.2, takı: 0.08, final: 0.1 };
export const TEMPLATES = {
  dugun_filmi: { name: 'Düğün Filmi', min: 180, max: 480, def: 300, size: [1920, 1080], shot: [2.4, 7], want: 4.2, title: [1, 5] },
  klip: { name: 'Klip', min: 60, max: 300, def: 180, size: [1920, 1080], shot: [0.9, 4.5], want: 2.2, title: [0.8, 4] },
  reels: { name: 'Reels', min: 10, max: 90, def: 60, size: [1080, 1920], shot: [0.7, 3], want: 1.6, title: [0.4, 3] },
  uzun_film: { name: 'Uzun Film', min: 0, max: 4 * 3600, def: null, size: [1920, 1080], shot: [1.5, Infinity], want: null, title: [1, 6] },
};
export const TRACK = { main: 0, overlay: 1, title: 2, cameraAudio: 0, music: 1 };
const GAP = 600; // seconds between recordings that count as a new part in the long film

export function pickFps(clips) {
  const sum = new Map(); for (const c of clips) { let f = normFps(c.fps); while (f > 31) f /= 2; if (f < 20) continue; f = normFps(f); sum.set(f, (sum.get(f) ?? 0) + c.duration); }
  return [...sum].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 25;
}

/** Scale (percent of native size) and position so a source fills or fits the sequence. */
export function fit(srcW, srcH, W, H, cx = 0.5) {
  const cover = Math.max(W / srcW, H / srcH), contain = Math.min(W / srcW, H / srcH); const portraitInWide = srcH > srcW && W > H; const s = portraitInWide ? contain : cover;
  const w = (srcW * s) / W, h = (srcH * s) / H; // size relative to the frame
  const x = w > 1 ? clamp(0.5 + (0.5 - cx) * w, 1 - w / 2, w / 2) : 0.5; const src = w > 1 ? [(w / 2 - x) / w, 0, (w / 2 - x + 1) / w, 1] : [0, 0, 1, 1]; const out = [0, 0, 1, 1];
  if (h > 1) { src[1] = (h - 1) / 2 / h; src[3] = 1 - src[1]; } if (w < 1) { out[0] = (1 - w) / 2; out[2] = 1 - out[0]; } if (h < 1) { out[1] = (1 - h) / 2; out[3] = 1 - out[1]; }
  return { scale: round(s * 100, 2), position: [round(x, 4), 0.5], view: { src: src.map((v) => round(v, 4)), out: out.map((v) => round(v, 4)) }, bars: portraitInWide };
}

const resolver = (clips) => (ref, what) => { const c = clips.find((x) => (typeof ref === 'number' ? x.no === ref : samePath(x.path, ref) || x.name === ref)); if (!c) throw new UserError(`${what}: "${ref}" analiz edilen klipler arasında yok.`, 'KLIP_YOK'); return c; };
const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const voiceIn = (c, a, b) => (c.audio?.events ?? []).filter((e) => overlap(a, b, e.start, e.end) > 0.5);

function sceneFinder(clips, scenes, find) {
  const list = (scenes ?? []).map((s) => { if (!SCENES.includes(s.label)) throw new UserError(`Bilinmeyen sahne etiketi: ${s.label}. Geçerli olanlar: ${SCENES.join(', ')}`, 'SAHNE'); return { c: find(s.clip, 'Sahne listesi'), a: s.start ?? 0, b: s.end ?? Infinity, label: s.label }; });
  if (!list.length) return null;
  return (c, t) => {
    const own = list.filter((s) => s.c === c); const hit = own.filter((s) => t >= s.a && t <= s.b).sort((x, y) => (x.b - x.a) - (y.b - y.a))[0]; if (hit) return hit.label;
    if (own.length) return own.reduce((x, s) => (Math.min(Math.abs(s.a - t), Math.abs(s.b - t)) < Math.min(Math.abs(x.a - t), Math.abs(x.b - t)) ? s : x)).label;
    const before = list.filter((s) => s.c.no < c.no).sort((x, y) => y.c.no - x.c.no || y.a - x.a)[0]; const after = list.filter((s) => s.c.no > c.no).sort((x, y) => x.c.no - y.c.no || x.a - y.a)[0];
    return (before && (!after || c.no - before.c.no <= after.c.no - c.no) ? before : after).label;
  };
}

function moments(clips, tpl, sceneOf, landscape) {
  const out = [];
  for (const c of clips) for (const s of c.segments) {
    const len = s.end - s.start; const n = Math.max(1, Math.floor(len / (tpl.want * 1.35)));
    for (let k = 0; k < n; k++) {
      const a = s.start + (len * k) / n, b = s.start + (len * (k + 1)) / n; const inside = c.samples.filter((x) => x.t >= a && x.t <= b); const top = inside.reduce((x, y) => (!x || y.score > x.score ? y : x), null);
      let score = top ? top.score : s.score; const voices = voiceIn(c, a, b); if (landscape && c.height > c.width) score -= 0.3; if (voices.some((v) => v.kind === 'alkış')) score += 0.06;
      out.push({ c, a, b, peak: clamp(top?.t ?? s.best, a, b), score, voice: voices.length > 0, skinX: top?.skin > 0.01 && top.skin < 0.4 ? top.skinX : 0.5, scene: sceneOf?.(c, (a + b) / 2) ?? null, reasons: s.reasons });
    }
  }
  return out;
}

/** Best n moments with coverage of every scene (or of every part of the day). */
function choose(pool, must, n, clips, hasScenes) {
  const key = (m) => (hasScenes ? m.scene : Math.floor(((m.c.no - 1) * Math.min(8, clips.length)) / clips.length)); const groups = new Map(); for (const m of pool) { const k = key(m); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  const used = new Map(); for (const m of must) used.set(m.c, (used.get(m.c) ?? 0) + 1); const picked = []; const left = Math.max(0, n - must.length); const free = new Set(pool.filter((m) => !must.some((x) => x.c === m.c && overlap(x.a, x.b, m.a, m.b) > 0.3)));
  const take = (list) => { let best = null, bv = -Infinity; for (const m of list) { if (!free.has(m)) continue; const v = m.score - 0.2 * (used.get(m.c) ?? 0); if (v > bv + 1e-9) { bv = v; best = m; } } if (!best) return false; free.delete(best); used.set(best.c, (used.get(best.c) ?? 0) + 1); picked.push(best); return true; };
  const w = (k) => (hasScenes ? WEIGHT[k] : 1); const sum = [...groups.keys()].reduce((s, k) => s + w(k), 0);
  for (const [k, list] of groups) { const q = Math.max(1, Math.round((left * w(k)) / sum)); for (let i = 0; i < q && picked.length < left; i++) if (!take(list)) break; }
  while (picked.length < left && take(pool));
  return picked;
}

export function buildPlan(input) {
  const { clips, template, scenes, mustInclude = [], slowMotion = [], titles = {}, overlays = [], transitions = 'auto', music = null, name, look = null, resolution } = input;
  const tpl = TEMPLATES[template]; if (!tpl) throw new UserError(`Bilinmeyen şablon: ${template}`, 'SABLON'); if (!clips?.length) throw new UserError('Kurgulanacak klip yok.', 'VIDEO_YOK');
  const fps = normFps(input.fps ?? pickFps(clips)); const [W, H] = input.size ?? (resolution === '4k' ? tpl.size.map((x) => x * 2) : tpl.size); const F = (s) => Math.round(s * fps); const S = (f) => round(f / fps, 6);
  const warnings = []; const warn = (time, severity, text) => warnings.push({ time: round(time ?? 0, 2), severity, text }); const find = resolver(clips); const sceneOf = sceneFinder(clips, scenes, find); const landscape = W > H;
  const long = template === 'uzun_film'; let target = input.targetDuration ?? tpl.def; if (target != null) { const t = clamp(target, tpl.min, tpl.max); if (t !== target) warn(0, 'bilgi', `${tpl.name} için süre ${tpl.min}-${tpl.max} saniye arasında olmalı; ${t} saniye kullanıldı.`); target = t; }

  // must-include and slow motion become fixed moments
  const fixed = [];
  for (const m of mustInclude) {
    const c = find(m.clip, 'Mutlaka olacaklar'); if (!(m.time >= 0 && m.time <= c.duration)) throw new UserError(`Mutlaka olacaklar: ${c.name} içinde ${m.time}. saniye yok (süre ${round(c.duration, 1)} sn).`, 'ARALIK');
    const d = Math.min(m.duration ?? Math.min(tpl.want ?? 8, tpl.shot[1]), c.duration); const a = clamp(m.time - (m.duration ? 0 : d * 0.35), 0, Math.max(0, c.duration - d));
    if (m.scene && !SCENES.includes(m.scene)) throw new UserError(`Bilinmeyen sahne etiketi: ${m.scene}`, 'SAHNE');
    const voices = voiceIn(c, a, a + d); const near = c.samples.reduce((x, s) => (Math.abs(s.t - m.time) < Math.abs(x.t - m.time) ? s : x));
    fixed.push({ c, a, b: Math.min(c.duration, a + d), loose: Math.min(c.duration, a + d + 2), exact: d, peak: a + d / 2, score: 2, must: true, label: m.label ?? null, voice: voices.length > 0, keepAudio: m.keepAudio, skinX: near.skin > 0.01 && near.skin < 0.4 ? near.skinX : 0.5, scene: m.scene ?? sceneOf?.(c, m.time) ?? null, reasons: ['özellikle istendi'], poor: near.score < 0.42 ? near.why : null });
  }
  for (const m of slowMotion) {
    const c = find(m.clip, 'Ağır çekim'); const factor = clamp(m.factor ?? 2, 1.1, 8); if (!(m.start >= 0 && m.end > m.start && m.end <= c.duration + 0.05)) throw new UserError(`Ağır çekim: ${c.name} için ${m.start}-${m.end} aralığı geçersiz.`, 'ARALIK');
    if (m.end - m.start > 30) throw new UserError('Ağır çekim aralığı en fazla 30 saniye olabilir.', 'ARALIK');
    const end = Math.min(m.end, c.duration); const d = (end - m.start) * factor; const near = c.samples.reduce((x, s) => (Math.abs(s.t - m.start) < Math.abs(x.t - m.start) ? s : x));
    fixed.push({ c, a: m.start, b: end, exact: d, slow: { factor, srcIn: m.start, srcOut: end, smooth: c.fps / factor >= fps * 0.9 }, peak: m.start, score: 2, must: true, label: 'ağır çekim', voice: false, keepAudio: false, skinX: near.skinX ?? 0.5, scene: sceneOf?.(c, m.start) ?? null, reasons: ['ağır çekim istendi'] });
  }

  const beats = (music?.beats ?? []).map(F); const energyAt = (f) => music?.energy?.[Math.floor(f / fps / 2)] ?? 0.5; const orderKey = (m) => (m.scene ? SCENES.indexOf(m.scene) : 0); const chrono = (x, y) => orderKey(x) - orderKey(y) || x.c.no - y.c.no || x.a - y.a;
  const limit = (m) => Math.floor((m.slow ? (m.slow.srcOut - m.slow.srcIn) * m.slow.factor : m.c.duration - 1 / Math.max(m.c.fps, 1)) * fps + 1e-6);

  /** Lays moments one after another; each cut lands on a beat when there is one in reach. */
  const layout = (list, cap) => {
    const out = []; let at = 0;
    for (const m of list) {
      if (cap && at >= cap) break; const srcA = m.slow ? 0 : Math.ceil(m.a * fps - 1e-6), srcB = Math.min(limit(m), m.slow ? Infinity : Math.floor((m.loose ?? m.b) * fps + 1e-6)); const avail = srcB - srcA; if (avail < F(0.5)) continue;
      const e = energyAt(at); const lively = m.scene === 'eğlence' ? 0.8 : m.scene === 'nikah' && m.voice ? 1.6 : 1; let want = m.exact ? F(m.exact) : long ? avail : F(tpl.want * (1.35 - 0.7 * e) * lively);
      let lo = m.exact ? Math.min(F(m.exact) - 2, avail) : Math.min(F(tpl.shot[0]), avail); const hi = m.exact ? Math.min(avail, F(m.exact + 2)) : long ? avail : Math.min(avail, F(tpl.shot[1] * (m.voice && m.scene === 'nikah' ? 1.5 : 1))); if (m.slow) lo = Math.min(lo, F(1)); want = clamp(want, lo, hi);
      let len = want, onBeat = false; if (beats.length && !long) { let best = null; for (const b of beats) { const d = b - at; if (d < lo) continue; if (d > hi) break; if (best === null || Math.abs(d - want) < Math.abs(best - want)) best = d; } if (best !== null) { len = best; onBeat = true; } }
      if (cap && at + len > cap && !m.exact) { len = cap - at; if (len < F(0.5)) break; onBeat = false; }
      const inF = m.slow ? 0 : m.must && m.exact ? srcA : clamp(Math.round(m.peak * fps - len / 2), srcA, srcB - len); out.push({ m, start: at, end: at + len, inF, onBeat }); at += len;
    }
    return out;
  };

  let laid;
  if (long) {
    const pool = []; for (const c of clips) { let cur = null; const segs = []; for (const s of c.segments) { if (cur && s.start - cur.end < 2 && !c.cuts.some((x) => x > cur.end - 0.2 && x < s.start + 0.2)) { cur.end = s.end; cur.score = Math.max(cur.score, s.score); } else segs.push(cur = { ...s }); }
      for (const s of segs) if (s.end - s.start >= tpl.shot[0]) pool.push({ c, a: s.start, b: s.end, peak: (s.start + s.end) / 2, score: s.score, voice: voiceIn(c, s.start, s.end).length > 0, skinX: 0.5, scene: sceneOf?.(c, s.start) ?? null, reasons: s.reasons }); }
    let list = pool; for (const m of fixed) { const i = list.findIndex((p) => p.c === m.c && p.a <= m.a + 0.05 && p.b >= m.b - 0.05); if (i >= 0 && !m.slow) { list[i].label = m.label; list[i].must = true; } else { list = list.flatMap((p) => { if (p.c !== m.c || overlap(p.a, p.b, m.a, m.b) <= 0) return [p]; return [{ ...p, b: m.a }, { ...p, a: m.b }].filter((q) => q.b - q.a >= tpl.shot[0]); }); list.push(m); } }
    if (target) { let sum = list.reduce((s, m) => s + (m.exact ?? m.b - m.a), 0); for (const m of [...list].filter((x) => !x.must).sort((x, y) => x.score - y.score)) { if (sum <= target) break; sum -= m.b - m.a; list = list.filter((x) => x !== m); } }
    // chronological: the long film never reorders the day
    laid = layout(list.sort((x, y) => x.c.no - y.c.no || x.a - y.a), 0);
    if (laid.length && laid.at(-1).end / fps < 1200) warn(0, 'bilgi', `Kullanılabilir görüntü ${Math.round(laid.at(-1).end / fps / 60)} dakika; uzun film 20 dakikanın altında kaldı.`);
  } else {
    const pool = moments(clips, tpl, sceneOf, landscape); const cap = F(target); let n = Math.max(1, Math.round(target / tpl.want)); let best = null;
    for (let i = 0; i < 14; i++) {
      const list = [...fixed, ...choose(pool, fixed, n, clips, !!sceneOf)].sort(chrono); const L = layout(list, 0); const total = L.at(-1)?.end ?? 0; const fits = total >= cap; if (fits ? !best?.fits || L.length < best.L.length : !best || (!best.fits && total > best.total)) best = { L, total, fits, list, n };
      if (Math.abs(total - cap) < F(tpl.shot[0])) break; const next = Math.max(1, Math.round(n * clamp(cap / Math.max(total, 1), 0.6, 1.7))); if (next === n || next > pool.length * 1.7 + fixed.length + 1) { if (fits || n >= pool.length + fixed.length) break; n = Math.min(pool.length + fixed.length, n + 1); } else n = next;
    }
    // trim to the target without losing the ending: drop the weakest optional moments first
    let list = best.list; let L = best.L; while (L.length > 1 && L.at(-1).end - (L.at(-1).end - L.at(-1).start) * 0.5 > cap) { const weak = L.filter((x) => !x.m.must).sort((x, y) => x.m.score - y.m.score)[0]; if (!weak) break; list = list.filter((m) => m !== weak.m); L = layout(list, 0); }
    laid = L; const last = L.at(-1); if (last && last.end > cap && !last.m.exact && cap - last.start >= F(tpl.shot[0])) { last.end = cap; }
    const total = (last?.end ?? 0) / fps; if (total < target * 0.85) warn(0, 'bilgi', `Yeterince iyi görüntü bulunamadı: film ${Math.round(target)} yerine ${Math.round(total)} saniye oldu.`);
    if (fixed.length && total > target * 1.15) warn(0, 'bilgi', 'Mutlaka olması istenen anlar hedef süreyi aştı; film daha uzun oldu.');
  }
  if (!laid.length) throw new UserError('Kullanılabilir hiçbir bölüm bulunamadı: görüntüler çok karanlık, bulanık ya da sallantılı. İstediğiniz anları must_include ile verin.', 'KULLANILABILIR_YOK');

  const duck = []; const seen = new Set();
  const out = laid.map((x, i) => {
    const { m } = x; const { c } = m; const start = x.start / fps, a = x.inF / fps, b = (x.inF + x.end - x.start) / fps; const vo = m.slow ? [] : voiceIn(c, a, b); let keep = !!c.hasAudio && !m.slow;
    if (music && !long) keep &&= m.keepAudio === true || (m.keepAudio !== false && template === 'dugun_filmi' && ((m.scene === 'nikah' && vo.length > 0) || (m.must && vo.length > 0))); if (m.keepAudio === false) keep = false;
    if (keep && music) { if (long) for (const e of vo) duck.push({ start: round(start + Math.max(0, e.start - a), 3), end: round(start + Math.min(b, e.end) - a, 3) }); else duck.push({ start: S(x.start), end: S(x.end) }); }
    const g = fit(c.width, c.height, W, H, m.skinX);
    if (m.poor) warn(start, 'elle', `İstenen an teknik olarak zayıf (${m.poor.filter((w) => !['net', 'sabit', 'ten tonu var', 'akıcı hareket'].includes(w)).join(', ') || 'düşük puan'}), kontrol edin: ${c.name}`);
    if (!seen.has(c)) {
      seen.add(c); if (c.flags.includes('log')) warn(start, 'elle', `Log (soluk) çekim gibi görünüyor, kameranın LUT dosyası gerekebilir: ${c.name}`); if (c.flags.includes('hdr')) warn(start, 'elle', `HDR çekim: renk yönetimini Premiere'de kontrol edin: ${c.name}`);
      if (g.bars) warn(start, 'elle', `Dikey çekim, yanlarda siyah boşluk var: ${c.name}`); if (c.flags.includes('vfr')) warn(start, 'bilgi', `Değişken kare hızlı kayıt; ses kayarsa kontrol edin: ${c.name}`);
      if (g.scale > 130) warn(start, 'bilgi', `Görüntü %${Math.round(g.scale)} büyütüldü, netlik düşebilir: ${c.name}`);
    }
    if (m.slow && !m.slow.smooth) warn(start, 'elle', `Ağır çekim için kare hızı yetersiz, ara kareler üretildi; hareket yapay görünebilir: ${c.name}`);
    return { index: i, path: c.path, clipNo: c.no, start: S(x.start), end: S(x.end), startFrame: x.start, endFrame: x.end, in: S(x.inF), out: S(x.inF + x.end - x.start), sourceDuration: m.slow ? round((m.slow.srcOut - m.slow.srcIn) * m.slow.factor, 4) : c.duration, videoTrack: TRACK.main, audioTrack: TRACK.cameraAudio, keepAudio: keep, scene: m.scene, label: m.label ?? null, score: round(m.score, 3), reasons: m.reasons, onBeat: x.onBeat, slow: m.slow ?? null, transform: { scale: g.scale, position: g.position }, view: g.view };
  });
  const endF = laid.at(-1).end; const duration = S(endF);

  // transitions only where both clips have spare material (handles)
  const trans = []; const kinds = { dugun_filmi: ['cross_dissolve', 1], klip: ['dip_white', 0.4], reels: ['cross_dissolve', 0.3], uzun_film: ['dip_black', 1] };
  if (transitions !== 'none') {
    const [autoType, autoLen] = kinds[template]; const type = transitions === 'auto' ? autoType : transitions; let skipped = 0;
    for (let i = 1; i < out.length; i++) {
      const p = out[i - 1], q = out[i]; const cp = clips[p.clipNo - 1] ?? clips[0], cq = clips[q.clipNo - 1] ?? clips[0]; const change = sceneOf && !long ? p.scene !== q.scene : cq.createdAt - (cp.createdAt + cp.duration * 1000) > GAP * 1000; if (!change) continue;
      const room = 2 * Math.min(p.sourceDuration - p.out - 2 / fps, q.in - 1 / fps, (p.end - p.start) / 3, (q.end - q.start) / 3); const d = Math.min(autoLen, room); if (d < 0.2) { skipped++; continue; } trans.push({ track: TRACK.main, start: q.start, edge: 'start', type, duration: S(F(d)) });
    }
    if (skipped) warn(0, 'bilgi', `${skipped} geçiş, kliplerde yedek görüntü kalmadığı için düz kesme bırakıldı.`);
    const edge = Math.min(template === 'reels' ? 0.4 : 1.2, duration / 6); if (template !== 'reels') trans.push({ track: TRACK.main, start: out[0].start, edge: 'start', type: 'dip_black', duration: S(F(edge)) }); trans.push({ track: TRACK.main, start: out.at(-1).start, edge: 'end', type: 'dip_black', duration: S(F(Math.min(edge, (out.at(-1).end - out.at(-1).start) / 2))) });
  }

  // titles: never overlapping on their track
  const tl = []; const wantTitles = []; const [t0, td] = tpl.title;
  if (titles.names) wantTitles.push({ text: titles.names, subtitle: titles.date ?? '', start: t0, duration: td, role: 'açılış' }); if (titles.closing) wantTitles.push({ text: titles.closing, subtitle: titles.closingSubtitle ?? '', start: duration - td - 0.5, duration: td, role: 'kapanış' });
  for (const t of titles.extra ?? []) wantTitles.push({ ...t, duration: t.duration ?? 4, role: 'ek' });
  for (const t of wantTitles.sort((x, y) => x.start - y.start)) {
    const s = F(Math.max(0, t.start)), e = Math.min(endF, s + F(t.duration)); if (e - s < F(1) || (tl.length && s < F(tl.at(-1).start + tl.at(-1).duration))) { warn(t.start, 'elle', `"${t.text}" yazısı için yer kalmadı, eklenmedi.`); continue; }
    tl.push({ style: titles.style ?? null, font: titles.font ?? null, color: titles.color ?? null, ...t, subtitle: t.subtitle ?? '', start: S(s), duration: S(e - s), track: TRACK.title });
  }
  const ov = []; for (const o of [...overlays].sort((x, y) => (x.start ?? 0) - (y.start ?? 0))) { const s = F(clamp(o.start ?? 0, 0, duration)), e = Math.min(endF, s + F(o.duration ?? 6)); if (e - s < F(0.5) || (ov.length && s < F(ov.at(-1).start + ov.at(-1).duration))) { warn(o.start ?? 0, 'bilgi', `"${o.id}" ışık efekti çakıştığı için eklenmedi.`); continue; } ov.push({ id: o.id, start: S(s), duration: S(e - s), track: TRACK.overlay }); }

  return {
    version: 1, template, sequence: { name: name || `${tpl.name}`, width: W, height: H, fps: round(fps, 6), duration }, look, clips: out, transitions: trans, titles: tl, overlays: ov,
    music: music ? { length: duration, duck, fadeIn: long ? 2 : 0.3, fadeOut: Math.min(4, duration / 5), duckDb: long ? -18 : -14, targetDb: long ? -26 : -17, track: TRACK.music } : null, warnings,
    stats: { cutsOnBeat: out.filter((c) => c.onBeat).length, usedSources: seen.size, scenes: sceneOf ? SCENES.filter((s) => out.some((c) => c.scene === s)) : null },
  };
}

/** Structural check, also used by the tests. Returns a list of problems. */
export function checkPlan(p) {
  const bad = []; const fps = p.sequence.fps; let prev = 0;
  for (const c of p.clips) { if (c.startFrame !== prev) bad.push(`klip ${c.index}: boşluk/çakışma`); prev = c.endFrame; if (c.endFrame <= c.startFrame) bad.push(`klip ${c.index}: süre yok`); if (c.in < -1e-6 || c.out > c.sourceDuration + 1e-3) bad.push(`klip ${c.index}: kaynak dışı`); if (Math.abs(c.in * fps - Math.round(c.in * fps)) > 1e-3) bad.push(`klip ${c.index}: kareye oturmuyor`); }
  for (const k of ['titles', 'overlays']) p[k].forEach((t, i) => { if (i && t.start < p[k][i - 1].start + p[k][i - 1].duration - 1e-4) bad.push(`${k} ${i}: çakışma`); if (t.start + t.duration > p.sequence.duration + 1e-3) bad.push(`${k} ${i}: taşma`); });
  return bad;
}
