"use strict";
const { run, VERSION, hostInfo } = require("./commands.js");
const { Bridge } = require("./bridge.js");
const { Library } = require("./library.js");
const { breakable, describeCommand, clock, pad } = require("./describe.js");

const EXAMPLES = [
  "Masaüstündeki Düğün klasöründeki videoları birleştir, renklerini eşitle, geçiş ekle.",
  "Gelin çıkışını yavaş ve duygusal, takı törenini daha hızlı kurgula.",
  "Başına çiftin adını yaz: Elif ve Mert, altına tarihi ekle.",
  "Müziği konuşmaların altında kıs.",
  "Bütün kliplerin rengini biraz daha sıcak yap.",
];
const STATES = {
  connecting: ["Bağlanıyor", "", ""],
  waiting: ["Claude bekleniyor", "", "Claude uygulamasını açın; panel birkaç saniyede kendiliğinden bağlanır."],
  connected: ["Claude bağlı", "on", ""],
  rejected: ["Bağlanamadı", "bad", "Panel ile Claude eklentisinin sürümleri uyuşmuyor. İkisini de aynı kurulum paketinden yeniden kurun."],
};
const STORE = "digituva.kurgu.duzeltmeler";
const MAX_RECENT = 12;

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const show = (element, visible) => element.classList[visible ? "remove" : "add"]("hidden");
function make(className, text) {
  const element = document.createElement("div");
  element.className = className;
  if (text != null) element.textContent = text;
  return element;
}
/** UXP restyles native buttons, so controls are divs with button behaviour. */
function onPress(element, handler) {
  element.addEventListener("click", handler);
  element.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); handler(event); }
  });
}
function control(element, role, label) {
  element.setAttribute("role", role);
  element.setAttribute("tabindex", "0");
  if (label) element.setAttribute("aria-label", label);
  return element;
}

// ---------------------------------------------------------------- connection
/** @type {any} */
let library = null;
let connected = false;
const bridge = new Bridge({
  version: VERSION, host: hostInfo().version, run,
  onState(state) {
    connected = state === "connected";
    const [text, lamp, hint] = STATES[state];
    $("stateText").textContent = text;
    $("lamp").className = `lamp ${lamp}`;
    $("hint").textContent = hint;
    show($("hint"), !!hint);
    if (library) library.setConnected(connected);
    if (!connected && job && !job.finished) endJob("Bağlantı koptu, iş durdu");
  },
  onEvent(event) {
    if (event.type === "progress") setProgress(event);
    if (event.type === "template" && library) library.onEvent(event);
    if (event.type === "warnings") setFixes(event.items, event.sequence);
  },
  onCommand({ cmd, args, reply }) {
    if (!reply) return;
    if (cmd === "timeline_info" && reply.ok && reply.result.duration > 0) { duration = reply.result.duration; drawStrip(); }
    const line = describeCommand(cmd, args, reply);
    if (line) addRecent(line);
  },
});

// ---------------------------------------------------------------- job
/** @type {{finished:boolean}|null} */
let job = null;
function setProgress(event) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(event.pct) || 0)));
  job = { finished: pct >= 100 || event.done === true };
  show($("job"), true);
  $("jobText").textContent = (event.text && breakable(event.text)) || (job.finished ? "Tamamlandı" : "Çalışıyor");
  $("jobPct").textContent = `%${pct}`;
  $("barFill").style.width = `${pct}%`;
  $("jobName").textContent = event.job || "";
  setCancel(job.finished ? null : "İptal et");
}
function endJob(text) {
  if (job) job.finished = true;
  $("jobText").textContent = text;
  setCancel(null);
}
let cancelling = false;
function setCancel(label) {
  if (!label) cancelling = false;
  show($("cancel"), !!label);
  if (label && !cancelling) { $("cancel").textContent = label; $("cancel").className = "button small"; }
}
onPress($("cancel"), () => {
  if (cancelling || !job || job.finished) return;
  if (!bridge.cancel()) return;
  cancelling = true;
  $("cancel").textContent = "İptal ediliyor";
  $("cancel").className = "button small off";
});

// ---------------------------------------------------------------- fixes
/** @type {{time:number|null, severity:string, text:string, done:boolean}[]} */
let fixes = [];
let fixSequence = null;
let received = false;
let duration = 0;

function setFixes(items, sequence) {
  fixes = (Array.isArray(items) ? items : []).map((i) => ({
    time: typeof i.time === "number" && Number.isFinite(i.time) ? i.time : null,
    severity: i.severity === "bilgi" ? "bilgi" : "elle", text: String(i.text || ""), done: false,
  }));
  fixes.sort((a, b) => (a.time == null ? Infinity : a.time) - (b.time == null ? Infinity : b.time));
  fixSequence = sequence || null;
  received = true;
  saveFixes();
  drawFixes();
}
function saveFixes() {
  try { localStorage.setItem(STORE, JSON.stringify({ fixes, fixSequence, duration })); } catch (_) { /* list lives until the panel closes */ }
}
function loadFixes() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || "null");
    if (saved && Array.isArray(saved.fixes)) { fixes = saved.fixes; fixSequence = saved.fixSequence || null; duration = saved.duration || 0; received = true; }
  } catch (_) { /* start empty */ }
}

function drawStrip() {
  const timed = fixes.filter((f) => f.time != null);
  show($("strip"), timed.length > 0);
  show($("stripEnds"), timed.length > 0);
  const pins = $("pins");
  pins.textContent = "";
  if (!timed.length) return;
  const total = Math.max(duration, ...timed.map((f) => Number(f.time) * 1.02), 1);
  $("stripEnd").textContent = clock(total);
  for (const fix of timed) {
    const pin = make(`pin${fix.severity === "bilgi" ? " info" : ""}${fix.done ? " done" : ""}`);
    pin.style.left = `${(Number(fix.time) / total) * 100}%`;
    pins.appendChild(pin);
  }
}

