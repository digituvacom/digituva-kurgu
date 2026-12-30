"use strict";
// Template library: cards that are dragged to the timeline or added with one click.
// Titles and effects are files drawn by the Claude side on request; movements, transitions and colours are
// written straight onto the clips selected in Premiere.
const catalog = require("./library/catalog.js");

const BIN = "Digituva Kurgu/Şablonlar";
const STORE = "digituva.kurgu.sablonlar";
const THUMB = 128; // px, one frame of a preview strip
const ANSWER_MS = 8000;
const TABS = [
  { id: "titles", name: "Yazı", kind: "title", image: (c) => c.id, items: catalog.titles },
  { id: "overlays", name: "Efekt", kind: "overlay", image: (c) => c.id, items: catalog.overlays },
  { id: "motions", name: "Hareket", kind: "motion", image: (c) => `hareket-${c.id}`, items: catalog.motions },
  { id: "transitions", name: "Geçiş", kind: "transition", image: (c) => `gecis-${c.id}`, items: catalog.transitions },
  { id: "looks", name: "Renk", kind: "look", still: true, image: (c) => `renk-${c.id}`, items: catalog.looks },
];
const COLOURS = [["#FFFDF8", "Beyaz"], ["#E8C88F", "Altın"], ["#F2C4C0", "Pudra"], ["#C62839", "Kırmızı"], ["#1B1918", "Siyah"]];
const NEUTRAL = { saturation: 100 };

