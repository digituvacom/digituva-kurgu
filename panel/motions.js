"use strict";
// One-click movements as pure data: motionFrames() returns set_transform keyframes for one clip.
// Nothing here touches Premiere, so the library previews are drawn from the same functions.

const outCubic = (u) => 1 - (1 - u) ** 3;
const inCubic = (u) => u ** 3;
const inOut = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const outBack = (u) => 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2;
const linear = (u) => u;
const smooth = (u) => u * u * (3 - 2 * u);
const outBounce = (u) => (u < 0.55 ? (u / 0.55) ** 2 : u < 0.83 ? 1 - 0.12 * (1 - ((u - 0.69) / 0.14) ** 2) : 1 - 0.03 * (1 - ((u - 0.915) / 0.085) ** 2));
const round = (n) => Math.round(n * 1e4) / 1e4;

/** Samples fn between two moments; never closer than two frames, so keys cannot fall on each other. */
function ramp(from, to, count, ease, a, b, frame) {
  const steps = Math.max(1, Math.min(count, Math.floor((to - from) / (2 * frame) + 1e-6)));
  const mix = (x, y, k) => (Array.isArray(x) ? x.map((v, i) => round(v + (y[i] - v) * k)) : round(x + (y - x) * k));
  return Array.from({ length: steps + 1 }, (_, i) => [round(from + ((to - from) * i) / steps), i === steps ? mix(b, b, 0) : mix(a, b, ease(i / steps))]);
}

/** Slightly enlarged clip that drifts between two offsets without showing its edge. */
const glide = (c, a, b) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s * 1.14, c.f), position: ramp(0, c.last, 1, linear, [c.p[0] + a[0], c.p[1] + a[1]], [c.p[0] + b[0], c.p[1] + b[1]], c.f) });

/**
 * build({ d: clip length, s: own scale, p: own position, f: frame length, enter, leave }) -> keyframes
 * enter/leave: length of an entrance or exit, shortened on short clips.
 */
