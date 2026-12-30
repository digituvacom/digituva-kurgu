"use strict";
// A strict in-memory `premierepro`. The surface is generated from Adobe's own
// ppro.d.ts: touching a member that is not declared there throws, wrong
// argument counts and types throw, and create...Action outside lockedAccess
// throws. Behaviour follows what was measured on real builds (see comments).
const fs = require("node:fs");
const path = require("node:path");
const ts = require("./typescript.js");

const T = 254016000000;
const source = ts.createSourceFile("p.d.ts", fs.readFileSync(path.join(__dirname, "types/premierepro.d.ts"), "utf8"), ts.ScriptTarget.Latest, true);

/** type name -> member name -> {method, min, max, async, params:string[]} */
const API = {};
const ENUMS = {};
for (const node of source.statements) {
  if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) {
    const members = (API[node.name.text] = {});
    for (const m of node.type.members) {
      if (!m.name) { members.__call = true; continue; }
      const isMethod = ts.isMethodSignature(m);
      members[m.name.getText()] = {
        method: isMethod,
        min: isMethod ? m.parameters.filter((p) => !p.questionToken).length : 0,
        max: isMethod ? m.parameters.length : 0,
        async: !!m.type && m.type.getText().startsWith("Promise<"),
        params: isMethod ? m.parameters.map((p) => (p.type ? p.type.getText() : "any")) : [],
      };
    }
  }
  if (ts.isModuleDeclaration(node) && node.name.text === "Constants") {
    for (const e of node.body.statements) if (ts.isEnumDeclaration(e)) ENUMS[e.name.text] = Object.fromEntries(e.members.map((m, i) => [m.name.getText(), i]));
  }
}

const typeOf = new WeakMap();
const rawOf = new WeakMap();
const raw = (x) => (x && rawOf.get(x)) || x;
const pass = new Set(["then", "toJSON", "constructor", "inspect", "nodeType", "asymmetricMatch", "prototype", "name", "length"]);
const HOST_TYPES = new Set(Object.keys(API));