function drawFixes() {
  const open = fixes.filter((f) => !f.done && f.severity === "elle").length;
  const manual = fixes.some((f) => f.severity === "elle");
  $("fixCount").textContent = !manual ? "" : open ? `${open} yer kaldı` : "Hepsi tamam";
  $("fixCount").className = open ? "count open" : "count";
  $("fixNote").textContent = fixes.length ? "Satıra tıklayınca oynatma çubuğu o ana gider."
    : received ? "Elle düzeltilecek bir yer yok." : "Claude işi bitirince emin olamadığı yerleri burada listeler. Aynı yerler zaman çizelgesinde kırmızı işaretle görünür.";
  const host = $("fixes");
  host.textContent = "";
  for (const fix of fixes) {
    const row = make(`fix${fix.done ? " done" : ""}${fix.time == null ? " still" : ""}`);
    const hit = control(make("box-hit"), "checkbox", `Düzeltildi: ${fix.text}`);
    hit.setAttribute("aria-checked", String(fix.done));
    hit.appendChild(make(`box${fix.done ? " on" : ""}`, fix.done ? "✓" : ""));
    onPress(hit, () => { fix.done = !fix.done; saveFixes(); drawFixes(); });
    const go = make("fix-go");
    go.appendChild(make("fix-time", fix.time == null ? "Genel" : clock(fix.time)));
    go.appendChild(make("fix-text", breakable(fix.text)));
    if (fix.time != null) {
      control(go, "button");
      onPress(go, async () => {
        const reply = await bridge.local("set_playhead", { time: fix.time, sequence: fixSequence });
        if (!reply.ok) addRecent({ text: reply.error, failed: true });
      });
    }
    row.appendChild(hit);
    row.appendChild(go);
    host.appendChild(row);
  }
  drawStrip();
}

// ---------------------------------------------------------------- recent
/** @type {{text:string, failed:boolean, at:string}[]} */
const recent = [];
function addRecent(line) {
  const now = new Date();
  recent.unshift({ ...line, at: `${pad(now.getHours())}:${pad(now.getMinutes())}` });
  recent.length = Math.min(recent.length, MAX_RECENT);
  drawRecent();
}
function drawRecent() {
  const host = $("recent");
  host.textContent = "";
  if (!recent.length) host.appendChild(make("note", "Henüz bir işlem yapılmadı."));
  for (const line of recent) {
    const row = make(`recent${line.failed ? " failed" : ""}`);
    row.appendChild(make("recent-time", line.at));
    row.appendChild(make("recent-text", breakable(line.text)));
    host.appendChild(row);
  }
}

// ---------------------------------------------------------------- help & diagnostics
async function copy(text) {
  /** @type {any} */ const clipboard = navigator.clipboard;
  if (clipboard.setContent) return clipboard.setContent({ "text/plain": text });
  return clipboard.writeText(text);
}
/** Shows a short confirmation in place, then restores the label. */
function flash(element, text, className) {
  const before = element.textContent, classBefore = element.className;
  element.textContent = text;
  if (className) element.className = `${classBefore} ${className}`;
  setTimeout(() => { element.textContent = before; element.className = classBefore; }, 1600);
}
for (const text of EXAMPLES) {
  const row = control(make("example", text), "button");
  let resting = true;
  onPress(row, async () => {
    if (!resting) return;
    resting = false;
    try { await copy(text); flash(row, "Kopyalandı", "copied"); } catch (_) { flash(row, "Kopyalanamadı; cümleyi elle yazın"); }
    setTimeout(() => { resting = true; }, 1700);
  });
  $("examples").appendChild(row);
}
let diagnosing = false;
onPress($("diagnose"), async () => {
  if (diagnosing) return;
  diagnosing = true;
  const button = $("diagnose"), label = "Tanılama bilgisini kopyala";
  button.textContent = "Bilgiler toplanıyor";
  const reply = await bridge.local("diagnostics", {});
  try {
    await copy(JSON.stringify(reply.ok ? { ...reply.result, connection: bridge.state } : reply, null, 1));
    button.textContent = "Kopyalandı";
  } catch (_) { button.textContent = "Panoya kopyalanamadı"; }
  setTimeout(() => { button.textContent = label; diagnosing = false; }, 1800);
});

function fold(name, open, changed) {
  const toggle = $(`${name}Toggle`), draw = () => {
    show($(`${name}Body`), open);
    $(`${name}Sign`).textContent = open ? "−" : "+";
    toggle.setAttribute("aria-expanded", String(open));
    if (changed) changed(open);
  };
  onPress(toggle, () => { open = !open; draw(); });
  draw();
}

function followTheme() {
  const apply = (name) => { document.body.className = String(name).includes("light") ? "theme-light" : "theme-dark"; };
  try {
    /** @type {any} */ const theme = /** @type {any} */ (document).theme;
    apply(theme.getCurrent());
    theme.onUpdated.addListener(apply);
  } catch (_) { apply("dark"); }
}

followTheme();
library = new Library({ bridge, host: hostInfo().version, root: $("libraryBody"), make, control, onPress, report: addRecent });
fold("library", true, (open) => library.open(open));
loadFixes();
fold("recent", true);
fold("help", !received);
show($("job"), false);
drawFixes();
drawRecent();
bridge.options.onState("connecting");
bridge.start();
