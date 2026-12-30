"use strict";
// One-click movements as pure data: motionFrames() returns set_transform keyframes for one clip.
// Nothing here touches Premiere, so the library previews are drawn from the same functions.

const outCubic = (u) => 1 - (1 - u) ** 3;
const inCubic = (u) => u ** 3;
const inOut = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
const outBack = (u) => 1 + 2.4 * (u - 1) ** 3 + 1.4 * (u - 1) ** 2;
const linear = (u) => u;
const round = (n) => Math.round(n * 1e4) / 1e4;

/** Samples fn between two moments; never closer than two frames, so keys cannot fall on each other. */
function ramp(from, to, count, ease, a, b, frame) {
  const steps = Math.max(1, Math.min(count, Math.floor((to - from) / (2 * frame) + 1e-6)));
  const mix = (x, y, k) => (Array.isArray(x) ? x.map((v, i) => round(v + (y[i] - v) * k)) : round(x + (y - x) * k));
  return Array.from({ length: steps + 1 }, (_, i) => [round(from + ((to - from) * i) / steps), i === steps ? mix(b, b, 0) : mix(a, b, ease(i / steps))]);
}

/**
 * build({ d: clip length, s: own scale, p: own position, f: frame length, enter, leave }) -> keyframes
 * enter/leave: length of an entrance or exit, shortened on short clips.
 */
const MOTIONS = [
  { id: "yavas-yakinlas", name: "Yavaş Yakınlaş", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s, c.s * 1.14, c.f) }) },
  { id: "yavas-uzaklas", name: "Yavaş Uzaklaş", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s, c.f) }) },
  { id: "sola-kaydir", name: "Sola Kaydır", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s * 1.14, c.f), position: ramp(0, c.last, 1, linear, [c.p[0] + 0.05, c.p[1]], [c.p[0] - 0.05, c.p[1]], c.f) }) },
  { id: "saga-kaydir", name: "Sağa Kaydır", group: "Kamera", build: (c) => ({ scale: ramp(0, c.last, 1, linear, c.s * 1.14, c.s * 1.14, c.f), position: ramp(0, c.last, 1, linear, [c.p[0] - 0.05, c.p[1]], [c.p[0] + 0.05, c.p[1]], c.f) }) },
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
  { id: "belirerek-gir", name: "Belirerek Gir", group: "Giriş", build: (c) => ({ opacity: ramp(0, c.enter, 1, linear, 0, 100, c.f), scale: ramp(0, c.enter, 6, outCubic, c.s * 1.08, c.s, c.f) }) },
  { id: "kaybolarak-cik", name: "Kaybolarak Çık", group: "Çıkış", build: (c) => ({ opacity: ramp(c.leave, c.last, 1, linear, 100, 0, c.f) }) },
  { id: "yakinlasarak-cik", name: "Yakınlaşarak Çık", group: "Çıkış", build: (c) => ({ scale: ramp(c.leave, c.last, 6, inCubic, c.s, c.s * 1.6, c.f), opacity: ramp(c.leave, c.last, 2, inCubic, 100, 0, c.f) }) },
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