function createPremiere(options = {}) {
  const opt = { overwriteCreatesTracks: true, insertCreatesTracks: true, floorMarks: false, positionInPixels: false, crossTrackRippleBlocks: true, readMarksAt: "execute", razor: false, legacy: process.env.PPRO_LEGACY === "1", ...options };
  // legacy = Premiere 25.6: members that arrived later simply do not exist.
  const without = (api, ...names) => {
    if (!opt.legacy) return api;
    const old = new Proxy(api, { get: (o, k) => (names.includes(/** @type {any} */ (k)) ? undefined : Reflect.get(o, k)) });
    typeOf.set(old, typeOf.get(api)); rawOf.set(old, rawOf.get(api));
    return old;
  };
  let lockDepth = 0;
  const log = []; // undo labels
  const calls = new Set();

  function wrap(type, target) {
    const members = API[type];
    if (!members) throw new Error(`mock: unknown type ${type}`);
    const cache = new Map();
    const proxy = new Proxy(target, {
      has(_, key) { return key in members || (opt.razor && type === "SequenceEditor" && key === "createRazorTrackAction"); },
      set(_, key, value) {
        if (!(key in members)) throw new Error(`NOT IN ppro.d.ts: ${type}.${String(key)} (set)`);
        target[key] = value; return true;
      },
      get(_, key) {
        if (typeof key === "symbol") return target[key];
        const spec = members[key] || (opt.razor && key === "createRazorTrackAction" && { method: true, min: 5, max: 5, params: [] });
        if (!spec) { if (pass.has(key)) return target[key]; throw new Error(`NOT IN ppro.d.ts: ${type}.${key}`); }
        const value = target[key];
        if (value === undefined && !(key in target)) throw new Error(`mock: ${type}.${key} is not modelled`);
        if (!spec.method) return value;
        if (!cache.has(key)) cache.set(key, (...args) => {
          const name = `${type}.${key}`;
          calls.add(name);
          if (args.length < spec.min || args.length > spec.max) throw new Error(`${name}: ${args.length} arguments, expected ${spec.min}-${spec.max}`);
          args.forEach((arg, i) => checkArg(name, spec.params[i], arg));
          if (/^create.*Action$/.test(key) && !lockDepth) throw new Error(`${name} outside lockedAccess`);
          // Premiere 26.3-27.0: the native half of an object is gone and the constructor throws.
          if (opt.lose && /^create(.*Action|Keyframe)$/.test(key) && opt.lose(name)) throw new Error("The script object is no longer valid.");
          if (!spec.async) return value.apply(target, args);
          return new Promise((resolve, reject) => { try { resolve(value.apply(target, args)); } catch (e) { reject(e); } });
        });
        return cache.get(key);
      },
    });
    typeOf.set(proxy, type); rawOf.set(proxy, target);
    return proxy;
  }
  function checkArg(name, declared, arg) {
    if (!declared || arg === undefined) return;
    const wanted = declared.split("|").map((s) => s.trim()).filter((s) => HOST_TYPES.has(s));
    const got = arg && typeof arg === "object" ? typeOf.get(arg) : null;
    if (wanted.length && !/string|number|boolean/.test(declared) && !wanted.includes(got)) throw new Error(`${name}: expected ${declared}, got ${got || typeof arg}`);
    if (declared === "number" && (typeof arg !== "number" || !Number.isFinite(arg))) throw new Error(`${name}: expected number, got ${arg}`);
    if (declared === "boolean" && typeof arg !== "boolean") throw new Error(`${name}: expected boolean, got ${arg}`);
    if (declared === "string" && typeof arg !== "string") throw new Error(`${name}: expected string, got ${arg}`);
    if (declared === "string[]" && !(Array.isArray(arg) && arg.every((a) => typeof a === "string"))) throw new Error(`${name}: expected string[]`);
  }
  const statics = (type, target, call) => {
    const inner = wrap(type, target);
    return new Proxy(function () {}, {
      get: (_, key) => inner[key], has: (_, key) => key in inner,
      apply: (_, __, args) => { if (!call) throw new Error(`${type} is not callable`); return call(...args); },
      construct: (_, args) => { if (!call) throw new Error(`${type} is not a constructor`); return call(...args); },
    });
  };

  // -------------------------------------------------------------- values
  const tick = (n) => {
    if (!Number.isFinite(n)) throw new Error("bad tick");
    const time = wrap("TickTime", { ticks: String(Math.round(n)), ticksNumber: Math.round(n), seconds: n / T });
    return time;
  };
  const t = (time) => Number(raw(time).ticks);
  const actions = new WeakMap();
  const action = (run) => { const a = wrap("Action", {}); actions.set(a, run); return a; };
  const guid = (text) => wrap("Guid", { toString: () => text });
  let ids = 0;

  // -------------------------------------------------------------- components
  function param(name, value, kind) {
    const p = { name, value, kind, varying: false, keys: [] };
    const readable = (v) => (kind === "point" ? [raw(v).x, raw(v).y] : v);
    const keyframe = (v, at = 0) => wrap("Keyframe", { value: { value: readable(v) }, position: tick(at), rawValue: v });
    p.api = wrap("ComponentParam", {
      displayName: name,
      isTimeVarying: () => p.varying,
      areKeyframesSupported: () => true,
      createKeyframe(v) {
        const ok = kind === "point" ? typeOf.get(v) === "PointF" : kind === "group" ? false : typeof v === typeof p.value;
        if (!ok) throw new Error(`createKeyframe: wrong value for ${name}`);
        return keyframe(v);
      },
      createSetValueAction: (k) => action(() => { if (p.varying) throw new Error(`${name} is time varying`); p.value = raw(k).rawValue; }),
      // Pessimistic: switching animation on leaves a stray key at time 0.
      createSetTimeVaryingAction: (on) => action(() => { p.varying = on; p.keys = on ? [{ at: 0, v: p.value }] : []; }),
      createAddKeyframeAction: (k) => { const at = t(raw(k).position), v = raw(k).rawValue; return action(() => { if (!p.varying) throw new Error("not time varying"); p.keys = p.keys.filter((x) => x.at !== at).concat({ at, v }).sort((a, b) => a.at - b.at); }); },
      createRemoveKeyframeAction: (time) => action(() => { p.keys = p.keys.filter((x) => x.at !== t(time)); }),
      getKeyframeListAsTickTimes: () => p.keys.map((x) => tick(x.at)),
      getStartValue: () => keyframe(p.varying && p.keys.length ? p.keys[0].v : p.value),
    });
    return p;
  }
  function component(matchName, displayName, params) {
    const c = { matchName, displayName, params };
    c.api = wrap("Component", { getMatchName: () => matchName, getDisplayName: () => displayName, getParamCount: () => params.length, getParam: (i = 0) => params[i].api });
    return c;
  }
  const point = (x = 0, y = 0) => wrap("PointF", { x, y, distanceTo: () => 0 });
  const lumetri = () => component("AE.ADBE Lumetri", "Lumetri Color", (opt.lumetriNames || LUMETRI_EN).map((n) => param(n, /^(Basic|Creative|Curves|HSL)/.test(n) ? 0 : 100, "number")));
  const intrinsicVideo = () => [
    component("AE.ADBE Opacity", "Opacity", [param("Opacity", 100), param("Blend Mode", 18)]),
    component("AE.ADBE Motion", "Motion", [param("Position", opt.positionInPixels ? point(960, 540) : point(0.5, 0.5), "point"), param("Scale", 100), param("Scale Width", 100), param("Uniform Scale", true), param("Rotation", 0), param("Anchor Point", point(0.5, 0.5), "point")]),
  ];
  const intrinsicAudio = () => [component("Internal Volume Stereo", "Volume", [param("Bypass", false), param("Level", opt.levelValue ?? 0.17782794)])];

  function chain(item) {
    const append = (c, at) => action(() => { if (item.components.includes(c)) throw new Error("component used twice"); item.components.splice(at ?? item.components.length, 0, c); });
    return wrap(item.kind === "video" ? "VideoComponentChain" : "AudioComponentChain", {
      getComponentCount: () => item.components.length,
      getComponentAtIndex: (i) => item.components[i].api,
      createAppendComponentAction: (c) => append(raw(c).component),
      createInsertComponentAction: (c, at) => append(raw(c).component, at),
      createRemoveComponentAction: (c) => action(() => { item.components = item.components.filter((x) => x.api !== c); }),
    });
  }

  // -------------------------------------------------------------- project items
  function folder(name, type, parent) {
    const f = { name, type, parent, children: [], id: String(++ids) };
    const base = { name, type, createSetNameAction: () => action(() => {}), getProject: () => project.api, createSetColorLabelAction: () => action(() => {}), getColorLabelIndex: () => 0 };
    f.asItem = wrap("ProjectItem", { ...base, getId: () => f.id, getParentBin: () => parent.api });
    f.api = wrap("FolderItem", {
      ...base,
      getItems: () => f.children.map((c) => c.asItem),
      createBinAction: (n) => action(() => { f.children.push(folder(n, TYPE.BIN, f)); }),
      createSmartBinAction: () => { throw new Error("unused"); },
      createMoveItemAction: () => { throw new Error("unused"); }, createRemoveItemAction: () => { throw new Error("must not delete media"); },
      createRenameBinAction: () => { throw new Error("unused"); },
    });
    link(f.asItem, f); link(f.api, f);
    return f;
  }
  const owners = new WeakMap();
  const link = (api, model) => owners.set(api, model);
  const TYPE = { ROOT: ENUMS.ProjectItemType.ROOT, BIN: ENUMS.ProjectItemType.BIN, CLIP: ENUMS.ProjectItemType.CLIP };

  function media(m, parent) {
    const c = { ...m, id: String(++ids), type: TYPE.CLIP, parent };
    c.start = Math.round((m.startSeconds || 0) * T); c.length = Math.round(m.duration * T);
    c.fps = m.fps ?? 25; c.absolute = !!m.absoluteMarks;
    const base = c.absolute ? c.start : 0;
    c.marks = m.marks ? [m.marks[0] * T, m.marks[1] * T] : null;
    c.read = () => c.marks || [base, base + c.length];
    const set = (a, b) => {
      if (opt.floorMarks) { const f = T / c.fps; const down = (x) => (Math.abs(x / f - Math.round(x / f)) < 1e-6 ? x - f : Math.floor(x / f) * f); a = Math.max(base, down(a)); b = down(b); }
      if (b <= a) throw new Error("bad marks");
      c.marks = [a, b];
    };
    c.asItem = wrap("ProjectItem", { name: m.name, type: TYPE.CLIP, getId: () => c.id, getParentBin: () => parent.api, getProject: () => project.api, createSetNameAction: () => { throw new Error("must not rename media"); }, createSetColorLabelAction: () => action(() => {}), getColorLabelIndex: () => 0 });
    c.api = wrap("ClipProjectItem", {
      name: m.name, type: TYPE.CLIP,
      isSequence: () => false, getMediaFilePath: () => m.path, isOffline: () => false,
      getInPoint: () => tick(c.read()[0]), getOutPoint: () => tick(c.read()[1]),
      createSetInOutPointsAction: (a, b) => { const x = t(a), y = t(b); return action(() => set(x, y)); },
      createClearInOutPointsAction: () => action(() => { c.marks = null; }),
      getMedia: () => (opt.legacy ? { start: Promise.resolve(tick(c.start)), duration: Promise.resolve(tick(c.length)) } : wrap("Media", { getStart: () => tick(c.start), getDuration: () => tick(c.length) })),
      getFootageInterpretation: () => wrap("FootageInterpretation", { getFrameRate: () => (c.video ? c.fps : 0) }),
    });
    link(c.asItem, c); link(c.api, c);
    return c;
  }

  // -------------------------------------------------------------- sequences
  function trackItem(seq, kind, track, m, start, end, inPoint, linkId) {
    const it = { kind, seq, track, media: m, start, end, in: inPoint, out: inPoint + end - start, name: m.name, speed: 1, link: linkId, components: kind === "video" ? intrinsicVideo() : intrinsicAudio() };
    it.api = trackItemApi(it);
    return it;
  }
  function trackItemApi(it) {
    const get = (key) => () => tick(it[key]);
    const change = (fn) => (time) => { const value = t(time); return action(() => fn(value)); };
    // Start/end and in/out are all edge trims: source and timeline move together (26.0-26.5).
    const head = (d) => { it.start += d; it.in += d; }, tail = (d) => { it.end += d; it.out += d; };
    const target = {
      getStartTime: get("start"), getEndTime: get("end"), getInPoint: get("in"), getOutPoint: get("out"), getDuration: () => tick(it.end - it.start),
      getName: () => it.name, getSpeed: () => it.speed, isSpeedReversed: () => 0, getProjectItem: () => it.media.asItem, getComponentChain: () => chain(it),
      getIsSelected: () => !!it.selected, getTrackIndex: () => it.track.items && it.seq[it.kind].indexOf(it.track), isDisabled: () => false,
      createSetStartAction: change((v) => head(v - it.start)), createSetInPointAction: change((v) => head(v - it.in)),
      createSetEndAction: change((v) => tail(v - it.end)), createSetOutPointAction: change((v) => tail(v - it.out)),
      createMoveAction: change((d) => { it.start += d; it.end += d; }),
      createSetNameAction: (n) => action(() => { it.name = n; }),
    };
    if (it.kind === "video") {
      target.createAddVideoTransitionAction = (tr, o) => action(() => {
        const d = t(raw(o).duration), at = raw(o).applyToStart ? it.start : it.end;
        if (opt.rejectTransitions) return;
        it.track.transitions.push({ start: at - d / 2, end: at + d / 2, matchName: raw(tr).matchName });
      });
      target.createRemoveVideoTransitionAction = () => action(() => { it.track.transitions = []; });
    }
    const api = wrap(it.kind === "video" ? "VideoClipTrackItem" : "AudioClipTrackItem", target);
    link(api, it);
    return api;
  }
  const newTrack = (seq, kind) => {
    const track = { kind, items: [], transitions: [], muted: false };
    track.api = wrap(kind === "video" ? "VideoTrack" : "AudioTrack", {
      id: ++ids, name: kind, getIndex: () => seq[kind].indexOf(track), isMuted: () => track.muted, setMute: (m) => { track.muted = m; return true; },
      getTrackItems(type) {
        if (type === ENUMS.TrackItemType.CLIP) return track.items.map((i) => i.api);
        if (type === ENUMS.TrackItemType.TRANSITION) return track.transitions.map((x) => opt.nullTransitions ? null : wrap("VideoClipTrackItem", { getStartTime: () => tick(x.start), getEndTime: () => tick(x.end) }));
        throw new Error("bad TrackItemType");
      },
    });
    return track;
  };
  function clear(track, from, to) {
    const kept = [];
    for (const it of track.items) {
      if (it.end <= from || it.start >= to) { kept.push(it); continue; }
      if (it.start < from) { const left = trackItem(it.seq, it.kind, track, it.media, it.start, from, it.in, it.link); kept.push(left); }
      if (it.end > to) { const right = trackItem(it.seq, it.kind, track, it.media, to, it.end, it.in + to - it.start, it.link); kept.push(right); }
    }
    track.items = kept;
  }
  function sequence(name, fps, width, height) {
    const seq = { name, tpf: T / fps, width, height, video: [], audio: [], markers: [], playhead: 0, id: `seq-${++ids}`, settings: null };
    for (let i = 0; i < 3; i++) { seq.video.push(newTrack(seq, "video")); seq.audio.push(newTrack(seq, "audio")); }
    const lane = (kind, index, mayCreate) => {
      if (index < seq[kind].length) return seq[kind][index];
      if (mayCreate) { const n = newTrack(seq, kind); seq[kind].push(n); return n; }
      return seq[kind][seq[kind].length - 1];
    };
    const place = (item, time, v, a, mayCreate, isInsert) => {
      const m = owners.get(item), at = t(time);
      let marks = m.read();
      return action(() => {
        if (opt.readMarksAt === "execute") marks = m.read();
        const base = m.absolute ? m.start : 0, length = Math.round((marks[1] - marks[0]) / seq.tpf) * seq.tpf, inPoint = marks[0] - base, linkId = ++ids;
        if (isInsert && [...seq.video, ...seq.audio].some((x) => x.items.some((i) => i.end > at))) throw new Error("insert would push clips");
        // Pessimistic: an index for a missing stream still wipes that range (seen in CEP).
        if (m.video) { const l = lane("video", v, mayCreate); clear(l, at, at + length); l.items.push(trackItem(seq, "video", l, m, at, at + length, inPoint, linkId)); } else if (v < seq.video.length) clear(seq.video[v], at, at + length);
        for (let ch = 0; ch < (m.audio || 0); ch++) { const l = lane("audio", a + ch, mayCreate); clear(l, at, at + length); l.items.push(trackItem(seq, "audio", l, m, at, at + length, inPoint, linkId)); }
        if (!m.audio && a < seq.audio.length) clear(seq.audio[a], at, at + length);
      });
    };
    seq.editor = wrap("SequenceEditor", {
      createOverwriteItemAction: (i, time, v, a) => place(i, time, v, a, opt.overwriteCreatesTracks, false),
      createInsertProjectItemAction: (i, time, v, a) => place(i, time, v, a, opt.insertCreatesTracks, true),
      createCloneTrackItemAction: (api, offset, v, a) => {
        const it = owners.get(api), d = t(offset);
        return action(() => {
          const l = seq[it.kind][seq[it.kind].indexOf(it.track) + (it.kind === "video" ? v : a)];
          clear(l, it.start + d, it.end + d);
          const copy = trackItem(seq, it.kind, l, it.media, it.start + d, it.end + d, it.in, 0);
          copy.components = it.components; copy.name = it.name;
          l.items.push(copy);
        });
      },
      createRemoveItemsAction: (selection, ripple) => {
        const sel = raw(selection);
        if (!sel.open) throw new Error("selection used outside its callback");
        const gone = sel.items.slice();
        return action(() => {
          for (const it of gone) {
            it.track.items = it.track.items.filter((x) => x !== it);
            if (!ripple) continue;
            const others = [...seq.video, ...seq.audio].filter((x) => x !== it.track);
            const blocked = opt.crossTrackRippleBlocks && others.some((x) => x.items.some((y) => !gone.includes(y) && y.start < it.end && y.end > it.start));
            if (!blocked) for (const x of it.track.items) if (x.start >= it.end) { x.start -= it.end - it.start; x.end -= it.end - it.start; }
          }
        });
      },
      createRazorTrackAction: (type, index, time) => action(() => {
        const l = (type === ENUMS.MediaType.VIDEO ? seq.video : seq.audio)[index], at = t(time);
        const it = l.items.find((x) => x.start < at && x.end > at);
        if (!it) return;
        const right = trackItem(seq, it.kind, l, it.media, at, it.end, it.in + at - it.start, it.link);
        it.end = at; it.out = it.in + at - it.start; l.items.push(right);
      }),
    });
    const settings = () => {
      const s = { rate: rate(T / seq.tpf), rect: rect(seq.width, seq.height) };
      const api = wrap("SequenceSettings", { getVideoFrameRate: () => s.rate, setVideoFrameRate: (r) => { s.rate = r; return true; }, getVideoFrameRect: () => s.rect, setVideoFrameRect: (r) => { s.rect = r; return true; } });
      raw(api).s = s; return api;
    };
    const markersApi = wrap("Markers", {
      getMarkers: () => seq.markers.map((m) => m.api),
      createAddMarkerAction: (n, type, start, duration, comments) => {
        const at = t(start), d = t(duration);
        return action(() => {
          const m = { name: n, start: at, duration: d, comments, color: 0, id: String(++ids) };
          m.api = wrap("Marker", { guid: guid(m.id), getName: () => m.name, getStart: () => tick(m.start), getDuration: () => tick(m.duration), getComments: () => m.comments, getColorIndex: () => m.color, createSetColorByIndexAction: (i) => action(() => { m.color = i; }) });
          m.api = without(m.api, "guid"); link(m.api, m); seq.markers.push(m);
        });
      },
      createRemoveMarkerAction: (api) => action(() => { seq.markers = seq.markers.filter((m) => m.api !== api); }),
    });
    seq.markersApi = markersApi;
    seq.api = wrap("Sequence", {
      name, guid: guid(seq.id),
      getTimebase: () => String(Math.round(seq.tpf)), getSettings: settings,
      createSetSettingsAction: (api) => action(() => { const { s } = raw(api); if (opt.ignoreSettings) return; seq.tpf = Math.round(T / raw(s.rate).value); seq.width = raw(s.rect).width; seq.height = raw(s.rect).height; }),
      getFrameSize: () => rect(seq.width, seq.height),
      getVideoTrackCount: () => seq.video.length, getAudioTrackCount: () => seq.audio.length,
      getVideoTrack: (i) => seq.video[i].api, getAudioTrack: (i) => seq.audio[i].api,
      getEndTime: () => tick(Math.max(0, ...[...seq.video, ...seq.audio].flatMap((x) => x.items.map((i) => i.end)))),
      getSelection: () => { if (opt.noSelectionApi) throw new Error('no selection'); return wrap("TrackItemSelection", { getTrackItems: () => [...seq.video, ...seq.audio].flatMap((x) => x.items).filter((i) => i.selected).map((i) => i.api) }); },
      getPlayerPosition: () => tick(seq.playhead), setPlayerPosition: (time) => { seq.playhead = t(time); return true; },
    });
    link(seq.api, seq);
    return seq;
  }
  const rate = (value) => wrap("FrameRate", { value, ticksPerFrame: Math.round(T / value), equals: () => false });
  const rect = (width = 0, height = 0) => wrap("RectF", { width, height });

  // -------------------------------------------------------------- project
  const project = { sequences: [], active: null, saved: 0, root: null };
  const checkOverlaps = () => {
    for (const s of project.sequences) for (const track of [...s.video, ...s.audio]) {
      const items = track.items.slice().sort((a, b) => a.start - b.start);
      items.forEach((it, i) => {
        if (it.end <= it.start || it.in < -1) throw new Error(`invalid item ${it.name} ${it.start}-${it.end} in ${it.in}`);
        if (i && it.start < items[i - 1].end - 1) throw new Error(`OVERLAPPING ITEMS (crashes Premiere): ${it.name}`);
      });
    }
  };
  project.disk = new Map();
  project.api = wrap("Project", {
    name: "Düğün.prproj", path: "C:\\Projeler\\Düğün.prproj", guid: guid("project"),
    lockedAccess(fn) { lockDepth++; try { fn(); } finally { lockDepth--; } },
    executeTransaction(fn, label) {
      if (!lockDepth) throw new Error("executeTransaction outside lockedAccess");
      const runs = [];
      fn(wrap("CompoundAction", { empty: false, addAction(a) { if (!actions.has(a)) throw new Error("addAction: not an action"); runs.push(actions.get(a)); actions.delete(a); return true; } }));
      if (!runs.length) return false;
      runs.forEach((run) => run()); checkOverlaps(); log.push(label);
      return true;
    },
    getActiveSequence: () => (project.active ? project.active.api : null),
    getSequences: () => project.sequences.map((s) => s.api),
    setActiveSequence: (s) => { project.active = owners.get(s); return true; },
    createSequence(name) { const s = sequence(name, 25, 1920, 1080); project.sequences.push(s); return s.api; },
    createSequenceFromMedia(name, clips) {
      const m = owners.get(clips[0]); const s = sequence(name, m.fps, m.width || 1920, m.height || 1080);
      s.video[0].items.push(trackItem(s, "video", s.video[0], m, 0, m.length, 0, 1));
      if (m.audio) s.audio[0].items.push(trackItem(s, "audio", s.audio[0], m, 0, m.length, 0, 1));
      project.sequences.push(s); return s.api;
    },
    getRootItem: () => project.root.api,
    importFiles(paths, _, bin) {
      const target = bin ? owners.get(bin) : project.root;
      if (paths.some((p) => !project.disk.has(p))) return false; // one bad file drops the batch
      for (const p of paths) target.children.push(media({ name: p.split(/[\\/]/).pop(), path: p, ...project.disk.get(p) }, target));
      return true;
    },
    save() { project.saved++; return true; },
  });
  project.root = folder("Root", TYPE.ROOT, null);

  const frames = [];
  const manager = without(wrap("EncoderManager", { isAMEInstalled: opt.ame !== false, exportSequence: (...a) => { frames.push(a); return true; }, startBatchEncode: () => true }), "startBatchEncode");
  const filter = (type, make) => { const f = wrap(type, {}); raw(f).component = make; return f; };
  const constants = {};
  for (const [name, values] of Object.entries(ENUMS)) {
    constants[name] = new Proxy(values, { get(_, key) { if (typeof key === "string" && !(key in values)) throw new Error(`NOT IN ppro.d.ts: Constants.${name}.${key}`); return values[key]; } });
  }
  const modules = {
    Project: statics("ProjectStatic", { getActiveProject: () => (opt.noProject ? null : project.api) }),
    ProjectItem: statics("ProjectItemStatic", { TYPE_BIN: TYPE.BIN, TYPE_ROOT: TYPE.ROOT, TYPE_CLIP: TYPE.CLIP, cast: (x) => owners.get(x).asItem }),
    FolderItem: statics("FolderItemStatic", { cast: (x) => owners.get(x).api }),
    ClipProjectItem: statics("ClipProjectItemStatic", { cast: (x) => { const o = owners.get(x); if (!o || o.children) throw new Error("not a clip"); return o.api; } }),
    TickTime: statics("TickTimeStatic", { createWithTicks: (s) => { if (!/^-?\d+$/.test(s)) throw new Error(`bad ticks ${s}`); return tick(Number(s)); }, createWithSeconds: (s) => tick(s * T), TIME_ZERO: tick(0) }),
    FrameRate: statics("FrameRateStatic", { createWithValue: rate }),
    RectF: statics("RectFStatic", {}, () => rect()),
    PointF: statics("PointFStatic", {}, point),
    Color: statics("ColorStatic", {}, (red, green, blue, alpha) => wrap("Color", { red, green, blue, alpha })),
    SequenceEditor: statics("SequenceEditorStatic", { getEditor: (s) => owners.get(s).editor }),
    TrackItemSelection: statics("TrackItemSelectionStatic", {
      createEmptySelection(fn) {
        const s = { items: [], open: true, addItem(i) { s.items.push(owners.get(i)); return true; } };
        fn(wrap("TrackItemSelection", s)); s.open = false; return true;
      },
    }),
    TransitionFactory: statics("TransitionFactoryStatic", {
      getVideoTransitionMatchNames: () => ["AE.ADBE Additive Dissolve", "AE.ADBE Cross Dissolve New", "ADBE Film Dissolve", "ADBE Dip To Black", "ADBE Dip To White", "AE.ADBE Morph Cut", "AE.AE_Impact_Glitch"],
      createVideoTransition: (matchName) => { const x = wrap("VideoTransition", {}); raw(x).matchName = matchName; return x; },
    }),
    AddTransitionOptions: statics("AddTransitionOptionsStatic", {}, () => {
      const o = { duration: tick(0), applyToStart: true };
      const api = wrap("AddTransitionOptions", o);
      o.setApplyToStart = (v) => { o.applyToStart = v; return api; }; o.setDuration = (v) => { o.duration = v; return api; };
      return api;
    }),
    VideoFilterFactory: statics("VideoFilterFactoryStatic", {
      getMatchNames: () => ["AE.ADBE Lumetri", "PR.ADBE Gamma Correction", ...Object.keys(EFFECTS)].filter((n) => !(opt.withoutEffects || []).includes(n)),
      createComponent: (n) => filter("VideoFilterComponent", n === "AE.ADBE Lumetri" ? lumetri() : EFFECTS[n] ? component(n, n, EFFECTS[n].map(([name, value]) => (Array.isArray(value) ? param((opt.rename || {})[name] || name, point(...value), "point") : param((opt.rename || {})[name] || name, value)))) : component(n, "Gamma", [param("Gamma", 10), param("Same", 1), param("Same", 2)])),
    }),
    AudioFilterFactory: statics("AudioFilterFactoryStatic", { getDisplayNames: () => ["DeNoise"], createComponentByDisplayName: (n) => filter("AudioFilterComponent", component("denoise", n, [param("Amount", 0.5)])) }),
    Markers: statics("MarkersStatic", { getMarkers: (s) => owners.get(s).markersApi }),
    Marker: statics("MarkerStatic", { MARKER_TYPE_COMMENT: "Comment" }),
    EncoderManager: statics("EncoderManagerStatic", { getManager: () => manager }),
    Exporter: statics("ExporterStatic", { exportSequenceFrame: (_, time, file, dir, w, h) => { frames.push([t(time), file, dir, w, h]); if (opt.onFrame) opt.onFrame(dir + file); return true; } }),
    Constants: constants,
  };
  const ppro = new Proxy(modules, { get(_, key) {
    if (typeof key !== "string" || pass.has(key)) return modules[key];
    const declared = source.text.includes(`\n  ${key}: `);
    if (!declared || !(key in modules)) throw new Error(`NOT IN ppro.d.ts or mock: premierepro.${key}`);
    return modules[key];
  } });
  return {
    ppro, project, log, calls, frames, opt, T,
    addMedia(m, bin = project.root) { const c = media(m, bin); bin.children.push(c); return c; },
    addSequence(name, fps = 25) { const s = sequence(name, fps, 1920, 1080); project.sequences.push(s); project.active = s; return s; },
    put(seq, kind, track, m, start, end, inPoint = 0, linkId = 0) { const it = trackItem(seq, kind, seq[kind][track], m, start * T, end * T, inPoint * T, linkId); seq[kind][track].items.push(it); return it; },
  };
}

