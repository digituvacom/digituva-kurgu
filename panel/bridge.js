"use strict";
// WebSocket client for the local Digituva server.
const { loadToken } = require("./token.js");

// The only address this panel ever connects to. The manifest has to say
// "all" because Premiere 26.3 rejects a list with loopback addresses.
const URL = "ws://127.0.0.1:47827";
const RETRY_MS = 3000;
const REPLACED_RETRY_MS = 15000;

class Bridge {
  /**
   * @param {{run:(cmd:string,args:any)=>Promise<any>, version:string, host:string, onState?:(s:string)=>void, onEvent?:(e:any)=>void,
   *   onCommand?:(c:{cmd:string,args:any,reply?:any})=>void, Socket?:any, retryMs?:number, loadToken?:() => string|null}} options
   */
  constructor(options) {
    this.options = options;
    /** @type {"connecting"|"connected"|"waiting"|"rejected"} */
    this.state = "waiting";
    this.socket = null;
    this.timer = null;
    this.stopped = false;
    this.tried = false;
    /** @type {{job:() => Promise<any>, socket:any}[]} */
    this.queue = [];
    this.busy = false;
  }

  start() { this.stopped = false; this.connect(); }
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.socket) this.socket.close();
  }

  setState(state) {
    if (this.state === state) return;
    this.state = state;
    if (this.options.onState) this.options.onState(state);
  }

  connect() {
    clearTimeout(this.timer);
    if (this.stopped || this.socket) return;
    if (this.state !== "rejected" && !this.tried) this.setState("connecting"); // later tries stay quiet: every change redraws the panel
    this.tried = true;
    const token = (this.options.loadToken || loadToken)();
    if (!token) { this.setState("waiting"); this.retry(); return; } // Claude has not been opened with the extension yet
    const Socket = this.options.Socket || WebSocket;
    let socket;
    try { socket = new Socket(URL); } catch (_) { this.retry(); return; }
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: "hello", token, version: this.options.version, host: this.options.host }));
      // The server closes at once on a bad token; stay quiet until that has passed.
      setTimeout(() => { if (this.socket === socket && opened) this.setState("connected"); }, 300);
      opened = true;
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.setState("connected");
      this.receive(socket, event.data);
    };
    socket.onerror = () => { /* onclose follows */ };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.queue = this.queue.filter((entry) => entry.socket !== socket); // nobody waits for these answers any more
      const code = event && event.code;
      this.setState(code === 4003 ? "rejected" : "waiting");
      this.retry(code === 4000 ? REPLACED_RETRY_MS : undefined);
    };
  }

  retry(ms) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), ms || this.options.retryMs || RETRY_MS);
  }

  receive(socket, data) {
    let message;
    try { message = JSON.parse(String(data)); } catch (_) { return; }
    if (!message || typeof message !== "object") return;
    if (typeof message.cmd === "string" && message.id != null) {
      this.enqueue(socket, async () => {
        const call = { cmd: message.cmd, args: message.args || {} };
        this.notify(call);
        const reply = await this.options.run(call.cmd, call.args);
        this.send({ id: message.id, ...reply }, socket);
        this.notify({ ...call, reply });
      });
      return;
    }
    if (typeof message.type === "string" && this.options.onEvent) {
      try { this.options.onEvent(message); } catch (error) { console.error(error); }
    }
  }

  notify(call) {
    try { if (this.options.onCommand) this.options.onCommand(call); } catch (error) { console.error(error); }
  }

  /** Panel buttons use the same queue, so they never cut into a running edit. */
  local(cmd, args) {
    return new Promise((resolve) => this.enqueue(null, async () => resolve(await this.options.run(cmd, args))));
  }

  enqueue(socket, job) {
    this.queue.push({ socket, job });
    this.drain();
  }

  async drain() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const entry = this.queue.shift();
      try { await entry.job(); } catch (error) { console.error(error); }
    }
    this.busy = false;
  }

  /** @returns {boolean} */
  send(message, socket = this.socket) {
    if (!socket || socket !== this.socket || socket.readyState !== 1) return false;
    try { socket.send(JSON.stringify(message)); return true; } catch (_) { return false; }
  }
  cancel() { return this.send({ type: "request", action: "cancel" }); }
  /** Asks the Claude side to draw a library file; the answers are "template" events. */
  template(request) { return this.send({ ...request, type: "request", action: "template" }); }
}

module.exports = { Bridge, URL };
