"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Bridge, URL } = require("../bridge.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function harness(run) {
  const sockets = [], states = [], events = [], done = [];
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    open() { this.readyState = 1; this.onopen(); }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.drop(1000); }
    drop(code) { this.readyState = 3; this.onclose({ code }); }
    get(message) { this.onmessage({ data: typeof message === "string" ? message : JSON.stringify(message) }); }
  }
  const bridge = new Bridge({ run, version: "1.0.0", host: "27.0.0", Socket, retryMs: 20, onState: (s) => states.push(s), onEvent: (e) => events.push(e), onCommand: (c) => done.push(c) });
  bridge.start();
  return { bridge, sockets, states, events, done };
}

test("hello, serial queue, replies, events, cancel", async () => {
  let active = 0, peak = 0;
  const h = harness(async (cmd, args) => { peak = Math.max(peak, ++active); await sleep(5); active--; return cmd === "bad" ? { ok: false, error: "Olmadı", code: "X" } : { ok: true, result: { cmd, args } }; });
  const [s] = h.sockets;
  assert.equal(s.url, URL); assert.equal(new globalThis.URL(URL).hostname, "127.0.0.1");
  s.open();
  assert.deepEqual(s.sent[0], { type: "hello", token: "__BRIDGE_TOKEN__", version: "1.0.0", host: "27.0.0" });
  s.get("çöp"); s.get({ id: 1, cmd: "a", args: { x: 1 } }); s.get({ id: 2, cmd: "bad" }); s.get({ type: "progress", pct: 5 });
  const local = h.bridge.local("set_playhead", { time: 1 });
  assert.equal((await local).ok, true);
  assert.deepEqual(s.sent.slice(1), [{ id: 1, ok: true, result: { cmd: "a", args: { x: 1 } } }, { id: 2, ok: false, error: "Olmadı", code: "X" }]);
  assert.equal(peak, 1); assert.equal(h.events[0].pct, 5); assert.equal(h.done.length, 4);
  assert.equal(h.bridge.cancel(), true);
  assert.deepEqual(s.sent.at(-1), { type: "request", action: "cancel" });
  h.bridge.stop();
});

test("reconnects, drops stale work, reports a refused key", async () => {
  const ran = [];
  const h = harness(async (cmd) => { ran.push(cmd); await sleep(10); return { ok: true, result: {} }; });
  h.sockets[0].open();
  h.sockets[0].get({ id: 1, cmd: "running" }); h.sockets[0].get({ id: 2, cmd: "stale" });
  h.sockets[0].drop(1006);
  await sleep(40);
  assert.equal(h.sockets.length, 2); assert.deepEqual(ran, ["running"]);
  h.sockets[1].open(); h.sockets[1].get({ type: "progress" });
  assert.deepEqual(h.sockets[1].sent.map((m) => m.type), ["hello"]); // old answer is not sent to the new socket
  h.sockets[1].drop(4003);
  assert.equal(h.states.at(-1), "rejected");
  h.bridge.stop(); await sleep(40);
  assert.equal(h.sockets.length, 2);
});
