// In-memory stand-in for the UXP panel. Colours respond differently from the server's
// assumption on purpose, so the verify-and-refine step has something real to correct.
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { ffmpegIn } from '../src/util.mjs';
import { grabFrames, probe } from '../src/analyze.mjs';

export const RESPONSE = { exposure: 0.7, temperature: 1 / 100, tint: -1 / 250, contrast: 1 / 100 };
const AUDIO = /\.(wav|mp3)$/i; const err = (code, m) => Object.assign(new Error(m), { code });
export function applyColour(buf, p = {}) {
  const out = Buffer.from(buf); const g = 2 ** (((p.exposure ?? 0) * RESPONSE.exposure) / 2.2), t = (p.temperature ?? 0) * RESPONSE.temperature, c = 1 + (p.contrast ?? 0) * RESPONSE.contrast, s = (p.saturation ?? 100) / 100; const m = [g * 2 ** (t / 2), g * 2 ** ((p.tint ?? 0) * RESPONSE.tint), g * 2 ** (-t / 2)];
  for (let i = 0; i < out.length; i += 3) { const v = [0, 1, 2].map((k) => (out[i + k] * m[k] - 128) * c + 128); const y = 0.21 * v[0] + 0.72 * v[1] + 0.07 * v[2]; for (let k = 0; k < 3; k++) out[i + k] = Math.max(0, Math.min(255, Math.round(y + (v[k] - y) * s))); } return out;
}

