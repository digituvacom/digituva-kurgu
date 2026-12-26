// Display-referred Rec.709 approximation of Lumetri Basic/Creative + 33-point .cube IO.
import { readFileSync } from 'node:fs';
import { clamp, lerp } from './util.mjs';
const G = 2.4, lin = v => Math.max(0, v) ** G, enc = v => Math.max(0, v) ** (1 / G);
const sm = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const Y = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;

/** params: contract keys; extra: {shadow:[r,g,b], highlight:[r,g,b], bw:[wr,wg,wb], tint:[r,g,b]} (small additive split tone). */
export function grade([r, g, b], p, x = {}) {
  let c = [lin(r), lin(g), lin(b)];
  const t = (p.temperature || 0) / 100, ti = (p.tint || 0) / 100, ex = 2 ** (p.exposure || 0);
  let gain = [1 + .34 * t + .1 * ti, 1 - .16 * ti, 1 - .42 * t + .1 * ti]; const gy = Y(...gain); gain = gain.map(v => v / gy);
  c = c.map((v, i) => v * gain[i] * ex);
  // roll off only what a gain pushes above 1, so neutral settings stay an exact identity
  const M = enc(ex * Math.max(...gain)), k0 = .7, pw = (M - k0) / (1 - k0);
  c = c.map(enc).map(v => M <= 1 || v <= k0 ? v : k0 + (1 - k0) * (1 - (1 - clamp((v - k0) / (M - k0))) ** pw));
  const curve = v => {
    const k = (p.contrast || 0) / 100, piv = .44;
    if (k) { const s = v < piv ? piv * (v / piv) ** (1 + .9 * k) : 1 - (1 - piv) * ((1 - v) / (1 - piv)) ** (1 + .9 * k); v = lerp(v, s, 1); }
    v += (p.shadows || 0) / 100 * .2 * sm(0, .16, v) * (1 - sm(.2, .62, v));
    v += (p.highlights || 0) / 100 * .2 * sm(.42, .8, v) * (1 - sm(.88, 1, v) * .75);
    v += (p.blacks || 0) / 100 * .11 * (1 - sm(0, .34, v)) * (p.blacks < 0 ? sm(-.02, .12, v) * 1 : 1);
    v += (p.whites || 0) / 100 * .13 * sm(.6, 1, v);
    return v;
  };
  c = c.map(v => curve(clamp(v)));
  let y = Y(...c); const mx = Math.max(...c), mn = Math.min(...c), sat = mx > 0 ? (mx - mn) / mx : 0;
  if (x.bw) { const [a, d, e] = x.bw; const m = a * c[0] + d * c[1] + e * c[2]; c = [m, m, m]; }
  else {
    // vibrance favours weak colours and spares skin (orange hues: r > g > b)
    const skin = c[0] > c[1] && c[1] > c[2] ? clamp(1 - Math.abs((c[1] - c[2]) / (c[0] - c[2] + 1e-6) - .45) * 2.2) : 0;
    const v = (p.vibrance || 0) / 100 * .7 * (1 - sat) * (1 - .6 * skin), s = (p.saturation ?? 100) / 100 * (1 + v);
    c = c.map(q => y + (q - y) * s);
  }
  y = clamp(Y(...c.map(q => clamp(q))));
  if (x.shadow || x.highlight) { const ws = (1 - sm(.05, .6, y)) * sm(-.05, .12, y), wh = sm(.4, .92, y) * (1 - .6 * sm(.93, 1, y)); c = c.map((q, i) => q + (x.shadow?.[i] || 0) * ws + (x.highlight?.[i] || 0) * wh); }
  if (x.tint) c = c.map((q, i) => q * lerp(1, x.tint[i], 4 * y * (1 - y)));
  const f = (p.fadedFilm || 0) / 100; if (f) c = c.map(q => lerp(q, .095 + q * .86, f));
  return c.map(q => clamp(q));
}
export function buildCube(name, p, x, n = 33) {
  const f = v => { const s = clamp(v).toFixed(4); return s === '0.0000' ? '0' : s === '1.0000' ? '1' : s.replace(/0+$/, ''); };
  const out = [`TITLE "${name}"`, '# Digituva Kurgu - Rec.709 giris / Rec.709 cikis', `LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0'];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) out.push(grade([r / (n - 1), g / (n - 1), b / (n - 1)], p, x).map(f).join(' '));
  return out.join('\n') + '\n';
}
export function readCube(file) {
  let size = 0; const v = [];
  for (const l of readFileSync(file, 'utf8').split('\n')) { const s = l.trim(); if (!s || s[0] === '#') continue; if (s.startsWith('LUT_3D_SIZE')) size = +s.split(/\s+/)[1]; else if (/^[-\d.]/.test(s)) { const a = s.split(/\s+/).map(Number); v.push(a[0], a[1], a[2]); } }
  return { size, data: Float32Array.from(v) };
}
/** Trilinear lookup on RGBA bytes, in place. */
export function applyCube({ size: n, data }, px) {
  for (let i = 0; i < px.length; i += 4) {
    const f = [px[i], px[i + 1], px[i + 2]].map(v => v / 255 * (n - 1)), o = f.map(v => Math.min(n - 2, Math.floor(v))), d = f.map((v, k) => v - o[k]);
    for (let c = 0; c < 3; c++) { let s = 0; for (let k = 0; k < 8; k++) { const a = k & 1, b = k >> 1 & 1, e = k >> 2; s += data[((o[0] + a) + (o[1] + b) * n + (o[2] + e) * n * n) * 3 + c] * (a ? d[0] : 1 - d[0]) * (b ? d[1] : 1 - d[1]) * (e ? d[2] : 1 - d[2]); } px[i + c] = Math.round(s * 255); }
  }
  return px;
}
