import fs from 'node:fs';
import path from 'node:path';
import { UserError, assertFile, clamp, discard, ffmpeg, mean, readJson, round, sha, throwIfAborted, workDir, writeJson } from './util.mjs';

const SR = 22050; const N = 1024; const HOP = 256; const MAX_SONG = 20 * 60;

/** Radix-2 magnitude spectrum of a real frame. */
export function makeFft(n) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), rev = new Uint32Array(n); const bits = Math.log2(n);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const re = new Float64Array(n), im = new Float64Array(n);
  return (x, out) => {
    for (let i = 0; i < n; i++) { re[rev[i]] = x[i]; im[i] = 0; }
    for (let s = 2; s <= n; s <<= 1) { const h = s >> 1, step = n / s; for (let i = 0; i < n; i += s) for (let j = 0, k = 0; j < h; j++, k += step) {
      const a = i + j, b = a + h; const tr = re[b] * cos[k] + im[b] * sin[k], ti = im[b] * cos[k] - re[b] * sin[k]; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    } }
    for (let i = 0; i <= n / 2; i++) out[i] = Math.hypot(re[i], im[i]);
  };
}

/** Pure: samples (mono Float32) -> tempo, beats, sections. */
export function detectBeats(x, sr = SR) {
  const frames = Math.max(0, Math.floor((x.length - N) / HOP) + 1); const rate = sr / HOP; const duration = x.length / sr;
  const none = { bpm: null, confidence: 0, beats: [], downbeats: [], duration };
  if (frames < rate * 4) return none;
  const fft = makeFft(N); const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const buf = new Float64Array(N); let mag = new Float64Array(N / 2 + 1), prev = new Float64Array(N / 2 + 1); const onset = new Float64Array(frames), low = new Float64Array(frames);
  const lowBin = Math.ceil((160 * N) / sr);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < N; i++) buf[i] = x[f * HOP + i] * win[i];
    fft(buf, mag); let s = 0, l = 0;
    for (let k = 1; k <= N / 2; k++) { mag[k] = Math.log1p(20 * mag[k]); const d = mag[k] - prev[k]; if (d > 0) { s += d; if (k <= lowBin) l += d; } }
    if (f) { onset[f] = s; low[f] = l; } [mag, prev] = [prev, mag];
  }
  // remove the local mean, keep peaks
  const R = Math.round(rate * 0.5); const pre = new Float64Array(frames + 1); for (let i = 0; i < frames; i++) pre[i + 1] = pre[i] + onset[i];
  const env = new Float64Array(frames); let e2 = 0;
  for (let i = 0; i < frames; i++) { const a = Math.max(0, i - R), b = Math.min(frames, i + R + 1); env[i] = Math.max(0, onset[i] - (pre[b] - pre[a]) / (b - a)); e2 += env[i] ** 2; }
  const sd = Math.sqrt(e2 / frames); if (sd < 1e-3) return none; for (let i = 0; i < frames; i++) env[i] /= sd;
  // autocorrelation with a log-normal prior around 115 bpm; harmonics support the estimate
  const lagMin = Math.floor((rate * 60) / 190), lagMax = Math.ceil((rate * 60) / 55); const M = Math.min(frames, Math.round(rate * 240));
  const ac = new Float64Array(lagMax * 2 + 2); for (let L = lagMin; L < ac.length; L++) { let s = 0; for (let i = L; i < M; i++) s += env[i] * env[i - L]; ac[L] = s / Math.max(1, M - L); }
  let e0 = 0; for (let i = 0; i < M; i++) e0 += env[i] ** 2; e0 /= M;
  const near = (L) => Math.max(ac[L] ?? 0, ac[L - 1] ?? 0, ac[L + 1] ?? 0);
  let bestL = lagMin, best = -1; for (let L = lagMin; L <= lagMax; L++) { const p = Math.exp(-0.5 * (Math.log2(((60 * rate) / L) / 115) / 0.7) ** 2); const v = (ac[L] + 0.5 * near(2 * L)) * p; if (v > best) { best = v; bestL = L; } }
  const [a, b, c] = [ac[bestL - 1], ac[bestL], ac[bestL + 1]]; const den = a - 2 * b + c; const lag = bestL + (Math.abs(den) > 1e-9 ? clamp((a - c) / (2 * den), -0.5, 0.5) : 0);
  // dynamic programming beat tracker (Ellis 2007)
  const score = Float64Array.from(env), back = new Int32Array(frames).fill(-1); const tight = 100;
  for (let i = 0; i < frames; i++) { let bv = 0, bj = -1; const lo = Math.max(0, Math.round(i - 2 * lag)), hi = i - Math.round(lag / 2); for (let j = lo; j <= hi; j++) { const v = score[j] - tight * Math.log((i - j) / lag) ** 2; if (v > bv) { bv = v; bj = j; } } score[i] += bv; back[i] = bj; }
  let end = frames - 1; for (let i = Math.max(0, frames - Math.round(lag * 1.5)); i < frames; i++) if (score[i] > score[end]) end = i;
  const idx = []; for (let i = end; i >= 0; i = back[i]) idx.push(i); idx.reverse();
  // the flux peaks when the onset enters the window; centre of the newest hop
  const time = (i) => (i * HOP + N * 0.62) / sr; const beats = idx.map(time).filter((t) => t < duration);
  let phase = 0, pv = -1; for (let p = 0; p < 4; p++) { let s = 0, k = 0; for (let i = p; i < idx.length; i += 4) { let m = 0; for (let d = -2; d <= 2; d++) m = Math.max(m, low[idx[i] + d] ?? 0); s += m; k++; } if (k && s / k > pv) { pv = s / k; phase = p; } }
  const steps = beats.slice(1).map((t, i) => t - beats[i]).sort((p, q) => p - q); const med = steps[steps.length >> 1] || lag / rate;
  return { bpm: round(60 / mean(steps.filter((s) => Math.abs(s - med) < med * 0.15).concat(steps.length ? [] : [med])), 2), confidence: round(clamp(b / e0, 0, 1), 2), beats: beats.map((t) => round(t, 4)), downbeats: beats.filter((_, i) => i % 4 === phase).map((t) => round(t, 4)), duration };
}

