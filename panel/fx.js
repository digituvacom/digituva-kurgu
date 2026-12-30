"use strict";
// One-click effects made only of Premiere's own video effects: they land in Effect Controls of the clip itself
// and stay editable there. Pure data; commands.js writes it. Match names come from getMatchNames() dumps of 25.6 and 27.0.1.
// Premiere 27 dropped some old effects, so a layer may be a list: the first installed one is used.
const round = (n) => Math.round(n * 1e4) / 1e4;
/** Keys from a to b with an ease; at least two frames apart. */
function ramp(from, to, a, b, frame, ease = (u) => 1 - (1 - u) ** 2, count = 5) {
  const steps = Math.max(1, Math.min(count, Math.floor((to - from) / (2 * frame) + 1e-6)));
  return Array.from({ length: steps + 1 }, (_, i) => [round(from + ((to - from) * i) / steps), round(i === steps ? b : a + (b - a) * ease(i / steps))]);
}
/** p(name, index, value or keyframes). The name is looked up first, the position only when Premiere runs in another language. */
const p = (name, index, value) => (Array.isArray(value) ? { name, index, keys: value } : { name, index, value });
const lumetri = (values) => ({ effect: "AE.ADBE Lumetri", lumetri: values });
const blur = (value) => ({ effect: "AE.ADBE Gaussian Blur 2", params: [p("Blurriness", 0, value), p("Repeat Edge Pixels", 2, true)] });
const part = (keys, k) => keys.map(([t, v]) => [t, round(v * k)]);
const streak = (angle, value) => [
  { effect: "AE.ADBE Motion Blur", params: [p("Direction", 0, angle), p("Blur Length", 1, value)] },
  { effect: "AE.Impact_Directional_Blur_FX", params: [p("Angle", 2, angle), p("Amount", 3, part(value, 0.625))] },
];
/** Film Impact effects ship with Premiere 26 and later. */
const impact = (name, ...params) => ({ effect: `AE.Impact_${name}_FX`, params });
const crop = (a, i, b, j, value) => ({ effect: "AE.ADBE AECrop", params: [p(a, i, value), p(b, j, value)] });
const twirl = (value) => ({ effect: "AE.ADBE Twirl", params: [p("Angle", 0, value), p("Twirl Radius", 1, 60)] });
const wave = (height, width) => ({ effect: "AE.ADBE Wave Warp", params: [p("Wave Height", 1, height), p("Wave Width", 2, width)] });
const blocks = (from, to, frame, opening) => { const n = Math.max(2, Math.min(7, Math.floor((to - from) / (2 * frame)))), keys = Array.from({ length: n + 1 }, (_, i) => [round(from + ((to - from) * i) / n), Math.round(12 * (4000 / 12) ** ((opening ? i : n - i) / n))]); return { effect: "AE.ADBE Mosaic", params: [p("Horizontal Blocks", 0, keys), p("Vertical Blocks", 1, keys)] }; };
const late = (u) => u ** 2;
const tint = (value) => ({ effect: "AE.ADBE Tint", params: [p("Amount to Tint", 2, value)] });
const noise = (value) => ({ effect: "AE.ADBE Noise2", params: [p("Amount of Noise", 0, value)] });
const rate = (value) => ({ effect: "AE.ADBE Posterize Time", params: [p("Frame Rate", 0, value)] });
const pulses = (c, low, high) => { const beat = 1, out = []; for (let i = 0; i < 40 && (i + 1) * beat <= c.last + 1e-6; i++) out.push([round(i * beat), high], [round(i * beat + 0.45), low], [round(i * beat + 0.9), low]); return out.length ? out : [[0, high], [round(c.last), low]]; };