const MOTIONS = [
  { id: "yavas-yakinlas", name: "Yavaş Yakınlaş", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s, c.s * 1.14, c.f) }) },
  { id: "yavas-uzaklas", name: "Yavaş Uzaklaş", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s, c.f) }) },
  { id: "sola-kaydir", name: "Sola Kaydır", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s * 1.14, c.f), position: ramp(0, c.last, 1, linear, [c.p[0] + 0.05, c.p[1]], [c.p[0] - 0.05, c.p[1]], c.f) }) },
  { id: "saga-kaydir", name: "Sağa Kaydır", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s * 1.14, c.f), position: ramp(0, c.last, 1, linear, [c.p[0] - 0.05, c.p[1]], [c.p[0] + 0.05, c.p[1]], c.f) }) },
  { id: "yukari-kaydir", name: "Yukarı Kaydır", group: "Kamera", build: (c) => glide(c, [0, 0.05], [0, -0.05]) },
  { id: "asagi-kaydir", name: "Aşağı Kaydır", group: "Kamera", build: (c) => glide(c, [0, -0.05], [0, 0.05]) },
  { id: "capraz-kaydir", name: "Çapraz Kaydır", group: "Kamera", build: (c) => glide(c, [0.045, 0.045], [-0.045, -0.045]) },
  { id: "nefes", name: "Nefes", group: "Kamera", build: (c) => ({ scale: [...ramp(0, c.last / 2, 4, smooth, c.s, c.s * 1.09, c.f), ...ramp(c.last / 2, c.last, 4, smooth, c.s * 1.09, c.s, c.f).slice(1)] }) },
  { id: "yakinlas-ve-dur", name: "Yakınlaş ve Dur", group: "Kamera", build: (c) => ({ scale: ramp(0, c.enter, 8, inOut, c.s, c.s * 1.25, c.f) }) },
  { id: "uzaklas-ve-dur", name: "Uzaklaş ve Dur", group: "Kamera", build: (c) => ({ scale: ramp(0, c.enter, 8, inOut, c.s * 1.35, c.s, c.f) }) },
  { id: "basamakli", name: "Basamaklı Yakınlaş", group: "Vurgu", build: (c) => { const n = Math.max(1, Math.min(4, Math.floor(c.last / (6 * c.f)))), keys = [[0, c.s]]; for (let i = 1; i < n; i++) { const t = (c.last * i) / n; keys.push([round(t - 2 * c.f), round(c.s * (1 + 0.1 * (i - 1)))], [round(t), round(c.s * (1 + 0.1 * i))]); } keys.push([round(c.last), round(c.s * (1 + 0.1 * (n - 1)))]); return { scale: keys }; } },
  { id: "cift-darbe", name: "Çift Darbe", group: "Vurgu", build: (c) => { const half = c.enter / 2; return { scale: [...ramp(0, half, 4, outCubic, c.s * 1.22, c.s, c.f), ...ramp(half + 2 * c.f, 2 * half + 2 * c.f, 4, outCubic, c.s * 1.3, c.s, c.f)].filter(([t]) => t <= c.last + 1e-6) }; } },
  { id: "sallan", name: "Sallan", group: "Vurgu", build: (c) => { const n = Math.max(2, Math.min(16, Math.floor(c.last / Math.max(0.35, 2 * c.f)))); return { scale: ramp(0, c.last, 1, linear, c.s * 1.08, c.s * 1.08, c.f), position: Array.from({ length: n + 1 }, (_, i) => [round((c.last * i) / n), [round(c.p[0] + (i === 0 || i === n ? 0 : i % 2 ? 0.018 : -0.018)), c.p[1]]]) }; } },
  { id: "darbe", name: "Darbe", group: "Vurgu", build: (c) => ({ scale: ramp(0, c.enter, 6, outCubic, c.s * 1.32, c.s, c.f) }) },
  { id: "sarsinti", name: "Sarsıntı", group: "Vurgu", build: (c) => {
    const n = Math.max(2, Math.min(9, Math.floor(c.enter / (2 * c.f)))), wave = [[1, 0.6], [-0.9, -0.8], [0.75, -0.6], [-0.65, 0.7], [0.5, 0.4], [-0.35, -0.4], [0.25, -0.2], [-0.15, 0.15]];
    const position = Array.from({ length: n + 1 }, (_, i) => { const k = i === n ? 0 : 0.022 * (1 - i / n), [x, y] = wave[i % wave.length]; return [round((c.enter * i) / n), [round(c.p[0] + x * k), round(c.p[1] + y * k)]]; });
    return { position, scale: ramp(0, c.enter, 4, inCubic, c.s * 1.07, c.s, c.f) };
  } },
  { id: "kalp-atisi", name: "Kalp Atışı", group: "Vurgu", build: (c) => {
    const beat = Math.min(1.1, c.last), keys = [];
    for (let i = 0, t = 0; i < 40 && t + beat <= c.last + 1e-6; i++, t += beat) for (const [u, k] of [[0, 1], [0.14, 1.08], [0.3, 1.01], [0.44, 1.05], [0.7, 1]]) keys.push([round(t + u * beat), round(c.s * k)]);
    return { scale: keys };
  } },
  { id: "yanip-son", name: "Yanıp Sön", group: "Vurgu", build: (c) => { const step = Math.max(2 * c.f, Math.min(0.1, c.enter / 4)); return { opacity: [15, 100, 15, 100].map((v, i) => [round(i * step), v]) }; } },
  { id: "ziplayarak-gir", name: "Zıplayarak Gir", group: "Giriş", build: (c) => ({ scale: ramp(0, c.enter, 9, outBack, c.s * 0.35, c.s, c.f), opacity: ramp(0, c.enter * 0.4, 2, linear, 0, 100, c.f) }) },
  { id: "soldan-gir", name: "Soldan Gir", group: "Giriş", build: (c) => ({ position: ramp(0, c.enter, 9, outCubic, [c.p[0] - 1.05, c.p[1]], c.p, c.f) }) },
  { id: "sagdan-gir", name: "Sağdan Gir", group: "Giriş", build: (c) => ({ position: ramp(0, c.enter, 9, outCubic, [c.p[0] + 1.05, c.p[1]], c.p, c.f) }) },
  { id: "alttan-gir", name: "Alttan Gir", group: "Giriş", build: (c) => ({ position: ramp(0, c.enter, 9, outCubic, [c.p[0], c.p[1] + 1.05], c.p, c.f) }) },
  { id: "ustten-gir", name: "Üstten Gir", group: "Giriş", build: (c) => ({ position: ramp(0, c.enter, 9, outCubic, [c.p[0], c.p[1] - 1.05], c.p, c.f) }) },
  { id: "sekerek-dus", name: "Sekerek Düş", group: "Giriş", build: (c) => ({ position: ramp(0, Math.min(c.last, c.enter * 1.6), 12, outBounce, [c.p[0], c.p[1] - 1.05], c.p, c.f) }) },
  { id: "kuculerek-gir", name: "Küçülerek Gir", group: "Giriş", build: (c) => ({ scale: ramp(0, c.enter, 8, outCubic, c.s * 2.2, c.s, c.f), opacity: ramp(0, c.enter * 0.6, 2, linear, 0, 100, c.f) }) },
  { id: "noktadan-gir", name: "Noktadan Büyü", group: "Giriş", build: (c) => ({ scale: ramp(0, c.enter, 9, outCubic, 0, c.s, c.f) }) },
  { id: "belirerek-gir", name: "Belirerek Gir", group: "Giriş", build: (c) => ({ opacity: ramp(0, c.enter, 1, linear, 0, 100, c.f), scale: ramp(0, c.enter, 6, outCubic, c.s * 1.08, c.s, c.f) }) },
  { id: "kaybolarak-cik", name: "Kaybolarak Çık", group: "Çıkış", build: (c) => ({ opacity: ramp(c.leave, c.last, 1, linear, 100, 0, c.f) }) },
  { id: "yakinlasarak-cik", name: "Yakınlaşarak Çık", group: "Çıkış", build: (c) => ({ scale: ramp(c.leave, c.last, 6, inCubic, c.s, c.s * 1.6, c.f), opacity: ramp(c.leave, c.last, 2, inCubic, 100, 0, c.f) }) },
  { id: "kuculerek-cik", name: "Küçülerek Çık", group: "Çıkış", build: (c) => ({ scale: ramp(c.leave, c.last, 8, inCubic, c.s, 0, c.f) }) },
  { id: "sola-cik", name: "Sola Çık", group: "Çıkış", build: (c) => ({ position: ramp(c.leave, c.last, 8, inCubic, c.p, [c.p[0] - 1.05, c.p[1]], c.f) }) },
  { id: "saga-cik", name: "Sağa Çık", group: "Çıkış", build: (c) => ({ position: ramp(c.leave, c.last, 8, inCubic, c.p, [c.p[0] + 1.05, c.p[1]], c.f) }) },
  { id: "asagi-cik", name: "Aşağı Çık", group: "Çıkış", build: (c) => ({ position: ramp(c.leave, c.last, 8, inCubic, c.p, [c.p[0], c.p[1] + 1.05], c.f) }) },
  { id: "yukari-cik", name: "Yukarı Çık", group: "Çıkış", build: (c) => ({ position: ramp(c.leave, c.last, 8, inOut, c.p, [c.p[0], c.p[1] - 1.05], c.f) }) },
];

/** @param {{duration:number, frame:number, scale:number, position:number[]}} clip @returns {any} null for an unknown id */
function motionFrames(id, clip) {
  const motion = MOTIONS.find((m) => m.id === id);
  if (!motion) return null;
  const f = clip.frame, last = Math.max(2 * f, clip.duration - f), part = Math.max(2 * f, Math.min(0.6, last / 2));
  return motion.build({ d: clip.duration, last, s: clip.scale, p: clip.position, f, enter: part, leave: Math.max(0, last - part) });
}

module.exports = { MOTIONS: MOTIONS.map(({ id, name, group }) => ({ id, name, group })), motionFrames };
