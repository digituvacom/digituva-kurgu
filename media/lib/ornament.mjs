// Procedural line ornaments: partial strokes, botanical branches, wreath, flourish, heart, foil and glints.
import { clamp, css, mix, rng, seg, ease, rgb } from './util.mjs';

export const bez = (p0, p1, p2, p3, n = 40) => Array.from({ length: n + 1 }, (_, i) => {
  const t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
});
export function polyLen(p) { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; }
/** Point and heading at fraction u (0..1) of a polyline. */
export function along(p, u) {
  let want = polyLen(p) * clamp(u);
  for (let i = 1; i < p.length; i++) {
    const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], l = Math.hypot(dx, dy);
    if (want <= l || i === p.length - 1) { const k = l ? want / l : 0; return { x: p[i - 1][0] + dx * k, y: p[i - 1][1] + dy * k, a: Math.atan2(dy, dx) }; }
    want -= l;
  }
  return { x: p[0][0], y: p[0][1], a: 0 };
}
/** Strokes the [from,to] fraction of a polyline. */
export function strokePart(ctx, p, to, style, width, from = 0) {
  if (to - from <= 0.0005) return;
  const L = polyLen(p), a = L * clamp(from), b = L * clamp(to);
  ctx.beginPath(); ctx.strokeStyle = style; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  let acc = 0, on = false;
  for (let i = 1; i < p.length; i++) {
    const [x0, y0] = p[i - 1], [x1, y1] = p[i], l = Math.hypot(x1 - x0, y1 - y0), s = acc, e = acc + l; acc = e;
    if (e < a || !l) continue; if (s > b) break;
    const k0 = clamp((a - s) / l), k1 = clamp((b - s) / l);
    if (!on) { ctx.moveTo(x0 + (x1 - x0) * k0, y0 + (y1 - y0) * k0); on = true; }
    ctx.lineTo(x0 + (x1 - x0) * k1, y0 + (y1 - y0) * k1);
  }
  ctx.stroke();
}
export const lineH = (ctx, x0, x1, y, style, w) => { if (Math.abs(x1 - x0) < .3) return; ctx.fillStyle = style; ctx.fillRect(Math.min(x0, x1), y - w / 2, Math.abs(x1 - x0), w); };
export const lineV = (ctx, x, y0, y1, style, w) => { if (Math.abs(y1 - y0) < .3) return; ctx.fillStyle = style; ctx.fillRect(x - w / 2, Math.min(y0, y1), w, Math.abs(y1 - y0)); };

