import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const tmp = (n = 'digituva test çğış') => fs.mkdtempSync(path.join(os.tmpdir(), `${n} `));
export const ff = (args) => execFileSync('ffmpeg', ['-loglevel', 'error', '-nostdin', '-y', ...args]);
export const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

/** A still "scene" with skin, dark suit, white dress and film grain; `cast` = extra ffmpeg filters. */
export function scene(out, { dur = 6, cast = '', size = '640x360', fps = 25, audio = null, created, extra = [] } = {}) {
  const [w, h] = size.split('x').map(Number); const vf = [`noise=alls=14:allf=t`, `drawbox=x=${w * 0.1}:y=${h * 0.2}:w=${w * 0.2}:h=${h * 0.6}:color=0xF0EEEA:t=fill`, `drawbox=x=${w * 0.4}:y=${h * 0.15}:w=${w * 0.2}:h=${h * 0.35}:color=0xCB9A7C:t=fill`, `drawbox=x=${w * 0.38}:y=${h * 0.5}:w=${w * 0.24}:h=${h * 0.5}:color=0x26262C:t=fill`, 'noise=alls=10:allf=t', cast].filter(Boolean).join(',');
  ff(['-f', 'lavfi', '-i', `color=c=0x85807A:s=${size}:r=${fps}:d=${dur}`, ...(audio ? ['-f', 'lavfi', '-i', audio] : []), '-vf', vf, '-t', String(dur), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p', ...(audio ? ['-c:a', 'aac', '-shortest'] : []), ...(created ? ['-metadata', `creation_time=${created}`] : []), ...extra, out]);
  return out;
}
export const beatWav = (out, bpm = 120, dur = 40) => { const p = 60 / bpm; ff(['-f', 'lavfi', '-i', `aevalsrc='0.6*exp(-30*mod(t,${p}))*sin(2*PI*(60+400*exp(-40*mod(t,${p})))*t)+0.04*sin(2*PI*330*t)':d=${dur}:s=44100`, out]); return out; };
/** Amplitude-modulated tone: looks like speech to the profile. */
export const speech = (from, to, dur) => `aevalsrc='between(t,${from},${to})*0.5*pow(abs(sin(2*PI*1.7*t)),3)*sin(2*PI*300*t)+0.0005*sin(2*PI*200*t)':d=${dur}:s=48000`;