// Parameters in Effect Controls order (English), first ones only where the rest is never touched.
const EFFECTS = {
  "AE.ADBE Gaussian Blur 2": [["Blurriness", 0], ["Blur Dimensions", 0], ["Repeat Edge Pixels", false]], "AE.ADBE Motion Blur": [["Direction", 0], ["Blur Length", 0]],
  "AE.ADBE Tint": [["Map Black To", 0], ["Map White To", 0], ["Amount to Tint", 100]], "AE.ADBE Noise2": [["Amount of Noise", 0], ["Use Color Noise", true], ["Clip Result Values", true]],
  "AE.ADBE Posterize Time": [["Frame Rate", 24]], "AE.ADBE Lens Flare": [["Flare Center", [0.4, 0.3]], ["Flare Brightness", 100], ["Lens Type", 0], ["Blend With Original", 0]], "AE.ADBE Black & White": [], "AE.ADBE Invert": [["Channel", 0], ["Blend With Original", 0]],
  "AE.ADBE Posterize": [["Level", 7]], "AE.ADBE AECrop": [["Left", 0], ["Top", 0], ["Right", 0], ["Bottom", 0], ["Zoom", false], ["Edge Feather", 0]], "AE.ADBE Unsharp Mask": [["Amount", 50], ["Radius", 1], ["Threshold", 0]],
  "AE.ADBE Mosaic": [["Horizontal Blocks", 10], ["Vertical Blocks", 10], ["Sharp Colors", false]], "AE.ADBE Wave Warp": [["Wave Type", 0], ["Wave Height", 10], ["Wave Width", 40], ["Direction", 90], ["Wave Speed", 1]], "AE.ADBE Twirl": [["Angle", 0], ["Twirl Radius", 30], ["Twirl Center", [0.5, 0.5]]],
  "AE.ADBE Replicate": [["Count", 2]], "AE.ADBE Find Edges": [["Invert", false], ["Blend With Original", 0]], "AE.ADBE Horizontal Flip": [],
  "AE.ADBE Vertical Flip": [],
  "AE.Impact_Directional_Blur_FX": [["Error occurred", false], ["", false], ["Angle", 0], ["Amount", 35]], "AE.Impact_Flare_FX": [...Array.from({ length: 10 }, (_, i) => [`p${i}`, 0]), ["Position", [0.3, 0.3]]], "AE.Impact_Volumetric_Rays_FX": [["Error occurred", false], ["", false], ["Intensity", 60]],
  ...Object.fromEntries(["Light_Leaks", "Wonder_Glow", "Glint", "Edge_Glow", "Bokeh_Blur", "Radial_Blur", "Gradient_Tint", "RGB_Split", "Camera_Shake", "Vignette", "Echo_Glow"].map((n) => [`AE.Impact_${n}_FX`, []])),
};
const LUMETRI_EN = ["Basic Correction", "Input LUT", "Temperature", "Tint", "Saturation", "Exposure", "Contrast", "Highlights", "Shadows", "Whites", "Blacks",
  "Creative", "Look", "Intensity", "Faded Film", "Sharpen", "Vibrance", "Saturation", "Tint Balance", "Curves", "HDR White", "HSL Secondary", "Temperature", "Tint", "Contrast", "Sharpen", "Saturation"];

module.exports = { createPremiere, API, LUMETRI_EN, T };