function leaf(ctx, len, wide, s, col, lw) {
  if (s <= .01) return;
  ctx.save(); ctx.scale(s, s);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(len * .25, -wide, len * .75, -wide * .8, len, 0); ctx.bezierCurveTo(len * .7, wide * .55, len * .25, wide * .7, 0, 0); ctx.closePath();
  ctx.fillStyle = css(col, .55); ctx.fill(); ctx.strokeStyle = css(col, .95); ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(len * .5, -wide * .12, len * .82, 0); ctx.lineWidth = lw * .7; ctx.stroke();
  ctx.restore();
}
/** Five-petal blossom, s 0..1 opens it. */
export function blossom(ctx, x, y, r, s, col, heart, lw, rot = 0) {
  if (s <= .01) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot + (1 - s) * -.9); ctx.scale(s, s);
  for (let i = 0; i < 5; i++) {
    ctx.save(); ctx.rotate(i * Math.PI * .4);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(r * .62, -r * .35, r * .62, -r * 1.05, r * .08, -r * .96); ctx.bezierCurveTo(-r * .06, -r * 1.12, -r * .62, -r * .95, 0, 0); ctx.closePath();
    ctx.fillStyle = css(col, .5); ctx.fill(); ctx.strokeStyle = css(col, 1); ctx.lineWidth = lw; ctx.stroke(); ctx.restore();
  }
  ctx.fillStyle = css(heart); for (let i = 0; i < 6; i++) { const a = i * 1.047; ctx.beginPath(); ctx.arc(Math.cos(a) * r * .2, Math.sin(a) * r * .2, r * .07, 0, 7); ctx.fill(); }
  ctx.beginPath(); ctx.arc(0, 0, r * .08, 0, 7); ctx.fill();
  ctx.restore();
}
/** Leafy branch growing along a polyline. o: col, accent, leaf length, lw, seed, density, buds. Returns draw(ctx,p). */
export function branch(pts, { col, accent, len, lw, seed = 1, n, buds = true, taper = true }) {
  const r = rng(seed), L = polyLen(pts); n ||= Math.max(4, Math.round(L / (len * .52)));
  const items = Array.from({ length: n }, (_, i) => {
    const u = .07 + .9 * (i + .5) / n, side = i % 2 ? 1 : -1, k = taper ? 1 - .5 * u : 1;
    return { u, side, a: side * (.62 + r() * .35), len: len * k * (.8 + r() * .35), bud: buds && i % 4 === 2 };
  });
  return (ctx, p) => {
    if (p <= 0) return;
    strokePart(ctx, pts, p, css(col, .95), lw);
    for (const it of items) {
      const s = ease.outBack(clamp((p - it.u) / .16 + .0)); if (p <= it.u) continue;
      const q = along(pts, it.u); ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a + it.a);
      if (it.bud) {
        ctx.strokeStyle = css(col, .95); ctx.lineWidth = lw * .8; ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(it.len * .3, it.side * it.len * -.08, it.len * .62 * s, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(it.len * .68 * s, 0, Math.max(0, it.len * .11 * s), 0, 7); ctx.fillStyle = css(accent); ctx.fill();
      } else leaf(ctx, it.len, it.len * .24, Math.max(0, s), col, lw * .8);
      ctx.restore();
    }
    const tip = clamp((p - .92) / .08); if (tip > 0) { const q = along(pts, 1); ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.a); leaf(ctx, len * .55, len * .13, tip, col, lw * .8); ctx.restore(); }
  };
}
/** Symmetric calligraphic flourish of half-width L around 0,0. */
export function flourish(L) {
  const side = k => [...bez([k * L * .05, 0], [k * L * .3, -L * .1], [k * L * .55, L * .11], [k * L * .82, 0]), ...bez([k * L * .82, 0], [k * L * .98, -L * .07], [k * L * 1.0, -L * .13], [k * L * .92, -L * .125], 20), ...bez([k * L * .92, -L * .125], [k * L * .86, -L * .12], [k * L * .86, -L * .055], [k * L * .92, -L * .06], 14)];
  const a = side(-1), b = side(1);
  return (ctx, x, y, p, style, w) => {
    ctx.save(); ctx.translate(x, y);
    strokePart(ctx, a, p, style, w); strokePart(ctx, b, p, style, w);
    const s = ease.outBack(clamp(p * 3)); if (s > 0.01) { ctx.rotate(Math.PI / 4); const d = L * .026 * s; ctx.fillStyle = style; ctx.fillRect(-d, -d, 2 * d, 2 * d); }
    ctx.restore();
  };
}
/** One continuous thread: straight, loops into a heart, straight again. Half width L, heart height r. */
export function heartThread(L, r) {
  return [...bez([-L, r * .12], [-L * .6, r * .02], [-L * .3, r * .5], [0, r * .62], 30),
    ...bez([0, r * .62], [r * .55, r * .3], [r * .95, -r * .05], [r * .62, -r * .42], 30), ...bez([r * .62, -r * .42], [r * .38, -r * .66], [r * .06, -r * .5], [0, -r * .14], 24),
    ...bez([0, -r * .14], [-r * .06, -r * .5], [-r * .38, -r * .66], [-r * .62, -r * .42], 24), ...bez([-r * .62, -r * .42], [-r * .95, -r * .05], [-r * .55, r * .3], [0, r * .62], 30),
    ...bez([0, r * .62], [L * .3, r * .5], [L * .6, r * .02], [L, r * .12], 30)];
}
export function heartPath(ctx, r) { ctx.beginPath(); ctx.moveTo(0, r * .9); ctx.bezierCurveTo(-r * 1.5, -r * .1, -r * .8, -r * 1.1, 0, -r * .35); ctx.bezierCurveTo(r * .8, -r * 1.1, r * 1.5, -r * .1, 0, r * .9); ctx.closePath(); }

/** Multi-stop metallic foil derived from an accent colour. */
export function foil(accent) {
  const c = rgb(accent), dark = mix(c, '#7a5218', .34), deep = mix(c, '#8a6226', .16), light = mix(c, '#fff8e2', .82);
  const f = (ctx, x, y, w, h) => {
    const n = Math.max(1, Math.round(w / (h * 5.5))), g = ctx.createLinearGradient(x, y, x + w, y + h * 1.1);
    for (let i = 0; i < n; i++) [[0, deep], [.18, c], [.34, light], [.46, c], [.62, dark], [.8, c], [.92, light], [1, deep]].forEach(([p, k]) => g.addColorStop(clamp((i + p * .999) / n), css(k)));
    return g;
  };
  f.key = 'foil' + c; return f;
}
/** Four-point lens glint. */
export function glint(ctx, x, y, r, a, col) {
  if (a <= .003 || r <= .5) return;
  const g0 = ctx.globalAlpha; ctx.globalAlpha = g0 * clamp(a);
  const rg = ctx.createRadialGradient(x, y, 0, x, y, r * .5); rg.addColorStop(0, css('#fff', .95)); rg.addColorStop(.25, css(col, .5)); rg.addColorStop(1, css(col, 0));
  ctx.fillStyle = rg; ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  ctx.fillStyle = css('#fff', .95);
  for (const [lx, ly] of [[r, r * .035], [r * .035, r * .7]]) { ctx.beginPath(); ctx.moveTo(x - lx, y); ctx.quadraticCurveTo(x, y, x, y - ly); ctx.quadraticCurveTo(x, y, x + lx, y); ctx.quadraticCurveTo(x, y, x, y + ly); ctx.quadraticCurveTo(x, y, x - lx, y); ctx.fill(); }
  ctx.globalAlpha = g0;
}
export { seg };
