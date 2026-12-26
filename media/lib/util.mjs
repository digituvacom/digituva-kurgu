// Pure helpers: easing, seeded noise, colour. Everything here is a pure function.
export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, p) => a + (b - a) * p;
export const ease = {
  linear: p => p,
  inQuad: p => p * p,
  outQuad: p => 1 - (1 - p) ** 2,
  inCubic: p => p ** 3,
  outCubic: p => 1 - (1 - p) ** 3,
  inOutCubic: p => p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2,
  outQuint: p => 1 - (1 - p) ** 5,
  inQuint: p => p ** 5,
  inOutQuint: p => p < .5 ? 16 * p ** 5 : 1 - (-2 * p + 2) ** 5 / 2,
  outExpo: p => p >= 1 ? 1 : 1 - 2 ** (-10 * p),
  inOutSine: p => .5 - Math.cos(Math.PI * p) / 2,
  outBack: p => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2,
  // closed-form underdamped spring, settles on 1
  spring: p => p <= 0 ? 0 : p >= 1 ? 1 : 1 - Math.exp(-6.5 * p) * Math.cos(9.5 * p) * (1 - p),
};
/** Eased progress of t through [start, start+dur]. */
export const seg = (t, start, dur, e = ease.outCubic) => e(clamp(dur <= 0 ? (t >= start ? 1 : 0) : (t - start) / dur));

export function rng(seed) {
  let a = (Number(seed) || 0) * 2654435761 >>> 0;
  return () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

const NAMED = { white: '#ffffff', black: '#000000', beyaz: '#ffffff', siyah: '#000000', gold: '#e2bf7c', altin: '#e2bf7c', 'altın': '#e2bf7c' };
/** '#rgb' | '#rrggbb' | named -> [r,g,b]; falls back when unparsable. */
export function rgb(c, fallback = '#ffffff') {
  if (Array.isArray(c)) return c.slice(0, 3);
  let s = String(c ?? '').trim().toLowerCase();
  s = NAMED[s] || s;
  if (/^#?[0-9a-f]{3}$/.test(s)) s = s.replace('#', '').replace(/./g, '$&$&');
  if (/^#?[0-9a-f]{6}([0-9a-f]{2})?$/.test(s)) { const n = parseInt(s.replace('#', '').slice(0, 6), 16); return [n >> 16, n >> 8 & 255, n & 255]; }
  return rgb(fallback);
}
export const mix = (a, b, p) => { const x = rgb(a), y = rgb(b); return [0, 1, 2].map(i => Math.round(lerp(x[i], y[i], p))); };
export const css = (c, a = 1) => { const [r, g, b] = rgb(c); return `rgba(${r},${g},${b},${clamp(a)})`; };
export const lum = c => { const [r, g, b] = rgb(c); return (.2126 * r + .7152 * g + .0722 * b) / 255; };