/** Energy per 2 s and merged sections: sakin / orta / yüksek. */
export function sectionEnergy(x, sr = SR) {
  const w = 2 * sr; const e = []; for (let i = 0; i < x.length; i += w) { let s = 0; const n = Math.min(w, x.length - i); for (let j = 0; j < n; j++) s += x[i + j] ** 2; e.push(Math.sqrt(s / n)); }
  const sm = e.map((_, i) => mean(e.slice(Math.max(0, i - 1), i + 2))); const s = [...sm].sort((a, b) => a - b); const lo = s[Math.floor(s.length * 0.1)] ?? 0, hi = s[Math.floor(s.length * 0.9)] ?? 1;
  // a flat song has no quiet or loud parts
  const span = hi - lo; const energy = sm.map((v) => (span > hi * 0.15 ? clamp((v - lo) / span, 0, 1) : 0.5));
  const sections = []; energy.forEach((v, i) => { const kind = v < 0.35 ? 'sakin' : v > 0.7 ? 'yüksek' : 'orta'; const last = sections.at(-1); if (last?.kind === kind) last.end = (i + 1) * 2; else sections.push({ kind, start: i * 2, end: (i + 1) * 2 }); });
  if (sections.length) sections.at(-1).end = round(x.length / sr); return { energy: energy.map((v) => round(v, 2)), sections };
}

export async function analyzeMusic(file, { signal } = {}) {
  const st = assertFile(file, 'Müzik'); const cache = path.join(workDir('cache', 'muzik'), `${sha(`3|${file}|${st.size}|${st.mtimeMs}`)}.json`);
  const hit = readJson(cache); if (hit) return hit;
  const { stdout } = await ffmpeg(['-t', String(MAX_SONG), '-i', file, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(SR), '-f', 'f32le', 'pipe:1'], { signal, timeout: 120000 });
  const x = new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length >> 2) * 4)); if (x.length < SR) throw new UserError('Müzik dosyası okunamadı ya da çok kısa.', 'BOZUK');
  let s = 0, p = 0; for (const v of x) { s += v * v; p = Math.max(p, Math.abs(v)); }
  const out = { path: file, ...detectBeats(x), ...sectionEnergy(x), rmsDb: round(10 * Math.log10(s / x.length + 1e-12), 1), peakDb: round(20 * Math.log10(p + 1e-9), 1) };
  writeJson(cache, out); return out;
}

const XF = 1.5; // crossfade between songs / loop repeats
/** Places songs one after another (looping the list) until `length` is covered. Joins land on the beat grid. */
export function layoutSongs(songs, length) {
  const parts = []; let at = 0, i = 0;
  while (at < length - 0.05) {
    const s = songs[i % songs.length]; const repeats = i + 1 < songs.length || length - at > s.duration;
    let len = s.duration;
    if (repeats && s.downbeats?.length > 4) { const first = s.downbeats[0]; const last = [...s.downbeats].reverse().find((d) => d <= s.duration - XF); if (last - first > 8) len = Math.min(s.duration, last + XF); }
    // where the next song's first downbeat should meet this song's last downbeat is approximated by a crossfade
    const use = Math.min(len, length - at); parts.push({ song: i % songs.length, at: round(at, 4), from: 0, length: use });
    if (len <= XF * 2) { at += len; } else at += len - XF;
    if (++i > 500) throw new UserError('Müzik bu uzunluk için çok kısa.', 'MUZIK');
  }
  const beats = [], downbeats = [], energy = [];
  parts.forEach((p, k) => { const until = parts[k + 1]?.at ?? length; const s = songs[p.song]; for (const [src, dst] of [[s.beats, beats], [s.downbeats, downbeats]]) for (const b of src ?? []) { const t = p.at + b; if (t < until && t < length && (!dst.length || t - dst.at(-1) > 0.15)) dst.push(round(t, 4)); } });
  for (let t = 0; t < length; t += 2) { const p = [...parts].reverse().find((q) => q.at <= t); energy.push(songs[p.song].energy?.[Math.floor((t - p.at) / 2)] ?? 0.5); }
  return { parts, beats, downbeats, energy, length };
}

