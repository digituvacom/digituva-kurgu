// Synthetic, photo-like wedding scene (no real people): used only for previews and tests.
import { createCanvas } from '@napi-rs/canvas';
import { rng, css, mix } from '../lib/util.mjs';
export function scene(w, h, { sharp = false, seed = 4, people = true } = {}) {
  const c = createCanvas(w, h), x = c.getContext('2d'), r = rng(seed), m = Math.min(w, h), k = m / 1080;
  let g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#f4ead6'); g.addColorStop(.36, '#d9d2b0'); g.addColorStop(.62, '#93a377'); g.addColorStop(1, '#7d8a5c'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  const blob = (cx, cy, rad, col, a) => { const q = x.createRadialGradient(cx, cy, rad * .2, cx, cy, rad); q.addColorStop(0, css(col, a)); q.addColorStop(1, css(col, 0)); x.fillStyle = q; x.fillRect(cx - rad, cy - rad, 2 * rad, 2 * rad); };
  for (let i = 0; i < 90; i++) blob(r() * w, h * (.18 + r() * .6), (80 + r() * 200) * k, ['#5f7a4b', '#8fa56a', '#c9c58f', '#46613f', '#e7dca8'][i % 5], .32);
  for (let i = 0; i < 46; i++) { const rad = (16 + r() * 44) * k; x.beginPath(); x.arc(r() * w, h * r() * .6, rad, 0, 7); x.fillStyle = css(['#fff3cf', '#ffe2a4', '#ffffff'][i % 3], .14 + r() * .22); x.fill(); }
  blob(w * .76, h * .1, m * .75, '#fff4d8', .8);
  const fig = createCanvas(w, h), f = fig.getContext('2d'), base = h, u = v => v * k;
  const person = (px, s, bride) => {
    f.save(); f.translate(px, base); f.scale(s, s);
    const skin = f.createLinearGradient(-u(70), 0, u(80), 0); skin.addColorStop(0, bride ? '#c98f70' : '#a86f50'); skin.addColorStop(.55, bride ? '#e8b796' : '#c98f6c'); skin.addColorStop(1, bride ? '#f6d2b6' : '#e2b08c');
    if (bride) { f.fillStyle = '#4a2f22'; f.beginPath(); f.ellipse(0, -u(640), u(88), u(112), 0, 0, 7); f.fill(); f.beginPath(); f.arc(-u(18), -u(758), u(44), 0, 7); f.fill(); }
    f.fillStyle = skin; f.beginPath(); f.ellipse(u(6), -u(620), u(66), u(88), 0, 0, 7); f.fill(); f.fillRect(-u(24), -u(560), u(52), u(100));
    if (!bride) { f.fillStyle = '#2b1f1a'; f.beginPath(); f.ellipse(u(2), -u(672), u(72), u(52), 0, 0, 7); f.fill(); }
    if (bride) { f.beginPath(); f.ellipse(0, -u(430), u(138), u(70), 0, 0, 7); f.fill(); const d = f.createLinearGradient(-u(200), 0, u(200), 0); d.addColorStop(0, '#cfc6ba'); d.addColorStop(.5, '#fbf7f0'); d.addColorStop(1, '#ffffff'); f.fillStyle = d; f.beginPath(); f.moveTo(-u(112), -u(430)); f.quadraticCurveTo(0, -u(380), u(112), -u(430)); f.quadraticCurveTo(u(70), -u(260), u(110), -u(190)); f.quadraticCurveTo(u(260), -u(60), u(300), 0); f.lineTo(-u(300), 0); f.quadraticCurveTo(-u(260), -u(60), -u(110), -u(190)); f.quadraticCurveTo(-u(70), -u(260), -u(112), -u(430)); f.fill();
      ['#e7a6a0', '#f4d3c8', '#c9626a', '#f7e9da', '#8ea36f', '#e7a6a0', '#f4d3c8'].forEach((q, i) => { f.fillStyle = q; f.beginPath(); f.arc(u(-60 + i * 22), -u(210 + (i % 2) * 34), u(27), 0, 7); f.fill(); }); }
    else { const d = f.createLinearGradient(-u(180), 0, u(180), 0); d.addColorStop(0, '#171a22'); d.addColorStop(1, '#3a404e'); f.fillStyle = d; f.beginPath(); f.moveTo(-u(58), -u(500)); f.quadraticCurveTo(-u(190), -u(480), -u(200), -u(330)); f.lineTo(-u(185), 0); f.lineTo(u(185), 0); f.lineTo(u(200), -u(330)); f.quadraticCurveTo(u(190), -u(480), u(58), -u(500)); f.fill(); f.fillStyle = '#f7f4ee'; f.beginPath(); f.moveTo(-u(44), -u(505)); f.lineTo(u(44), -u(505)); f.lineTo(0, -u(290)); f.fill(); f.fillStyle = '#5c1f2b'; f.fillRect(-u(7), -u(480), u(14), u(150)); }
    f.restore();
  };
  if (people) person(w * .5 + u(150), 1.12, false); if (people) person(w * .5 - u(110), 1.06, true);
  x.save(); x.filter = `blur(${sharp ? 1.2 * k : 5 * k}px)`; x.drawImage(fig, 0, 0); x.restore();
  blob(w * .8, h * .05, m * .9, '#ffeec4', .28);
  return c;
}
/** Studio card: skin tones, neutrals and wedding colours. */
export const SWATCHES = ['#f6dcc8', '#eec1a2', '#d9a07c', '#b97a56', '#8a5438', '#5b3524', '#ffffff', '#bfbfbf', '#808080', '#404040', '#101010', '#c9626a', '#6d8a55', '#5f86ad'];
export { mix };