process.env.DIGITUVA_TOKEN ??= '__BRIDGE_TOKEN__'; // tests never touch the key of this computer
export class FakePanel {
  constructor({ port, token = '__BRIDGE_TOKEN__', fail = {}, delay = 0, reconnect = false, forceFps = null } = {}) { Object.assign(this, { port, token, fail, delay, reconnect, forceFps }); this.items = []; this.sequences = []; this.markers = []; this.events = []; this.calls = []; this.closed = null; this.onCommand = null; }
  connect() {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port}`); this.ws = ws; const again = () => { if (this.reconnect && !this.stopped) setTimeout(() => this.connect().then(resolve), 200); };
      ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token: this.token, version: '1.0.0', host: '27.0' })); setTimeout(() => resolve(this), 50); }); ws.on('error', () => {}); ws.on('close', (code) => { this.closed = code; again(); });
      ws.on('message', async (d) => {
        const m = JSON.parse(d); if (m.type) return void this.events.push(m); this.calls.push(m.cmd); let reply;
        try { if (this.delay) await new Promise((r) => setTimeout(r, this.delay)); await this.onCommand?.(m); if (this.fail[m.cmd]) throw err('PREMIERE_ERROR', this.fail[m.cmd]); if (!this[m.cmd]) throw err('UNKNOWN_COMMAND', `Bilinmeyen komut ${m.cmd}`); reply = { id: m.id, ok: true, result: await this[m.cmd](m.args) }; } catch (e) { reply = { id: m.id, ok: false, error: e.message, code: e.code ?? 'PREMIERE_ERROR' }; }
        if (ws.readyState === 1) ws.send(JSON.stringify(reply));
      });
    });
  }
  stop() { this.stopped = true; this.ws?.terminate(); }
  request(action) { this.ws.send(JSON.stringify({ type: 'request', action })); }
  seq(a) { const s = a.sequence ? this.sequences.find((x) => x.id === a.sequence || x.name === a.sequence) : this.sequences.at(-1); if (!s) throw err('NO_SEQUENCE', 'Açık bir sekans yok.'); return s; }
  find(s, kind, track, start) { const c = (s[kind][track] ?? []).find((x) => Math.abs(x.start - start) < 0.5 / s.fps); if (!c) throw err('CLIP_NOT_FOUND', `Klip bulunamadı (${start})`); return c; }
  each(items, fn) { return { results: items.map((i) => { try { fn(i); return { track: i.track, start: i.start, ok: true, missingParams: [] }; } catch (e) { return { track: i.track, start: i.start, ok: false, error: e.message, code: e.code, missingParams: [] }; } }) }; }
  ping() { return { version: '1.0.0', projectName: 'Deneme', sequenceName: this.sequences.at(-1)?.name ?? null }; }
  project_info() { return { name: 'Deneme', path: '/x.prproj', items: this.items, sequences: this.sequences.map((s, i) => ({ id: s.id, name: s.name, active: i === this.sequences.length - 1 })) }; }
  import_files({ paths, bin }) { for (const p of paths) { if (!fs.existsSync(p)) throw err('IMPORT_FAILED', `Dosya yok ${p}`); if (!this.items.some((i) => i.path === p)) this.items.push({ id: `i${this.items.length}`, name: path.basename(p), path: p, bin }); } return { items: paths.map((p) => ({ path: p, id: this.items.find((i) => i.path === p).id })), failed: [] }; }
  create_sequence({ name, width, height, fps }) { const base = name; for (let i = 2; this.sequences.some((s) => s.name === name); i++) name = `${base} (${i})`; const s = { id: `s${this.sequences.length + 1}`, name, width, height, fps: this.forceFps ?? fps, video: [], audio: [], transitions: [] }; this.sequences.push(s); return { id: s.id, name, width, height, fps: s.fps, warnings: this.seqWarning ? [this.seqWarning] : [] }; }
  async place_clips(a) {
    const s = this.seq(a); const placed = []; const put = (kind, t, c) => { const tr = (s[kind][t] ??= []); if (tr.some((x) => x.start < c.end - 1e-3 && x.end > c.start + 1e-3)) throw err('OVERLAP', `çakışma ${kind}${t} ${c.start}`); tr.push({ ...c }); tr.sort((x, y) => x.start - y.start); };
    for (const c of a.clips) { try { if (!this.items.some((i) => i.path === c.path)) throw err('NOT_IMPORTED', 'Klip projede yok'); const m = await probe(c.path); if (c.out > m.duration + 2 / s.fps) throw err('OUT_OF_RANGE', `kaynak dışı ${c.out} > ${m.duration}`); const it = { path: c.path, name: path.basename(c.path), start: c.start, end: c.start + c.out - c.in, in: c.in, out: c.out, hasVideo: m.hasVideo };
      if (!AUDIO.test(c.path)) put('video', c.videoTrack, it); if (AUDIO.test(c.path) || (c.keepAudio && m.hasAudio)) put('audio', c.audioTrack, it); placed.push({ ref: 'v0:0', start: it.start, end: it.end, ok: true }); } catch (e) { placed.push({ ref: null, start: c.start, end: null, ok: false, error: e.message, code: e.code }); } }
    return { placed };
  }
  timeline_info(a) { const s = this.seq(a); const f = (k) => Array.from(s[k], (t, i) => ({ track: i, items: (t ?? []).map((c, index) => ({ index, name: c.name, path: c.path, start: c.start, end: c.end, in: c.in, out: c.out })) })); return { id: s.id, name: s.name, width: s.width, height: s.height, fps: s.fps, duration: Math.max(0, ...[...s.video, ...s.audio].flat().filter(Boolean).map((c) => c.end)), video: f('video'), audio: f('audio') }; }
  set_color(a) { const s = this.seq(a); return this.each(a.items, (i) => { if (this.itemFail?.set_color) throw err('PARAMS_NOT_FOUND', this.itemFail.set_color); const c = this.find(s, 'video', i.track, i.start); c.color = { ...c.color, ...i.params }; }); }
  set_transform(a) { const s = this.seq(a); return this.each(a.items, (i) => { if (this.itemFail?.set_transform) throw err('NOT_VERIFIED', this.itemFail.set_transform); const { track, start, ...t } = i; Object.assign(this.find(s, 'video', track, start), { transform: t }); }); }
  set_blend(a) { const s = this.seq(a); return this.each(a.items, (i) => { this.find(s, 'video', i.track, i.start).blend = i.mode; }); }
  add_transitions(a) { const s = this.seq(a); return this.each(a.items, (i) => { this.find(s, 'video', i.track, i.start); s.transitions.push(i); }); }
  set_volume(a) { const s = this.seq(a); return this.each(a.items, (i) => { this.find(s, 'audio', i.track, i.start).db = i.db; }); }
  add_effect(a) { const s = this.seq(a); return this.each(a.items, (i) => { (this.find(s, 'video', i.track, i.start).effects ??= []).push(i.effect); }); }
  list_effects() { return { video: ['AE.ADBE Lumetri'], audio: [], transitions: ['AE.ADBE Cross Dissolve New'] }; }
  dump_effect_params() { return { components: [] }; } mute_track(a) { return a; } set_playhead(a) { return { time: a.time }; } save_project() { this.saved = true; return { path: '/x.prproj' }; } diagnostics() { return { panel: '1.0.0', problems: [] }; }
  trim(a) { const s = this.seq(a); const c = this.find(s, a.kind ?? 'video', a.track, a.start); if (a.newEnd != null) { c.out += a.newEnd - c.end; c.end = a.newEnd; } return { start: c.start, end: c.end }; }
  move(a) { const s = this.seq(a); const c = this.find(s, a.kind ?? 'video', a.track, a.start); c.end += a.to - c.start; c.start = a.to; return { start: c.start, end: c.end }; }
  split(a) { const s = this.seq(a); const t = s.video[a.track]; const c = t.find((x) => x.start < a.at && x.end > a.at); if (!c) throw err('CLIP_NOT_FOUND', 'bölünecek klip yok'); t.push({ ...c, start: a.at, in: c.in + a.at - c.start }); c.out = c.in + a.at - c.start; c.end = a.at; t.sort((x, y) => x.start - y.start); return { at: a.at }; }
  remove(a) { const s = this.seq(a); return { removed: a.items.length, rippled: false, ...(a.ripple ? { warning: 'Boşluklar kapanmadı' } : {}), ...this.each(a.items, (i) => { const c = this.find(s, i.kind ?? 'video', i.track, i.start); const t = s[i.kind ?? 'video'][i.track]; t.splice(t.indexOf(c), 1); }) }; }
  add_markers(a) { this.seq(a); this.markers.push(...a.items); return { results: a.items.map((i) => ({ time: i.time, ok: true })) }; } clear_markers() { const n = this.markers.length; this.markers = []; return { removed: n }; }
  /** Real picture: source frame placed like Motion would, colours applied. Titles are ignored. */
  async export_frame(a) {
    const s = this.seq(a); const w = a.width ?? 640, h = a.height ?? Math.round((640 * s.height) / s.width / 2) * 2; const c = (s.video[0] ?? []).find((x) => a.time >= x.start - 1e-6 && a.time < x.end); let img = Buffer.alloc(w * h * 3);
    if (c) {
      const m = await probe(c.path); const k = ((c.transform?.scale ?? 100) / 100) * (w / s.width); const cw = Math.max(16, Math.round((m.width * k) / 2) * 2), ch = Math.max(16, Math.round((m.height * k) / 2) * 2); const [f] = await grabFrames(c.path, { t: c.in + a.time - c.start, frames: 1, w: cw, h: ch }); const src = applyColour(f, c.color); const [px, py] = c.transform?.position ?? [0.5, 0.5]; const x0 = Math.round(px * w - cw / 2), y0 = Math.round(py * h - ch / 2);
      for (let y = Math.max(0, y0); y < Math.min(h, y0 + ch); y++) { const xa = Math.max(0, x0), xb = Math.min(w, x0 + cw); src.copy(img, (y * w + xa) * 3, ((y - y0) * cw + xa - x0) * 3, ((y - y0) * cw + xb - x0) * 3); }
    }
    await ffmpegIn(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', '-n', a.path], img); const real = this.doubleExt ? `${a.path}.png` : a.path; if (real !== a.path) fs.renameSync(a.path, real); return { path: real };
  }
  async export_sequence(a) { if (a.mode === 'ame' && !a.startQueue) return { path: a.path, mode: a.mode, accepted: true, queueStarted: false }; if (fs.existsSync(a.path)) throw err('VAR', 'üzerine yazma!'); const d = this.timeline_info(a).duration; setTimeout(() => ffmpegIn(['-f', 'lavfi', '-i', `color=black:s=64x36:r=25:d=${d}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-n', a.path], Buffer.alloc(0)).catch(() => {}), 500); return { path: a.path, mode: a.mode, accepted: true }; }
}