/** build({ last, enter, leave, frame }): last = last frame's time, enter/leave = length and start of the animated part */
const FX = [
  { id: "flas-patlamasi", name: "Flaş Patlaması", group: "Işık", build: (c) => [lumetri({ exposure: ramp(0, Math.min(0.45, c.enter), 4, 0, c.frame) })] },
  { id: "isik-nabzi", name: "Işık Nabzı", group: "Işık", build: (c) => [lumetri({ exposure: pulses(c, 0, 1.1) })] },
  { id: "gunes-parlamasi", name: "Güneş Parlaması", group: "Işık", build: (c) => { const path = [[0, [0.12, 0.12]], [c.last, [0.62, 0.16]]]; return [[{ effect: "AE.ADBE Lens Flare", params: [p("Flare Center", 0, path), p("Flare Brightness", 1, 95)] }, impact("Flare", p("Position", 10, path))]]; } },
  { id: "isik-sizintisi", name: "Işık Sızıntısı", group: "Işık", build: () => [impact("Light_Leaks")] },
  { id: "isik-huzmeleri", name: "Güneş Huzmeleri", group: "Işık", build: () => [impact("Volumetric_Rays", p("Intensity", 2, 25))] },
  { id: "sicak-parilti", name: "Sıcak Parıltı", group: "Işık", build: () => [impact("Wonder_Glow")] },
  { id: "isik-sisi", name: "Işık Sisi", group: "Işık", build: () => [impact("Glint")] },
  { id: "kenar-isigi", name: "Kenar Işığı", group: "Işık", build: () => [impact("Edge_Glow")] },
  { id: "uclu-flas", name: "Üçlü Flaş", group: "Işık", build: (c) => { const n = 2 * c.frame, step = Math.max(2 * n, c.enter / 3), keys = []; for (let i = 0; i < 3 && (i + 1) * step <= c.last + 1e-6; i++) keys.push([round(i * step), 3.5], [round(i * step + step / 2), 0]); keys.push([round(Math.min(c.last, keys.length / 2 * step)), 0]); return [lumetri({ exposure: keys })]; } },
  { id: "siyahtan-acil", name: "Siyahtan Açıl", group: "Işık", build: (c) => [lumetri({ exposure: ramp(0, c.enter, -5, 0, c.frame) })] },
  { id: "siyaha-gomul", name: "Siyaha Gömül", group: "Işık", build: (c) => [lumetri({ exposure: ramp(c.leave, c.last, 0, -5, c.frame, late) })] },
  { id: "beyaza-patla", name: "Beyaza Patla", group: "Işık", build: (c) => [lumetri({ exposure: ramp(c.leave, c.last, 0, 4.5, c.frame, late) })] },
  { id: "ruya", name: "Rüya", group: "Işık", build: () => [lumetri({ exposure: 0.35, highlights: 20, fadedFilm: 22, sharpen: -70, vibrance: 15 })] },
  { id: "netleserek-basla", name: "Netleşerek Başla", group: "Bulanıklık", build: (c) => [blur(ramp(0, c.enter, 90, 0, c.frame))] },
  { id: "bulanarak-bit", name: "Bulanarak Bit", group: "Bulanıklık", build: (c) => [blur(ramp(c.leave, c.last, 0, 90, c.frame, (u) => u ** 2))] },
  { id: "odak-nefesi", name: "Odak Nefesi", group: "Bulanıklık", build: (c) => { const m = c.last / 2, r = Math.min(0.5, m); return [blur([[round(m - r), 0], [round(m), 35], [round(m + r), 0]])]; } },
  { id: "yatay-hiz", name: "Yatay Hız", group: "Bulanıklık", build: (c) => [streak(90, ramp(0, c.enter, 160, 0, c.frame))] },
  { id: "dikey-hiz", name: "Dikey Hız", group: "Bulanıklık", build: (c) => [streak(0, ramp(0, c.enter, 160, 0, c.frame))] },
  { id: "bulanik-nabiz", name: "Bulanık Nabız", group: "Bulanıklık", build: (c) => [blur(pulses(c, 0, 26))] },
  { id: "objektif", name: "Objektif Bulanıklığı", group: "Bulanıklık", build: () => [impact("Bokeh_Blur")] },
  { id: "donen-bulaniklik", name: "Dönen Bulanıklık", group: "Bulanıklık", build: () => [impact("Radial_Blur")] },
  { id: "siyah-beyaz", name: "Siyah Beyaz", group: "Renk oyunu", build: () => [{ effect: "AE.ADBE Black & White" }] },
  { id: "renklenerek-gel", name: "Renklenerek Gel", group: "Renk oyunu", build: (c) => [tint(ramp(0, Math.min(1.5, c.last * 0.7), 100, 0, c.frame, (u) => u, 1))] },
  { id: "rengi-cekil", name: "Rengi Çekilsin", group: "Renk oyunu", build: (c) => [tint(ramp(Math.max(0, c.last - Math.min(1.5, c.last * 0.7)), c.last, 0, 100, c.frame, (u) => u, 1))] },
  { id: "negatif", name: "Negatif", group: "Renk oyunu", build: () => [{ effect: "AE.ADBE Invert" }] },
  { id: "siyah-beyaz-nabiz", name: "Siyah Beyaz Nabız", group: "Renk oyunu", build: (c) => [tint(pulses(c, 0, 100))] },
  { id: "gun-batimi", name: "Gün Batımı Tonu", group: "Renk oyunu", build: () => [impact("Gradient_Tint")] },
  { id: "renk-ayrilmasi", name: "Renk Ayrılması", group: "Renk oyunu", build: () => [impact("RGB_Split")] },
  { id: "yaz-sicagi", name: "Yaz Sıcağı", group: "Renk oyunu", build: () => [wave(3, 110), lumetri({ temperature: 32, vibrance: 18, exposure: 0.2 })] },
  { id: "deniz-alti", name: "Deniz Altı", group: "Renk oyunu", build: () => [wave(7, 320), lumetri({ temperature: -60, tint: -12, exposure: -0.35, contrast: 10 })] },
  { id: "poster", name: "Poster", group: "Renk oyunu", build: () => [{ effect: "AE.ADBE Posterize", params: [p("Level", 0, 5)] }] },
  { id: "eski-kaset", name: "Eski Film", group: "Film", build: () => [rate(14), noise(14), lumetri({ temperature: 28, saturation: 68, fadedFilm: 45, contrast: 12 })] },
  { id: "nostalji", name: "Nostalji", group: "Film", build: () => [tint(45), noise(6), lumetri({ temperature: 24, fadedFilm: 38 })] },
  { id: "kaset-kaydi", name: "Kaset Kaydı", group: "Film", build: () => [impact("RGB_Split"), noise(12), lumetri({ saturation: 125, sharpen: -40, fadedFilm: 18 })] },
  { id: "el-kamerasi", name: "El Kamerası", group: "Film", build: () => [impact("Camera_Shake")] },
  { id: "vinyet", name: "Kenar Karartma", group: "Film", build: () => [impact("Vignette")] },
  { id: "gren", name: "Film Greni", group: "Film", build: () => [noise(9)] },
  { id: "kesik-cekim", name: "Kesik Çekim", group: "Film", build: () => [rate(8)] },
  { id: "sinema-bandi", name: "Sinema Bandı", group: "Film", build: (c) => [crop("Top", 1, "Bottom", 3, ramp(0, c.enter, 0, 12, c.frame))] },
  { id: "perde-acilis", name: "Perde Açılış", group: "Film", build: (c) => [crop("Top", 1, "Bottom", 3, ramp(0, c.enter, 50, 0, c.frame))] },
  { id: "perde-kapanis", name: "Perde Kapanış", group: "Film", build: (c) => [crop("Top", 1, "Bottom", 3, ramp(c.leave, c.last, 0, 50, c.frame, late))] },
  { id: "yandan-perde", name: "Yandan Perde", group: "Film", build: (c) => [crop("Left", 0, "Right", 2, ramp(0, c.enter, 50, 0, c.frame))] },
  { id: "netlik", name: "Ekstra Netlik", group: "Film", build: () => [lumetri({ sharpen: 60, contrast: 6 })] },
  { id: "piksel-acilis", name: "Piksel Açılış", group: "Bozulma", build: (c) => [blocks(0, c.enter, c.frame, true)] },
  { id: "piksel-kapanis", name: "Piksel Kapanış", group: "Bozulma", build: (c) => [blocks(c.leave, c.last, c.frame, false)] },
  { id: "yanki-izi", name: "Yankı İzi", group: "Bozulma", build: () => [impact("Echo_Glow")] },
  { id: "titresim", name: "Titreşim", group: "Bozulma", build: (c) => { const n = Math.max(2, Math.min(8, Math.floor(c.enter / (2 * c.frame)))); return [{ effect: "AE.ADBE Wave Warp", params: [p("Wave Height", 1, Array.from({ length: n + 1 }, (_, i) => [round((c.enter * i) / n), i === n ? 0 : round((i % 2 ? 6 : 38) * (1 - i / n))])), p("Wave Width", 2, 30)] }]; } },
  { id: "su-dalgasi", name: "Su Dalgası", group: "Bozulma", build: () => [{ effect: "AE.ADBE Wave Warp", params: [p("Wave Height", 1, 9), p("Wave Width", 2, 220)] }] },
  { id: "girdap-acilis", name: "Girdap Açılış", group: "Bozulma", build: (c) => [twirl(ramp(0, c.enter, 220, 0, c.frame))] },
  { id: "girdap-kapanis", name: "Girdap Kapanış", group: "Bozulma", build: (c) => [twirl(ramp(c.leave, c.last, 0, 220, c.frame, late))] },
  { id: "sinyal-kaybi", name: "Sinyal Kaybı", group: "Bozulma", build: (c) => [wave(pulses(c, 0, 26), 8), noise(16)] },
  { id: "dortlu-ekran", name: "Dörtlü Ekran", group: "Bozulma", build: () => [{ effect: "AE.ADBE Replicate", params: [p("Count", 0, 2)] }] },
  { id: "dokuzlu-ekran", name: "Dokuzlu Ekran", group: "Bozulma", build: () => [{ effect: "AE.ADBE Replicate", params: [p("Count", 0, 3)] }] },
  { id: "karakalem", name: "Karakalem", group: "Bozulma", build: () => [{ effect: "AE.ADBE Find Edges" }, { effect: "AE.ADBE Black & White" }] },
  { id: "ters-cevir", name: "Yatay Çevir", group: "Bozulma", build: () => [{ effect: "AE.ADBE Horizontal Flip" }] },
  { id: "bas-asagi", name: "Baş Aşağı", group: "Bozulma", build: () => [{ effect: "AE.ADBE Vertical Flip" }] },
];

/** @param {{duration:number, frame:number}} clip @param {(effect:string)=>boolean} [has] is it installed @returns {any[]|null} */
function fxLayers(id, clip, has = () => true) {
  const fx = FX.find((f) => f.id === id);
  if (!fx) return null;
  const last = Math.max(2 * clip.frame, clip.duration - clip.frame), enter = Math.max(2 * clip.frame, Math.min(0.8, last / 2));
  return fx.build({ last, enter, leave: Math.max(0, last - enter), frame: clip.frame })
    .map((layer) => (Array.isArray(layer) ? layer.find((l) => has(l.effect)) || layer[0] : layer));
}
/** Can this Premiere draw it? */
const fxFits = (id, has) => (fxLayers(id, { duration: 4, frame: 0.04 }, has) || []).every((l) => has(l.effect));
module.exports = { FX: FX.map(({ id, name, group }) => ({ id, name, group })), fxLayers, fxFits };
