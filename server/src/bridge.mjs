import { timingSafeEqual } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { TOKEN } from './token.mjs';
import { CancelledError, UserError, log, sleep } from './util.mjs';

export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 47827;
const HELLO_TIMEOUT = 5000;
const RETRY_MS = 3000;
/** After handing the port to another instance, wait before competing for it again. */
const YIELD_MS = 15000;

/** Per command timeouts in ms. MCP tool calls must answer in < 45 s. */
const TIMEOUTS = {
  ping: 5000, project_info: 20000, timeline_info: 20000, import_files: 180000, create_sequence: 40000, place_clips: 120000,
  set_color: 90000, add_transitions: 60000, export_frame: 30000, save_project: 40000, list_effects: 40000, export_sequence: 40000,
};
const DEFAULT_TIMEOUT = 40000;

const tokenOk = (given, expected) => {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

export class Bridge {
  #wss = null; #panel = null; #pending = new Map(); #nextId = 1; #retry = null; #closed = false; #waiters = new Set();
  constructor({ port = Number(process.env.DIGITUVA_PORT) || DEFAULT_PORT, token = process.env.DIGITUVA_TOKEN || TOKEN, onRequest, isBusy } = {}) {
    Object.assign(this, { port, token, onRequest, isBusy });
    this.state = 'kapali'; this.detail = ''; this.info = null; this.rejected = 0; this.lastDisconnect = null;
  }
  get listening() { return this.state === 'dinliyor'; }
  get connected() { return this.#panel?.readyState === WebSocket.OPEN; }

  /** Never throws: a busy port turns into a status and a background retry. */
  start() {
    clearTimeout(this.#retry);
    if (this.#closed || this.#wss) return Promise.resolve(this.listening);
    return new Promise((resolve) => {
      const wss = new WebSocketServer({ host: HOST, port: this.port, maxPayload: 32 * 1024 * 1024 });
      this.#wss = wss;
      wss.on('listening', () => { this.state = 'dinliyor'; this.detail = ''; if (this.port === 0) this.port = wss.address().port; resolve(true); });
      wss.on('connection', (ws) => this.#accept(ws));
      wss.on('error', (e) => {
        if (this.#wss === wss) this.#wss = null;
        this.state = e.code === 'EADDRINUSE' ? 'port_dolu' : 'hata';
        this.detail = e.code === 'EADDRINUSE'
          ? `${this.port} numaralı bağlantı noktası şu an başka bir pencere/uygulama tarafından kullanılıyor; arka planda yeniden deneniyor.`
          : `Köprü açılamadı: ${e.message}`;
        try { wss.close(); } catch { /* not open */ }
        this.#schedule(RETRY_MS);
        resolve(false);
      });
    });
  }
  #schedule(ms) { if (this.#closed) return; clearTimeout(this.#retry); this.#retry = setTimeout(() => this.start(), ms); this.#retry.unref?.(); }

  #accept(ws) {
    const timer = setTimeout(() => ws.close(4001, 'hello yok'), HELLO_TIMEOUT);
    ws.on('error', () => {});
    ws.once('message', (raw) => {
      clearTimeout(timer);
      let m; try { m = JSON.parse(raw); } catch { return ws.close(4002, 'bozuk ileti'); }
      if (!tokenOk(m?.token, this.token)) {
        this.rejected++; log('Yanlış anahtarla bağlantı reddedildi.');
        return ws.close(4003, 'anahtar hatalı');
      }
      if (m.type === 'takeover') return this.#handleTakeover(ws);
      if (m.type !== 'hello') return ws.close(4002, 'hello bekleniyordu');
      if (this.#panel) { const old = this.#panel; this.#drop(old, 'yeni panel bağlandı'); old.close(4000, 'yeni panel bağlandı'); }
      this.#panel = ws; this.info = { version: m.version, host: m.host, since: Date.now() };
      ws.on('message', (d) => this.#message(ws, d));
      ws.on('close', () => this.#drop(ws, 'bağlantı kapandı'));
      for (const w of this.#waiters) w();
    });
    ws.on('close', () => clearTimeout(timer));
  }

  /** Claude Desktop may start this server twice; the instance in use can ask the idle one for the port. */
  #handleTakeover(ws) {
    const busy = this.#pending.size > 0 || !!this.isBusy?.();
    ws.send(JSON.stringify({ type: 'takeover', ok: !busy }), () => {
      if (busy) return ws.close();
      this.#release(); this.state = 'devredildi'; this.detail = 'Köprü, Claude\'un başka bir penceresine devredildi.';
      this.#schedule(YIELD_MS);
    });
  }
  #release() {
    const wss = this.#wss; this.#wss = null;
    if (this.#panel) this.#drop(this.#panel, 'köprü kapandı');
    if (wss) { for (const c of wss.clients) c.terminate(); try { wss.close(); } catch { /* closed */ } }
  }
  async #takeover() {
    const ok = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://${HOST}:${this.port}`, { handshakeTimeout: 2000 });
      const done = (v) => { clearTimeout(t); resolve(v); ws.terminate(); };
      const t = setTimeout(() => done(false), 3000);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'takeover', token: this.token })));
      ws.on('message', (d) => { try { done(JSON.parse(d).ok === true); } catch { done(false); } });
      ws.on('error', () => done(false)); ws.on('close', () => done(false));
    });
    if (!ok) return false;
    for (let i = 0; i < 10; i++) { if (await this.start()) return true; await sleep(150); }
    return false;
  }

  /** Makes sure this instance owns the port and a panel is attached. */
  async ensure({ wait = 6000, signal } = {}) {
    if (this.connected) return;
    if (!this.listening && !(await this.start())) {
      if (this.state === 'port_dolu' && !(await this.#takeover())) {
        throw new UserError(`Köprü açılamadı: ${this.port} numaralı bağlantı noktası dolu (büyük olasılıkla Claude'un başka bir penceresi iş yapıyor). O pencereyi kapatın ya da işin bitmesini bekleyin.`, 'PORT_DOLU');
      }
    }
    if (!(await this.waitForPanel(wait, signal))) throw new UserError(this.diagnosis().join(' '), 'PANEL_YOK');
  }
  waitForPanel(ms, signal) {
    if (this.connected) return Promise.resolve(true);
    return new Promise((resolve, reject) => {
      const done = (v) => { clearTimeout(t); this.#waiters.delete(on); signal?.removeEventListener('abort', ab); v instanceof Error ? reject(v) : resolve(v); };
      const on = () => done(true); const ab = () => done(new CancelledError());
      const t = setTimeout(() => done(false), ms);
      this.#waiters.add(on); signal?.addEventListener('abort', ab, { once: true });
    });
  }

  #message(ws, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m?.type === 'request') { try { this.onRequest?.(m); } catch (e) { log(e.message); } return; }
    const p = this.#pending.get(m?.id);
    if (!p || p.ws !== ws) return;
    if (m.ok) p.resolve(m.result ?? {});
    else p.reject(new UserError(m.error || 'Premiere paneli bilinmeyen bir hata bildirdi.', m.code || 'PANEL_HATA'));
  }
  #drop(ws, why) {
    if (this.#panel === ws) { this.#panel = null; this.lastDisconnect = Date.now(); }
    for (const [, p] of this.#pending) if (p.ws === ws) p.reject(new UserError(`Premiere paneliyle bağlantı koptu (${why}).`, 'BAGLANTI_KOPTU'));
  }

  async call(cmd, args = {}, { timeout, signal, wait } = {}) {
    await this.ensure({ wait, signal });
    if (signal?.aborted) throw new CancelledError();
    const id = this.#nextId++; const ws = this.#panel;
    const ms = timeout ?? TIMEOUTS[cmd] ?? DEFAULT_TIMEOUT;
    return new Promise((resolve, reject) => {
      const finish = (fn) => (v) => { clearTimeout(timer); this.#pending.delete(id); signal?.removeEventListener('abort', onAbort); fn(v); };
      const p = { ws, resolve: finish(resolve), reject: finish(reject) };
      const onAbort = () => p.reject(new CancelledError());
      const timer = setTimeout(() => p.reject(new UserError(`Premiere "${cmd}" komutuna ${Math.round(ms / 1000)} saniyede yanıt vermedi. Premiere'de açık bir uyarı penceresi olabilir. İşlem yine de yapılmış olabilir: yinelemeden önce timeline_info ile bakın.`, 'ZAMAN_ASIMI')), ms);
      this.#pending.set(id, p); signal?.addEventListener('abort', onAbort, { once: true });
      ws.send(JSON.stringify({ id, cmd, args }), (e) => { if (e) p.reject(new UserError('Panele komut gönderilemedi.', 'BAGLANTI_KOPTU')); });
    });
  }
  event(obj) { if (this.connected) this.#panel.send(JSON.stringify(obj), () => {}); }

  diagnosis() {
    if (this.connected) return ['Premiere paneli bağlı.'];
    if (this.state === 'port_dolu' || this.state === 'hata' || this.state === 'devredildi') return [this.detail];
    const out = ['Premiere paneli bağlı değil.'];
    if (this.rejected) out.push('Bir panel yanlış anahtarla bağlanmayı denedi: eklentinin ve paneli kuran paketin sürümleri farklı, ikisini de aynı paketten yeniden kurun.');
    out.push('Yapılacaklar: 1) Premiere Pro\'yu ve bir projeyi açın. 2) Pencere > UXP Eklentileri > Digituva Kurgu panelini açın. 3) Panel birkaç saniyede kendiliğinden bağlanır.');
    return out;
  }
  close() { this.#closed = true; clearTimeout(this.#retry); this.#release(); this.state = 'kapali'; }
}