/** Searching "gul" finds "Gül", "ISIK" finds "Işık". */
const fold = (text) => String(text).toLocaleLowerCase("tr").replace(/[çğıöşüâî]/g, (c) => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", â: "a", î: "i" }[c] || c));

/** Premiere takes files dropped from a UXP panel from 27.0 on (Adobe, "Drag and Drop Media into Premiere Pro"). */
const canDrag = (version) => parseInt(String(version), 10) >= 27;

/** C:\Çekim\a b.mov -> file:///C:/%C3%87ekim/a%20b.mov */
function fileUri(path) {
  const clean = String(path).replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
  return `file://${clean[0] === "/" ? "" : "/"}${encodeURI(clean).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
}
const dragPayload = (file) => JSON.stringify({ version: "1.0.0", items: [{ name: file.path.split(/[\\/]/).pop(), display_name: file.name, content_type: "video/quicktime", uri: fileUri(file.path) }] });

/** A look at part strength: values move toward neutral. */
function weaken(params, strength) {
  const out = {};
  for (const key of Object.keys(params)) { const zero = NEUTRAL[key] || 0; out[key] = Math.round((zero + (params[key] - zero) * strength) * 100) / 100; }
  return out;
}

class Library {
  /** @param {{bridge:any, host:string, root:HTMLElement, make:Function, control:Function, onPress:Function, report:(line:{text:string,failed:boolean})=>void}} options */
  constructor(options) {
    const { bridge, root, make, control, onPress, report } = options;
    this.bridge = bridge; this.root = root; this.make = make; this.control = control; this.onPress = onPress; this.report = report;
    this.dragging = canDrag(options.host);
    this.connected = false;
    this.tab = TABS[0];
    this.query = "";
    this.text = ""; this.subtitle = ""; this.colour = COLOURS[0][0]; this.seconds = 5; this.effectSeconds = 8;
    this.edge = "start"; this.strength = 1;
    this.favourites = new Set();
    /** @type {Map<string, any>} drawn or being drawn, by request key */ this.files = new Map();
    /** @type {any[]} cards on screen */ this.cards = [];
    this.load();
    this.build();
  }

  load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || "null") || {};
      if (Array.isArray(saved.favourites)) this.favourites = new Set(saved.favourites);
      if (typeof saved.text === "string") this.text = saved.text;
      if (typeof saved.subtitle === "string") this.subtitle = saved.subtitle;
      this.tab = TABS.find((t) => t.id === saved.tab) || this.tab;
    } catch (_) { /* start fresh */ }
  }
  save() {
    try { localStorage.setItem(STORE, JSON.stringify({ favourites: [...this.favourites], text: this.text, subtitle: this.subtitle, tab: this.tab.id })); } catch (_) { /* kept until the panel closes */ }
  }

  // -------------------------------------------------------------- layout
  build() {
    const { root, make, control, onPress } = this;
    root.textContent = "";
    const tabs = make("tabs");
    this.tabButtons = TABS.map((tab) => {
      const button = control(make("tab", tab.name), "tab");
      onPress(button, () => { this.tab = tab; this.save(); this.draw(); });
      tabs.appendChild(button);
      return [tab, button];
    });
    root.appendChild(tabs);
    this.search = this.field("Şablon ara", "", (value) => { this.query = value; this.drawCards(); });
    root.appendChild(this.search);
    this.settings = make("settings"); root.appendChild(this.settings);
    this.message = make("note"); root.appendChild(this.message);
    this.grid = make("cards"); root.appendChild(this.grid);
    this.draw();
  }
  field(label, value, onChange) {
    const input = document.createElement("input");
    input.type = "text"; input.className = "field"; input.value = value;
    input.setAttribute("placeholder", label); input.setAttribute("aria-label", label);
    input.addEventListener("input", () => onChange(input.value));
    return input;
  }
  /** Row of small choices, one of them on. */
  choices(label, options, current, onPick) {
    const row = this.make("choice-row");
    row.appendChild(this.make("choice-label", label));
    const buttons = options.map(([value, name, colour]) => {
      const button = this.control(this.make("choice", colour ? "" : name), "radio", name);
      if (colour) { button.style.backgroundColor = colour; button.setAttribute("title", name); }
      this.onPress(button, () => { onPick(value); paint(value); });
      row.appendChild(button);
      return [value, button, colour];
    });
    const paint = (now) => { for (const [value, button, colour] of buttons) { button.className = `choice${colour ? " swatch" : ""}${value === now ? " on" : ""}`; button.setAttribute("aria-checked", String(value === now)); } };
    paint(current);
    return row;
  }
  draw() {
    const { settings, make } = this, kind = this.tab.kind;
    for (const [tab, button] of this.tabButtons) { button.className = `tab${tab === this.tab ? " on" : ""}`; button.setAttribute("aria-selected", String(tab === this.tab)); }
    settings.textContent = "";
    const seconds = [3, 5, 8, 12].map((s) => [s, `${s} sn`]);
    if (kind === "title") {
      this.textField = this.field("Yazı (ör. Elif & Mert)", this.text, (v) => { this.text = v; this.save(); this.refresh(); this.say(this.guide()); });
      settings.appendChild(this.textField);
      settings.appendChild(this.field("Alt yazı (isteğe bağlı)", this.subtitle, (v) => { this.subtitle = v; this.save(); this.refresh(); }));
      settings.appendChild(this.choices("Renk", COLOURS.map(([hex, name]) => [hex, name, hex]), this.colour, (v) => { this.colour = v; this.refresh(); }));
      settings.appendChild(this.choices("Süre", seconds, this.seconds, (v) => { this.seconds = v; this.refresh(); }));
    }
    if (kind === "overlay") settings.appendChild(this.choices("Süre", seconds, this.effectSeconds, (v) => { this.effectSeconds = v; this.refresh(); }));
    if (kind === "transition") settings.appendChild(this.choices("Nereye", [["start", "Klibin başına"], ["end", "Klibin sonuna"]], this.edge, (v) => { this.edge = v; }));
    if (kind === "look") settings.appendChild(this.choices("Güç", [[0.4, "Hafif"], [0.7, "Orta"], [1, "Tam"]], this.strength, (v) => { this.strength = v; }));
    this.say(this.guide());
    this.drawCards();
  }
  guide() {
    if (this.tab.kind === "title" || this.tab.kind === "overlay") {
      return this.dragging ? "Tıklayın: oynatma çubuğuna eklenir. Hazırla'ya basın: kart hazır olunca zaman çizelgesine sürükleyin."
        : "Tıklayın: oynatma çubuğuna eklenir. Hazırla'ya basın: şablon, proje panelindeki Digituva Kurgu > Şablonlar klasörüne düşer, oradan sürükleyin.";
    }
    return "Önce zaman çizelgesinde klibi seçin, sonra karta tıklayın. Beğenmezseniz Ctrl+Z.";
  }
  say(text, failed) { this.message.textContent = text; this.message.className = failed ? "note failed" : "note"; }

  drawCards() {
    const { grid, make, tab } = this, words = fold(this.query).split(/\s+/).filter(Boolean);
    this.stopPreview();
    grid.textContent = ""; this.cards = [];
    const starred = (item) => this.favourites.has(`${tab.kind}:${item.id}`);
    const found = tab.items.filter((item) => { const all = fold(`${item.name} ${item.group || ""} ${item.about || ""}`); return words.every((w) => all.includes(w)); });
    const groups = new Map();
    for (const item of found.filter(starred)) groups.set("Favoriler", [...(groups.get("Favoriler") || []), item]);
    for (const item of found.filter((i) => !starred(i))) groups.set(item.group || "", [...(groups.get(item.group || "") || []), item]);
    if (!found.length) grid.appendChild(make("note", `"${this.query}" için şablon bulunamadı.`));
    for (const [name, items] of groups) {
      if (name) grid.appendChild(make("card-group", name[0].toLocaleUpperCase("tr") + name.slice(1)));
      const row = make("card-row"); grid.appendChild(row);
      for (const item of items) row.appendChild(this.card(item));
    }
    this.refresh();
  }

  card(item) {
    const { make, control, onPress, tab } = this, isFile = tab.kind === "title" || tab.kind === "overlay";
    const box = make("card"), hit = control(make("card-hit"), "button", `${item.name}: ekle`), view = make("thumb");
    const strip = document.createElement("img");
    strip.className = "strip-img"; strip.src = `library/${tab.image(item)}.jpg`; strip.alt = ""; strip.setAttribute("draggable", "false");
    strip.style.width = `${tab.still ? THUMB : THUMB * catalog.frames}px`;
    const rest = tab.still ? 0 : item.rest || 0;
    strip.style.left = `${-rest * THUMB}px`;
    view.appendChild(strip); hit.appendChild(view); hit.appendChild(make("card-name", item.name));
    if (item.about) hit.setAttribute("title", item.about);
    box.appendChild(hit);
    const card = { item, tab, box, hit, strip, rest, state: null, busy: false };
    if (!tab.still) { hit.addEventListener("mouseenter", () => this.preview(card)); hit.addEventListener("mouseleave", () => this.stopPreview()); }
    onPress(hit, () => this.add(card));
    const foot = make("card-foot"), key = `${tab.kind}:${item.id}`;
    const star = control(make("star"), "checkbox", `${item.name}: favori`);
    const paintStar = () => { const on = this.favourites.has(key); star.textContent = on ? "★" : "☆"; star.className = `star${on ? " on" : ""}`; star.setAttribute("aria-checked", String(on)); };
    onPress(star, () => { if (!this.favourites.delete(key)) this.favourites.add(key); this.save(); paintStar(); });
    paintStar();
    if (isFile) {
      card.state = control(make("card-state"), "button", `${item.name}: hazırla`);
      onPress(card.state, () => this.prepare(card).catch((error) => this.say(error.message, true)));
      foot.appendChild(card.state);
      hit.setAttribute("draggable", "true");
      hit.addEventListener("dragstart", (event) => this.drag(card, event));
    } else foot.appendChild(make("card-state plain", "Seçili klibe"));
    foot.appendChild(star); box.appendChild(foot);
    this.cards.push(card);
    return box;
  }

  preview(card) {
    this.stopPreview();
    let frame = 0;
    const step = () => { card.strip.style.left = `${-frame * THUMB}px`; frame = (frame + 1) % catalog.frames; };
    step();
    this.playing = { card, timer: setInterval(step, 130) };
  }
  stopPreview() {
    if (!this.playing) return;
    clearInterval(this.playing.timer);
    this.playing.card.strip.style.left = `${-this.playing.card.rest * THUMB}px`;
    this.playing = null;
  }

  // -------------------------------------------------------------- files
  /** What a card would look like with the current settings; also names its file. */
  request(card) {
    if (card.tab.kind === "title") return { kind: "title", id: card.item.id, text: this.text.trim(), subtitle: this.subtitle.trim(), color: this.colour, duration: this.seconds };
    return { kind: "overlay", id: card.item.id, duration: this.effectSeconds };
  }
  /** @param {any} [size] */
  keyOf(card, size = this.size) { return JSON.stringify([this.request(card), size ? [size.width, size.height, size.fps] : null]); }

  refresh() {
    for (const card of this.cards) {
      if (!card.state) continue;
      const file = this.files.get(this.keyOf(card)), state = file ? file.state : "";
      card.state.textContent = state === "ready" ? (this.dragging ? "Sürükleyin" : "Klasörde hazır") : state === "drawing" ? `%${Math.round(file.pct || 0)}` : "Hazırla";
      card.state.className = `card-state${state ? ` ${state}` : ""}`;
      card.box.className = `card${state === "ready" && this.dragging ? " can-drag" : ""}`;
    }
  }

  async ask(cmd, args) {
    const reply = await this.bridge.local(cmd, args);
    if (!reply.ok) throw new Error(reply.error);
    return reply.result;
  }

  /** Resolves with the drawn file. The same settings are drawn once. */
  async prepare(card) {
    if (card.tab.kind === "title" && !this.text.trim()) { if (this.textField) this.textField.focus(); throw new Error("Önce yukarıya yazınızı girin."); }
    if (!this.connected) throw new Error("Claude bağlı değil. Yazı ve efektleri Claude tarafı çizer; Claude uygulamasını açın.");
    const request = this.request(card);
    this.size = await this.ask("template_target", {});
    const key = this.keyOf(card), known = this.files.get(key);
    if (known && known.state !== "failed") return known.done;
    /** @type {any} */ const file = { state: "drawing", pct: 0 };
    file.done = new Promise((resolve, reject) => { file.resolve = resolve; file.reject = reject; });
    file.done.catch(() => {}); // reported by whoever asked
    file.timer = setTimeout(() => this.settle(key, "failed", { error: "Claude tarafı yanıt vermedi. Digituva Kurgu'yu yeni kurulum paketiyle güncelleyip Claude'u yeniden açın." }), ANSWER_MS);
    this.files.set(key, file); this.refresh();
    const { width, height, fps } = this.size;
    if (!this.bridge.template({ ...request, key, width, height, fps })) this.settle(key, "failed", { error: "Claude bağlantısı koptu; birkaç saniye sonra yeniden deneyin." });
    return file.done;
  }
  /** "template" event from the Claude side. */
  onEvent(event) {
    const file = this.files.get(event.key);
    if (!file || file.state !== "drawing") return;
    clearTimeout(file.timer);
    if (event.state === "drawing") { file.pct = Number(event.pct) || 0; this.refresh(); return; }
    this.settle(event.key, event.state === "ready" && event.path ? "ready" : "failed", event);
  }
  async settle(key, state, result) {
    const file = this.files.get(key);
    if (!file || file.state !== "drawing") return;
    clearTimeout(file.timer);
    if (state !== "ready") { this.files.delete(key); this.refresh(); file.reject(new Error(result.error || "Şablon hazırlanamadı.")); return; }
    Object.assign(file, { path: result.path, name: result.name, duration: Number(result.duration) });
    // Older Premiere cannot take a drop from the panel, but its own project panel can be dragged from.
    if (!this.dragging) { try { await this.ask("import_files", { paths: [file.path], bin: BIN }); } catch (error) { this.files.delete(key); this.refresh(); file.reject(error); return; } }
    file.state = "ready"; this.refresh(); file.resolve(file);
  }
  setConnected(on) {
    this.connected = on;
    if (!on) for (const [key, file] of [...this.files]) if (file.state === "drawing") this.settle(key, "failed", { error: "Claude bağlantısı koptu; şablon yarım kaldı." });
  }

  drag(card, event) {
    const file = this.files.get(this.keyOf(card));
    if (this.dragging && file && file.state === "ready") {
      event.dataTransfer.effectAllowed = "copyMove"; event.dataTransfer.dropEffect = "copy";
      event.dataTransfer.setData("text/plain", dragPayload(file));
      return;
    }
    event.preventDefault();
    this.prepare(card).then(() => this.say(this.dragging ? `${card.item.name} hazır; şimdi zaman çizelgesine sürükleyin.` : `${card.item.name} hazır; proje panelinde Digituva Kurgu > Şablonlar klasöründen sürükleyin.`), (error) => this.say(error.message, true));
    this.say(`${card.item.name} hazırlanıyor; bitince sürükleyebilirsiniz.`);
  }

  // -------------------------------------------------------------- one click
  async add(card) {
    if (card.busy) return;
    card.busy = true;
    try {
      const text = await this.apply(card);
      this.say(text); this.report({ text, failed: false });
    } catch (error) { this.say(error.message, true); }
    card.busy = false;
  }
  async apply(card) {
    const { item, tab } = card;
    if (tab.kind === "title" || tab.kind === "overlay") {
      // The place is fixed at the click, so moving on while it is drawn is fine.
      const spot = await this.ask("template_target", {});
      const drawing = this.prepare(card);
      this.say(`${item.name} hazırlanıyor`);
      const file = await drawing;
      const done = await this.ask("insert_template", { sequence: spot.sequence, path: file.path, start: spot.playhead, duration: file.duration, name: file.name.slice(0, 60), bin: BIN });
      return `${item.name} V${done.track + 1} parçasına eklendi`;
    }
    if (tab.kind === "motion") return this.summary(item.name, await this.ask("apply_motion", { id: item.id }));
    const { items } = await this.ask("selected_clips", {});
    if (tab.kind === "look") return this.summary(item.name, await this.ask("set_color", { items: items.map(({ track, start }) => ({ track, start, params: weaken(item.params, this.strength) })) }));
    return this.summary(item.name, await this.ask("add_transitions", { items: items.map(({ track, start, end }) => ({ track, start, edge: this.edge, type: item.id, duration: Math.max(0.1, Math.min(1, (end - start) / 2)) })) }));
  }
  summary(name, reply) {
    const good = reply.results.filter((r) => r.ok), bad = reply.results.find((r) => !r.ok), warned = good.find((r) => r.warning);
    if (!good.length) throw new Error(bad ? bad.error : "Premiere işlemi uygulamadı.");
    return `${name}: ${good.length} klibe uygulandı${bad ? `, ${reply.results.length - good.length} klipte olmadı (${bad.error})` : ""}${warned ? `. ${warned.warning}` : ""}`;
  }
}

module.exports = { Library, canDrag, fileUri, dragPayload, weaken, fold, TABS };
