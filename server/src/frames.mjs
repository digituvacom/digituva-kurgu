// Per-frame measurements on small raw RGB buffers. Pure functions, no I/O.
import { clamp } from './util.mjs';

/** Measures one rgb24 frame. All tone values are 0..1 encoded (gamma) values. */
export function frameStats(buf, w, h) {
  const n = w * h; const hist = new Uint32Array(256); const grey = new Uint8Array(n);
  let sr = 0, sg = 0, sb = 0, mr = 0, mg = 0, mb = 0, mn = 0, chroma = 0, hi = 0, lo = 0, skin = 0, skinY = 0, skinX = 0, skinYpos = 0;
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const r = buf[p], g = buf[p + 1], b = buf[p + 2];
    const y = (54 * r + 183 * g + 19 * b) >> 8; // Rec.709
    grey[i] = y; hist[y]++; sr += r; sg += g; sb += b;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b); const mi = r < g ? (r < b ? r : b) : (g < b ? g : b);
    chroma += mx - mi;
    if (y >= 248) hi++; if (y <= 6) lo++;
    // grey-world cast from mid tones that are not strongly coloured
    if (y > 40 && y < 225 && mx - mi < 90) { mr += r; mg += g; mb += b; mn++; }
    // classic YCbCr skin box plus ordering; an estimate, wood and sand also pass
    const cb = 128 - 0.1146 * r - 0.3854 * g + 0.5 * b; const cr = 128 + 0.5 * r - 0.4542 * g - 0.0458 * b;
    if (y > 35 && r > g && g > b * 0.85 && cb > 88 && cb < 124 && cr > 135 && cr < 172) { skin++; skinY += y; skinX += i % w; skinYpos += (i / w) | 0; }
  }
  const pct = (q) => { let c = 0; const t = q * n; for (let i = 0; i < 256; i++) { c += hist[i]; if (c >= t) return i / 255; } return 1; };
  const luma = (54 * sr + 183 * sg + 19 * sb) / 256 / n / 255;
  let varY = 0; for (let i = 0; i < 256; i++) varY += hist[i] * (i / 255 - luma) ** 2;
  // Laplacian variance (blurdetect does not exist in ffmpeg 4.1)
  let ls = 0, l2 = 0, c = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
    const l = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w]; ls += l; l2 += l * l; c++;
  }
  const useMid = mn > n * 0.05;
  const [R, G, B] = useMid ? [mr / mn, mg / mn, mb / mn] : [sr / n, sg / n, sb / n];
  const lr = Math.log2((R + 1) / (B + 1)); const lg = Math.log2((G + 1) / (Math.sqrt((R + 1) * (B + 1))));
  return {
    grey, hist,
    stats: {
      luma, p5: pct(0.05), p50: pct(0.5), p95: pct(0.95), contrast: Math.sqrt(varY / n), clipHi: hi / n, clipLo: lo / n,
      warm: lr, green: lg, sat: chroma / n / 255, skin: skin / n, skinLuma: skin ? skinY / skin / 255 : 0,
      skinX: skin ? skinX / skin / w : 0.5, skinPosY: skin ? skinYpos / skin / h : 0.5, sharp: Math.max(0, l2 / c - (ls / c) ** 2),
    },
  };
}

export function averageStats(list) {
  if (!list.length) return null;
  const out = {}; for (const k of Object.keys(list[0])) if (typeof list[0][k] === 'number') out[k] = list.reduce((s, v) => s + v[k], 0) / list.length;
  const sk = list.reduce((s, v) => s + v.skin, 0);
  if (sk > 0) for (const k of ['skinLuma', 'skinX', 'skinPosY']) out[k] = list.reduce((s, v) => s + v[k] * v.skin, 0) / sk;
  return out;
}

export function histDistance(a, b) {
  // coarse 32 bin histogram distance 0..1
  let d = 0, n = 0; for (let i = 0; i < 256; i += 8) { let x = 0, y = 0; for (let j = 0; j < 8; j++) { x += a[i + j]; y += b[i + j]; } d += Math.abs(x - y); n += x; }
  return n ? d / (2 * n) : 0;
}
export function meanAbsDiff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length / 255; }

/** Global shift between two grey frames from row/column projections, as a fraction of the frame size. */
export function globalShift(a, b, w, h, maxFrac = 0.12) {
  const proj = (g, axis) => {
    const L = axis ? h : w; const out = new Float32Array(L);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) out[axis ? y : x] += g[i];
    const k = axis ? w : h; let m = 0; for (let i = 0; i < L; i++) { out[i] /= k; m += out[i]; } m /= L; for (let i = 0; i < L; i++) out[i] -= m;
    return out;
  };
  const best = (p, q) => {
    const L = p.length; const R = Math.floor(L * maxFrac); const cost = [];
    for (let s = -R; s <= R; s++) { let c = 0; const from = Math.max(0, s), to = Math.min(L, L + s); for (let i = from; i < to; i++) c += Math.abs(p[i] - q[i - s]); cost.push(c / (to - from)); }
    let k = 0; for (let i = 1; i < cost.length; i++) if (cost[i] < cost[k] - 1e-6 || (cost[i] <= cost[k] && Math.abs(i - R) < Math.abs(k - R))) k = i;
    let sub = 0; if (k > 0 && k < cost.length - 1) { const den = cost[k - 1] - 2 * cost[k] + cost[k + 1]; if (den > 1e-6) sub = clamp((cost[k - 1] - cost[k + 1]) / (2 * den), -0.5, 0.5); }
    return (k - R + sub) / L;
  };
  return [best(proj(a, 0), proj(b, 0)), best(proj(a, 1), proj(b, 1))];
}