/** Gain (linear) at time t: fades and ducking with smooth ramps. */
export function gainAt(t, { length, fadeIn = 0, fadeOut = 0, duck = [], duckDb = -14, attack = 0.4, release = 0.9 }) {
  let g = 1; if (fadeIn > 0 && t < fadeIn) g *= t / fadeIn; if (fadeOut > 0 && t > length - fadeOut) g *= Math.max(0, (length - t) / fadeOut);
  let d = 0; for (const r of duck) { if (t <= r.start - attack || t >= r.end + release) continue; d = Math.max(d, t < r.start ? (t - r.start + attack) / attack : t > r.end ? 1 - (t - r.end) / release : 1); }
  return g * 10 ** ((duckDb * d) / 20);
}
export function mergeRanges(ranges, gap = 1.5) { const out = []; for (const r of [...ranges].filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)) { const l = out.at(-1); if (l && r.start - l.end <= gap) l.end = Math.max(l.end, r.end); else out.push({ start: r.start, end: r.end }); } return out; }

/** Writes a new 48 kHz stereo 16 bit WAV. */
export async function renderMusicMix({ songs, length, fadeIn = 0.5, fadeOut = 3, duck = [], duckDb = -14, targetDb = -17, outPath }, { signal, onProgress } = {}) {
  if (!(length > 0 && length <= 4 * 3600)) throw new UserError('Müzik uzunluğu geçersiz.', 'ARALIK'); if (fs.existsSync(outPath)) throw new UserError(`Dosya zaten var, üzerine yazılmaz: ${outPath}`, 'VAR');
  const rateHz = 48000; const { parts } = layoutSongs(songs, length); const pcm = [];
  for (const [i, s] of songs.entries()) {
    if (!parts.some((p) => p.song === i)) { pcm.push(null); continue; }
    const { stdout } = await ffmpeg(['-t', String(MAX_SONG), '-i', s.path, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', String(rateHz), '-f', 's16le', 'pipe:1'], { signal, timeout: 180000 });
    pcm.push({ data: new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length >> 2) * 4)), gain: 10 ** (clamp(targetDb - s.rmsDb, -20, Math.min(12, Math.max(0, -1 - s.peakDb))) / 20) }); onProgress?.((30 * (i + 1)) / songs.length);
  }
  const total = Math.round(length * rateHz); const head = Buffer.alloc(44); head.write('RIFF', 0); head.writeUInt32LE(36 + total * 4, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(rateHz, 24); head.writeUInt32LE(rateHz * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(total * 4, 40);
  const ranges = mergeRanges(duck); const opt = { length, fadeIn: Math.min(fadeIn, length / 3), fadeOut: Math.min(fadeOut, length / 2), duck: ranges, duckDb };
  const BLOCK = 480; const CHUNK = rateHz * 5; const fd = fs.openSync(outPath, 'wx'); let ok = false;
  const pl = parts.map((p) => ({ s0: Math.round(p.at * rateHz), len: Math.round(p.length * rateHz), src: pcm[p.song] })); pl.forEach((p, i) => { p.fi = i > 0; p.fo = i < pl.length - 1; });
  try {
    fs.writeSync(fd, head); const xf = Math.round(XF * rateHz);
    for (let o = 0; o < total; o += CHUNK) {
      throwIfAborted(signal); const n = Math.min(CHUNK, total - o); const mix = new Float32Array(n * 2);
      for (const p of pl) { const a = Math.max(o, p.s0), b = Math.min(o + n, p.s0 + p.len); for (let i = a; i < b; i++) { const k = i - p.s0; let g = p.src.gain; if (p.fi && k < xf) g *= Math.sin((Math.PI / 2) * (k / xf)); if (p.fo && k > p.len - xf) g *= Math.sin((Math.PI / 2) * ((p.len - k) / xf)); mix[(i - o) * 2] += (p.src.data[k * 2] ?? 0) * g; mix[(i - o) * 2 + 1] += (p.src.data[k * 2 + 1] ?? 0) * g; } }
      const out = Buffer.allocUnsafe(n * 4); let g0 = gainAt(o / rateHz, opt);
      for (let i = 0; i < n; i += BLOCK) { const m = Math.min(BLOCK, n - i); const g1 = gainAt((o + i + m) / rateHz, opt); for (let j = 0; j < m; j++) { const g = g0 + ((g1 - g0) * j) / m; const q = (i + j) * 2; out.writeInt16LE(clamp(Math.round(mix[q] * g), -32768, 32767), q * 2); out.writeInt16LE(clamp(Math.round(mix[q + 1] * g), -32768, 32767), q * 2 + 2); } g0 = g1; }
      fs.writeSync(fd, out); onProgress?.(30 + (70 * (o + n)) / total); await new Promise((r) => setImmediate(r));
    }
    ok = true;
  } finally { fs.closeSync(fd); if (!ok) discard(outPath); }
  return { path: outPath, duration: length, parts, duck: ranges };
}
