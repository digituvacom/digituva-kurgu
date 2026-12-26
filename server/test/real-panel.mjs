// The REAL panel (commands.js + bridge.js) running on its strict Premiere mock, with real files
// behind it: durations, streams and frame rates come from ffprobe, frames are really rendered.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { FakePanel } from './fake-panel.mjs';

const require = createRequire(import.meta.url); const PANEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'panel');
const { createPremiere, T } = require(path.join(PANEL, 'test', 'mock-premiere.js')); export { T };
const frac = (s) => { const [a, b] = String(s).split('/').map(Number); return a / (b || 1); };
export function mediaInfo(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file])); const v = j.streams.find((s) => s.codec_type === 'video'); const audio = j.streams.filter((s) => s.codec_type === 'audio').length;
  return { duration: Number(v?.duration ?? j.format.duration), video: v ? 1 : 0, audio, fps: v ? frac(v.r_frame_rate) : 25, width: v?.width, height: v?.height };
}

process.env.DIGITUVA_TOKEN ??= '__BRIDGE_TOKEN__';
export class RealPanel {
  constructor({ port, options = {}, blind = false } = {}) {
    const self = this; this.calls = []; this.failures = []; this.events = [];
    this.host = createPremiere({ onFrame: () => { this.rendering = this.render(); }, ...options }); const info = new Map();
    this.host.project.disk = { has: (p) => fs.existsSync(p), get: (p) => { if (!info.has(p)) info.set(p, mediaInfo(p)); return info.get(p); } };
    const uxp = { host: { version: '27.0.0', buildNumber: '1', uiLocale: 'tr_TR' }, storage: { localFileSystem: { async getEntryWithUrl(url) { if (blind) throw new Error('no access'); const st = fs.statSync(url.replace(/^file:/, '')); return { getMetadata: async () => ({ size: st.size, dateModified: st.mtime }) }; } } } };
    for (const k of Object.keys(require.cache)) if (k.startsWith(PANEL + path.sep) && !k.includes(`${path.sep}test${path.sep}`)) delete require.cache[k];
    const load = Module._load; Module._load = function hook(id, ...rest) { return id === 'premierepro' ? self.host.ppro : id === 'uxp' ? uxp : load.call(this, id, ...rest); };
    this.api = require(path.join(PANEL, 'commands.js')); const { Bridge } = require(path.join(PANEL, 'bridge.js'));
    const run = async (cmd, args) => { const r = await this.api.run(cmd, args); this.calls.push({ cmd, args, reply: r }); if (!r.ok) this.failures.push(`${cmd}: ${r.error}`); for (const x of r.result?.results ?? r.result?.placed ?? []) if (!x.ok) this.failures.push(`${cmd} ${x.start}: ${x.error}`); return r; };
    this.run = run; if (port) this.bridge = new Bridge({ run, version: this.api.VERSION, host: '27.0.0', Socket: function Socket() { return new WebSocket(`ws://127.0.0.1:${port}`); }, retryMs: 200, loadToken: () => process.env.DIGITUVA_TOKEN, onEvent: (e) => this.events.push(e) });
  }
  async connect() { this.bridge.start(); for (let i = 0; i < 50 && this.bridge.state !== 'connected'; i++) await new Promise((r) => setTimeout(r, 100)); return this; }
  stop() { this.bridge?.stop(); }
  /** What the timeline shows, in seconds. */
  view(seq = this.host.project.active) {
    const row = (t) => t.items.slice().sort((a, b) => a.start - b.start).map((i) => {
      const c = {}; for (const k of i.components) if (/Lumetri/.test(k.matchName)) for (const n of ['Exposure', 'Temperature', 'Tint', 'Contrast', 'Saturation']) c[n.toLowerCase()] ??= k.params.find((p) => p.name === n).value;
      const m = (n) => i.components.flatMap((k) => k.params).find((p) => p.name === n)?.value; const pos = m('Position');
      return { path: i.media.path, start: i.start / T, end: i.end / T, in: i.in / T, out: i.out / T, length: i.media.length / T, color: c, blend: m('Blend Mode'), transform: pos ? { scale: m('Scale'), position: [pos.x, pos.y] } : null };
    });
    return { id: seq.id, name: seq.name, width: seq.width, height: seq.height, fps: T / seq.tpf, video: seq.video.map(row), audio: seq.audio.map(row), transitions: seq.video[0].transitions.length, markers: seq.markers };
  }
  async render() {
    const [ticks, file, dir, width, height] = this.host.frames.at(-1); const tmp = path.join(dir, `.${file}`);
    await FakePanel.prototype.export_frame.call({ seq: () => this.view() }, { time: ticks / T, path: `${tmp}.png`, width, height }); fs.renameSync(`${tmp}.png`, path.join(dir, file));
  }
}
