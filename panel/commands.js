"use strict";
// Every bridge command. Times are seconds, tracks are 0-based.
// Handlers throw CommandError (Turkish message + code) or return a result;
// per-item problems are reported inside the result with ok:false.
const H = require("./host.js");
const N = require("./names.js");
const { createSequence, placeClips, STILL } = require("./place.js");
const { motionFrames } = require("./motions.js");
const { fxLayers } = require("./fx.js");
const { ppro, fail, tickTime, toSeconds, ticksOf, secondsToTicks } = H;

const VERSION = "1.5.0";
const LUMETRI_MATCH = "AE.ADBE Lumetri";
const MARKER_TAG = "#DigituvaKurgu";
const TEMPLATE_BIN = "Digituva Kurgu/Şablonlar";
const MAX_DB = 15;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `work` for each item; a failure is written to that item's result only. */
async function each(items, name, start, work) {
  const results = [];
  for (const raw of H.list(items, name)) {
    const item = raw || {};
    /** @type {any} */ const result = { ...start(item), ok: false };
    results.push(result);
    try { await work(item, result); } catch (error) { reject(result, error); }
  }
  return results;
}
function reject(result, error) {
  result.ok = false;
  result.error = H.messageOf(error);
  result.code = (error && error.code) || "PREMIERE_ERROR";
}
/** Moves per-job commit errors onto their results. */
function settle(jobs) { for (const job of jobs) if (job.error) reject(job.result, job.error); }

// ---------------------------------------------------------------- info
async function ping() {
  const project = await ppro.Project.getActiveProject();
  const sequence = project ? await project.getActiveSequence() : null;
  return { version: VERSION, host: hostInfo().version, projectName: project ? project.name : null, sequenceName: sequence ? sequence.name : null };
}

function hostInfo() {
  try {
    /** @type {any} */ const uxp = require("uxp");
    return { version: String(uxp.host.version), build: uxp.host.buildNumber || null, locale: uxp.host.uiLocale || null };
  } catch (_) { return { version: "?", build: null, locale: null }; }
}

async function projectInfo() {
  const project = await H.getProject();
  const active = await project.getActiveSequence();
  const activeId = active ? H.guidText(active) : null;
  const items = (await H.listProjectItems(project)).filter((i) => !i.isSequence).map(({ id, name, path, bin }) => ({ id, name, path, bin }));
  const sequences = Array.from((await project.getSequences()) || []).map((s) => ({ name: s.name, id: H.guidText(s), active: H.guidText(s) === activeId }));
  return { name: project.name, path: project.path, items, sequences };
}

async function importFiles(args) {
  const paths = H.list(args.paths, "paths").map((p) => H.str(p, "paths"));
  const project = await H.getProject();
  const index = async () => {
    const map = new Map();
    for (const item of await H.listProjectItems(project)) if (item.path && !map.has(H.normPath(item.path))) map.set(H.normPath(item.path), item.id);
    return map;
  };
  let known = await index();
  const already = new Set(paths.filter((p) => known.has(H.normPath(p))));
  const missing = [...new Map(paths.filter((p) => !already.has(p)).map((p) => [H.normPath(p), p])).values()];
  const reasons = new Map();
  if (missing.length) {
    const bin = args.bin ? H.asProjectItem(await H.ensureBin(project, args.bin)) : undefined;
    const run = async (files) => {
      try { return await project.importFiles(files, true, bin, false); } catch (error) { for (const f of files) reasons.set(f, H.messageOf(error)); return false; }
    };
    await run(missing);
    known = await index();
    // One unreadable file can make Premiere drop a whole batch.
    const left = missing.filter((p) => !known.has(H.normPath(p)));
    if (left.length && missing.length > 1) {
      for (const path of left) { reasons.delete(path); await run([path]); }
      known = await index();
    }
  }
  const failed = missing.filter((p) => !known.has(H.normPath(p)))
    .map((path) => ({ path, error: reasons.get(path) || "Premiere bu dosyayı içe aktarmadı (dosya yok ya da biçimi desteklenmiyor)." }));
  if (failed.length === paths.length) fail("IMPORT_FAILED", `Hiçbir dosya içe aktarılamadı. ${failed[0].error}`);
  return {
    items: paths.filter((p) => known.has(H.normPath(p))).map((path) => ({ path, id: known.get(H.normPath(path)), existed: already.has(path) })),
    failed,
  };
}

async function timelineInfo(args) {
  const timeline = await H.openTimeline(args);
  const read = async (kind) => {
    const out = [];
    const total = await timeline.count(kind);
    for (let i = 0; i < total; i++) {
      const items = [];
      for (const e of await timeline.items(kind, i)) {
        items.push({
          index: e.index, name: await e.item.getName(), path: await H.mediaPathOf(e.item), start: toSeconds(e.start), end: toSeconds(e.end),
          in: toSeconds(ticksOf(await e.item.getInPoint())), out: toSeconds(ticksOf(await e.item.getOutPoint())),
        });
      }
      out.push({ track: i, muted: !!(await (await timeline.track(kind, i)).isMuted()), items });
    }
    return out;
  };
  const size = await timeline.sequence.getFrameSize();
  return {
    id: H.guidText(timeline.sequence), name: timeline.sequence.name, width: size.width, height: size.height,
    fps: Math.round((H.TICKS_PER_SECOND / timeline.tpf) * 1000) / 1000,
    duration: toSeconds(ticksOf(await timeline.sequence.getEndTime())),
    video: await read("video"), audio: await read("audio"),
  };
}

// ---------------------------------------------------------------- parameters
/** Points and colours travel as plain data and become Premiere objects only when written. */
function native(value) {
  if (Array.isArray(value)) return new ppro.PointF(value[0], value[1]);
  if (value && typeof value === "object") return new ppro.Color(value.red, value.green, value.blue, value.alpha == null ? 1 : value.alpha);
  return value;
}
/** @param {import("@adobe/premierepro").ComponentParam} param @returns {any[]} actions that make `param` hold one constant value */
function constantActions(param, value) {
  const actions = [];
  if (param.isTimeVarying()) actions.push(H.again(() => param.createSetTimeVaryingAction(false)));
  actions.push(H.again(() => param.createSetValueAction(param.createKeyframe(native(value)), true)));
  return actions;
}

/**
 * Keyframe times are source-media time: the clip's in point plus the offset
 * into the clip (measured on Premiere 25.2 by the MIT reference project).
 * @param {import("@adobe/premierepro").ComponentParam} param
 */
function keyframeActions(param, frames, origin) {
  const actions = [];
  if (param.isTimeVarying()) actions.push(H.again(() => param.createSetTimeVaryingAction(false)));
  actions.push(H.again(() => param.createSetTimeVaryingAction(true)));
  for (const [offset, value] of frames) {
    actions.push(H.again(() => {
      const key = param.createKeyframe(native(value));
      key.position = tickTime(origin + offset);
      return param.createAddKeyframeAction(key);
    }));
  }
  return actions;
}

/** @param {any} raw @param {string} name @param {(v:any)=>any} convert @param {any} timeline */
function readFrames(raw, name, convert, timeline) {
  const seen = new Map();
  for (const pair of H.list(raw, `keyframes.${name}`)) {
    if (!Array.isArray(pair) || pair.length !== 2) fail("INVALID_ARGUMENT", `"keyframes.${name}" [saniye, değer] çiftlerinden oluşmalı.`);
    seen.set(timeline.snap(H.num(pair[0], `keyframes.${name}`, 0)), convert(pair[1]));
  }
  return [...seen.entries()].sort((a, b) => a[0] - b[0]);
}

/** @param {import("@adobe/premierepro").VideoClipTrackItem} item */
async function assertNormalSpeed(item, what) {
  const speed = Number(await item.getSpeed());
  const reversed = !!(await item.isSpeedReversed());
  // 1 on current builds, 100 on some older ones.
  if (reversed || (Number.isFinite(speed) && speed !== 0 && Math.abs(speed - 1) > 1e-3 && Math.abs(speed - 100) > 0.1)) {
    fail("UNSUPPORTED", `Hızı değiştirilmiş klipte ${what} güvenle yapılamaz; Premiere'de elle yapın.`);
  }
}

/** Compare stored keyframes with the plan; delete extras Premiere added by itself. */
async function checkKeyframes(timeline, param, frames, origin) {
  const near = (t) => frames.some(([offset]) => Math.abs(t - origin - offset) <= timeline.tpf / 2);
  const read = () => H.locked(timeline.project, () => Array.from(param.getKeyframeListAsTickTimes() || []).map(ticksOf));
  let times = read();
  const extra = times.filter((t) => !near(t));
  if (extra.length) {
    await H.commitOne(timeline.project, "Fazla anahtar kareleri sil", () => extra.map((t) => param.createRemoveKeyframeAction(tickTime(t), true)));
    times = read();
  }
  return times.length === frames.length && times.every(near);
}

// ---------------------------------------------------------------- colour
const findLumetri = async (project, item) => (await H.componentsOf(project, item)).find((c) => c.matchName === LUMETRI_MATCH) || null;

/** Job that adds effects to the end of a clip's chain. The effects are made last, right before they are used. */
async function appendJob(timeline, entry, names) {
  /** @type {any} */ let chain; /** @type {any[]} */ let parts = [];
  const load = async () => {
    chain = await entry.item.getComponentChain(); parts = [];
    for (const name of names) {
      const part = await ppro.VideoFilterFactory.createComponent(name);
      if (!part) fail("EFFECT_NOT_FOUND", `Premiere "${name.replace(/^AE\.(ADBE )?/, "")}" efektini hazırlayamadı.`);
      parts.push(part);
    }
  };
  await load();
  return { build: () => parts.map((x) => H.again(() => chain.createAppendComponentAction(x))), renew: async () => { await timeline.renew(entry); await load(); } };
}

async function setColor(args) {
  const timeline = await H.openTimeline(args);
  const { project } = timeline;
  /** @type {any[]} */ const adds = [];
  /** @type {any[]} */ const targets = [];
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start, missingParams: [] }), async (item, result) => {
    const values = item.params;
    if (!values || typeof values !== "object" || !Object.keys(values).length) fail("INVALID_ARGUMENT", "Renk ayarı (params) boş.");
    for (const key of Object.keys(values)) H.num(values[key], key);
    const entry = await clipAt(timeline, item);
    targets.push({ entry, values, result });
    if (!(await findLumetri(project, entry.item))) adds.push({ result, error: null, ...await appendJob(timeline, entry, [LUMETRI_MATCH]) });
  });
  let undoSteps = await H.commitMany(project, "Lumetri ekle", adds);
  settle(adds);

  /** @type {any[]} */ const jobs = [];
  for (const target of targets) {
    if (target.result.error) continue;
    try {
      const lumetri = await findLumetri(project, target.entry.item);
      if (!lumetri) fail("EFFECT_NOT_FOUND", "Lumetri klibe eklenmiş görünmüyor.");
      const found = N.resolveLumetri(H.paramsOf(project, lumetri.component));
      const writes = [];
      for (const key of Object.keys(target.values)) {
        if (found[key]) writes.push({ key, param: found[key].param, value: target.values[key] });
        else target.result.missingParams.push(key);
      }
      if (!writes.length) fail("PARAMS_NOT_FOUND", "İstenen renk ayarlarının hiçbiri Lumetri'de bulunamadı. Paneldeki Tanılama ile ayar adlarını kopyalayın.");
      jobs.push({ result: target.result, writes, error: null, renew: () => timeline.renewWrites(target.entry, writes), build: () => writes.reduce((all, w) => all.concat(constantActions(w.param, w.value)), /** @type {any[]} */ ([])) });
    } catch (error) { reject(target.result, error); }
  }
  undoSteps += await H.commitMany(project, "Renk ayarı", jobs);
  settle(jobs);
  for (const job of jobs) {
    if (job.error) continue;
    const wrong = [];
    for (const w of job.writes) {
      let got; try { got = await H.readParam(w.param); } catch (_) { got = undefined; }
      if (!H.sameValue(got, w.value)) wrong.push(`${w.key}: istenen ${w.value}, okunan ${got === undefined ? "yok" : got}`);
    }
    if (wrong.length) reject(job.result, new H.CommandError("NOT_VERIFIED", `Premiere bazı renk değerlerini farklı sakladı (${wrong.join("; ")}).`));
    else if (job.result.missingParams.length) reject(job.result, new H.CommandError("PARAMS_NOT_FOUND", `Lumetri'de bulunamayan ayarlar: ${job.result.missingParams.join(", ")}. Diğerleri uygulandı.`));
    else job.result.ok = true;
  }
  return { results, undoSteps, sequence: H.guidText(timeline.sequence) };
}

// ---------------------------------------------------------------- template library
/** Frame size, frame rate and playhead of the open sequence: what a template file is drawn for. */
async function templateTarget(args) {
  const timeline = await H.openTimeline(args);
  const size = await timeline.sequence.getFrameSize();
  return {
    sequence: H.guidText(timeline.sequence), width: size.width, height: size.height,
    fps: Math.round((H.TICKS_PER_SECOND / timeline.tpf) * 1000) / 1000,
    playhead: toSeconds(ticksOf(await timeline.sequence.getPlayerPosition())),
  };
}

/**
 * The library file inside its own bin, imported when missing. Only that bin is read: every question to
 * Premiere holds up its window, and a wedding project can have hundreds of files.
 */
async function templateItem(project, path, bin) {
  const folder = await H.ensureBin(project, bin || TEMPLATE_BIN), wanted = H.normPath(path), name = wanted.split("/").pop();
  const find = async () => {
    for (const raw of Array.from((await folder.getItems()) || [])) {
      if (H.normPath(raw.name) !== name && H.normPath(raw.name).toLowerCase() !== name) continue;
      try { if (H.normPath(await ppro.ClipProjectItem.cast(raw).getMediaFilePath()) === wanted) return H.asProjectItem(raw); } catch (_) { /* not a clip */ }
    }
    return null;
  };
  const known = await find();
  if (known) return known;
  let reason = "Premiere bu dosyayı içe aktarmadı (dosya yok ya da biçimi desteklenmiyor).";
  try { await project.importFiles([path], true, H.asProjectItem(folder), false); } catch (error) { reason = H.messageOf(error); }
  return (await find()) || fail("IMPORT_FAILED", `Şablon içe aktarılamadı. ${reason}`);
}
async function stashTemplate(args) {
  await templateItem(await H.getProject(), H.str(args.path, "path"), args.bin);
  return { path: args.path };
}

/** Puts a ready file on the lowest free picture track above V1. Only the tracks it could land on are read. */
async function insertTemplate(args) {
  const path = H.str(args.path, "path"), start = H.num(args.start, "start", 0), duration = H.num(args.duration, "duration", 0.04, 3600);
  const timeline = await H.openTimeline(args), { project } = timeline;
  const item = await templateItem(project, path, args.bin);
  const from = timeline.snap(start), to = timeline.snap(start + duration), total = await timeline.count("video");
  let track = 1;
  while (track < total && (await timeline.overlapping("video", track, from, to)).length) track++;
  if (track >= total) {
    // Every track is taken: place_clips knows how to open a new one safely.
    const reply = await placeClips({ sequence: args.sequence, clips: [{ path, in: 0, out: duration, start, videoTrack: track, keepAudio: false, name: args.name }] });
    const [placed] = reply.placed;
    if (!placed.ok) fail(placed.code || "PLACE_FAILED", placed.error || "Şablon zaman çizelgesine konamadı.");
    return { track, start: placed.start, end: placed.end, undoSteps: reply.undoSteps };
  }
  // Library files are silent and used whole, so no marks and no sound have to be handled.
  await H.commitOne(project, "Şablon ekle", () => [timeline.editor.createOverwriteItemAction(item, tickTime(from), track, 0)]);
  timeline.refresh();
  const entry = timeline.at(await timeline.items("video", track), from);
  if (!entry) fail("NOT_PLACED", `Şablon V${track + 1} parçasında görünmüyor.`);
  return { track, start: toSeconds(entry.start), end: toSeconds(entry.end), undoSteps: 1 };
}

/** Carries an already found clip into set_color & co, so they do not search the whole track again. */
const FOUND = Symbol("entry");
const clipAt = async (timeline, item) => item[FOUND] || timeline.find("video", item.track, item.start);

/** Selected picture clips, left to right. */
async function selectedEntries(timeline) {
  /** @type {any[]} */ let out = [];
  try {
    const picked = Array.from((await (await timeline.sequence.getSelection()).getTrackItems()) || []);
    for (const item of picked) {
      if (!item || !("createAddVideoTransitionAction" in item)) continue; // sound
      out.push({ item, kind: "video", track: Number(await item.getTrackIndex()), index: 0, start: ticksOf(await item.getStartTime()), end: ticksOf(await item.getEndTime()) });
    }
  } catch (_) {
    out = []; // slow but certain
    for (const entry of await timeline.allItems("video")) if (await /** @type {any} */ (entry.item).getIsSelected()) out.push(entry);
  }
  if (!out.length) fail("NO_SELECTION", "Önce zaman çizelgesinde bir klip seçin, sonra tekrar tıklayın.");
  return out.sort((a, b) => a.start - b.start);
}
const target = (entry) => ({ track: entry.track, start: toSeconds(entry.start), [FOUND]: entry });

/** Library colours and transitions, written onto the selected clips. */
async function applyToSelection(args) {
  const timeline = await H.openTimeline(args), entries = await selectedEntries(timeline);
  if (args.params) return setColor({ sequence: args.sequence, items: entries.map((e) => ({ ...target(e), params: args.params })) });
  const length = (e) => Math.max(0.1, Math.min(1, H.ticksToSeconds(e.end - e.start) / 2));
  return addTransitions({ sequence: args.sequence, items: entries.map((e) => ({ ...target(e), edge: args.edge, type: args.transition, duration: length(e) })) });
}

/**
 * One-click effect: Premiere's own effects on the selected clips themselves, no extra layer.
 * Either everything a preset needs is written, or its effects are taken off the clip again.
 */
async function applyFx(args) {
  const timeline = await H.openTimeline(args), { project } = timeline, entries = await selectedEntries(timeline);
  const id = H.str(args.id, "id"), frame = H.ticksToSeconds(timeline.tpf), size = await timeline.sequence.getFrameSize();
  const installed = new Set(Array.from((await ppro.VideoFilterFactory.getMatchNames()) || []));
  let undoSteps = 0;
  const results = [];
  for (const entry of entries) {
    /** @type {any} */ const result = { track: entry.track, start: toSeconds(entry.start), ok: false };
    results.push(result);
    let before = 0, added = false;
    try {
      const layers = fxLayers(id, { duration: H.ticksToSeconds(entry.end - entry.start), frame }, (effect) => installed.has(effect));
      if (!layers) fail("UNKNOWN_EFFECT", `"${id}" adında bir efekt yok.`);
      const missing = layers.find((l) => !installed.has(l.effect));
      if (missing) fail("EFFECT_NOT_FOUND", `Bu efekt sizin Premiere sürümünüzde yok (${missing.effect.replace(/^AE\.(ADBE )?/, "").replace(/^Impact_(.*)_FX$/, "Film Impact $1").replace(/_/g, " ")}).`);
      if (layers.some((l) => (l.params || []).some((x) => x.keys) || Object.values(l.lumetri || {}).some(Array.isArray))) await assertNormalSpeed(entry.item, "hareketli efekt");
      before = (await H.componentsOf(project, entry.item)).length;
      const append = await appendJob(timeline, entry, layers.map((l) => l.effect));
      await H.commitOne(project, "Efekt ekle", append.build, append.renew);
      undoSteps++; added = true;
      const now = await H.componentsOf(project, entry.item);
      if (now.length !== before + layers.length) fail("NOT_VERIFIED", "Efekt klipte görünmüyor.");
      const origin = ticksOf(await entry.item.getInPoint()), writes = [];
      for (let i = 0; i < layers.length; i++) writes.push(...await fxWrites(H.paramsOf(project, now[before + i].component), layers[i], timeline, size));
      if (writes.length) {
        await H.commitOne(project, "Efekt ayarı", () => writes.reduce((all, w) => all.concat(w.frames ? keyframeActions(w.param, w.frames, origin) : constantActions(w.param, w.value)), /** @type {any[]} */ ([])), () => timeline.renewWrites(entry, writes));
        undoSteps++;
        await verifyWrites(timeline, [{ result, writes, origin, error: null }]);
        if (!result.ok) throw Object.assign(new Error(result.error), { code: result.code, told: true });
      }
      result.ok = true;
    } catch (error) {
      if (!error.told) reject(result, error);
      if (added) {
        try {
          /** @type {any} */ let chain; /** @type {any[]} */ let extra = [];
          const load = async () => { extra = (await H.componentsOf(project, entry.item)).slice(before); chain = await entry.item.getComponentChain(); };
          await load();
          await H.commitOne(project, "Yarım efekti geri al", () => extra.map((x) => chain.createRemoveComponentAction(x.component)), async () => { await timeline.renew(entry); await load(); });
          undoSteps++;
        } catch (_) { result.error += " Yarım kalan efekti Ctrl+Z ile geri alın."; }
      }
    }
  }
  return { results, undoSteps };
}
/** Values of one layer, matched to the parameters Premiere really has. */
async function fxWrites(params, layer, timeline, size) {
  const wanted = [];
  if (layer.lumetri) {
    const found = N.resolveLumetri(params);
    for (const key of Object.keys(layer.lumetri)) { const v = layer.lumetri[key]; wanted.push({ name: key, target: found[key], ...(Array.isArray(v) ? { keys: v } : { value: v }) }); }
  }
  for (const want of layer.params || []) {
    const named = params.filter((x) => N.fold(x.name) === N.fold(want.name));
    wanted.push({ ...want, target: named[0] || params.find((x) => x.index === want.index) || null });
  }
  const writes = [];
  for (const want of wanted) {
    if (!want.target) fail("PARAMS_NOT_FOUND", `Efektin "${want.name}" ayarı bu Premiere sürümünde bulunamadı.`);
    const now = await H.readParam(want.target.param), sample = want.keys ? want.keys[0][1] : want.value;
    const kind = (v) => (Array.isArray(v) ? "point" : typeof v);
    if (kind(now) !== kind(sample)) {
      if (kind(sample) === "boolean") continue; // a nicety, not worth failing for
      fail("PARAMS_NOT_FOUND", `Efektin "${want.name}" ayarı bu Premiere sürümünde farklı.`);
    }
    const pixels = Array.isArray(now) && now.some((v) => Math.abs(v) > 8);
    const convert = (v) => (Array.isArray(v) ? [pixels ? v[0] * size.width : v[0], pixels ? v[1] * size.height : v[1]] : v);
    writes.push({ key: want.name, param: want.target.param, value: want.keys ? null : convert(want.value), frames: want.keys ? readFrames(want.keys, want.name, convert, timeline) : null });
  }
  return writes;
}

/** One-click movement: keyframes are built around the clip's own size and position. */
async function applyMotion(args) {
  const timeline = await H.openTimeline(args);
  const size = await timeline.sequence.getFrameSize();
  const items = [];
  for (const entry of await selectedEntries(timeline)) {
    const motion = await intrinsic(timeline.project, entry.item, "Motion");
    const read = async (key) => { const p = N.pick(motion, N.MOTION[key]); return p ? H.readParam(p.param) : undefined; };
    const scale = Number(await read("scale")) || 100;
    let position = await read("position");
    if (!Array.isArray(position)) position = [0.5, 0.5];
    if (position.some((v) => Math.abs(v) > 8)) position = [position[0] / size.width, position[1] / size.height];
    const keyframes = motionFrames(H.str(args.id, "id"), { duration: H.ticksToSeconds(entry.end - entry.start), frame: H.ticksToSeconds(timeline.tpf), scale, position });
    if (!keyframes) fail("UNKNOWN_MOTION", `"${args.id}" adında bir hareket yok.`);
    items.push({ ...target(entry), keyframes });
  }
  return setTransform({ sequence: args.sequence, items });
}

// ---------------------------------------------------------------- transform & blend
async function intrinsic(project, clip, kind) {
  const component = (await H.componentsOf(project, clip)).find((c) => c.matchName === `AE.ADBE ${kind}`);
  if (!component) fail("EFFECT_NOT_FOUND", `Klipte ${kind === "Motion" ? "Hareket (Motion)" : "Opaklık (Opacity)"} bölümü bulunamadı.`);
  return H.paramsOf(project, component.component);
}

async function setTransform(args) {
  const timeline = await H.openTimeline(args);
  const { project } = timeline;
  const size = await timeline.sequence.getFrameSize();
  /** @type {any[]} */ const jobs = [];
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start }), async (item, result) => {
    const entry = await clipAt(timeline, item), clip = entry.item;
    const frames = item.keyframes || {};
    for (const key of Object.keys(frames)) if (!["scale", "opacity", "position"].includes(key)) fail("INVALID_ARGUMENT", `"${key}" için anahtar kare desteklenmiyor.`);
    const need = (key) => item[key] != null || frames[key] != null;
    const motion = ["position", "scale", "rotation"].some(need) ? await intrinsic(project, clip, "Motion") : [];
    const opacity = need("opacity") ? await intrinsic(project, clip, "Opacity") : [];
    const origin = ticksOf(await clip.getInPoint());
    if (Object.keys(frames).length) await assertNormalSpeed(clip, "anahtar kare");
    const writes = [];
    for (const key of ["position", "scale", "rotation", "opacity"]) {
      if (!need(key)) continue;
      const spec = key === "opacity" ? N.OPACITY.opacity : N.MOTION[key];
      const target = N.pick(key === "opacity" ? opacity : motion, spec);
      if (!target) fail("PARAMS_NOT_FOUND", `Klipte "${key}" ayarı bulunamadı.`);
      /** @type {(v:any) => any} */
      let convert = (v) => H.num(v, key, key === "rotation" ? -36000 : 0, key === "opacity" ? 100 : key === "scale" ? 10000 : 36000);
      if (key === "position") {
        // Stored as 0-1 fractions on known builds. The current value tells: a
        // centred clip reads 0.5, or half the frame size if stored in pixels.
        const now = await H.readParam(target.param);
        const pixels = Array.isArray(now) && now.some((v) => Math.abs(v) > 8);
        convert = (v) => {
          if (!Array.isArray(v) || v.length !== 2) fail("INVALID_ARGUMENT", `"position" [x, y] olmalı (0-1 arası; orta 0.5, 0.5).`);
          const x = H.num(v[0], "position", -10, 10), y = H.num(v[1], "position", -10, 10);
          return [pixels ? x * size.width : x, pixels ? y * size.height : y];
        };
      }
      writes.push({
        key, param: target.param, value: item[key] == null ? null : convert(item[key]),
        frames: frames[key] == null ? null : readFrames(frames[key], key, convert, timeline),
      });
    }
    if (!writes.length) fail("INVALID_ARGUMENT", "Değiştirilecek bir ayar verilmedi.");
    jobs.push({
      result, writes, origin, error: null, renew: () => timeline.renewWrites(entry, writes),
      build: () => writes.reduce((all, w) => all.concat(w.frames ? keyframeActions(w.param, w.frames, origin) : constantActions(w.param, w.value)), /** @type {any[]} */ ([])),
    });
  });
  const undoSteps = await H.commitMany(project, "Konum ve ölçek", jobs);
  settle(jobs);
  await verifyWrites(timeline, jobs);
  return { results, undoSteps };
}

async function verifyWrites(timeline, jobs) {
  for (const job of jobs) {
    if (job.error) continue;
    try {
      const wrong = [];
      for (const w of job.writes) {
        const good = w.frames ? await checkKeyframes(timeline, w.param, w.frames, job.origin) : H.sameValue(await H.readParam(w.param), H.plain(w.value), w.tolerance);
        if (!good) wrong.push(w.key);
      }
      if (wrong.length) fail("NOT_VERIFIED", `Premiere şu ayarları istenen gibi saklamadı: ${wrong.join(", ")}.`);
      job.result.ok = true;
    } catch (error) { reject(job.result, error); }
  }
}

async function setBlend(args) {
  const timeline = await H.openTimeline(args);
  const { project } = timeline;
  /** @type {any[]} */ const jobs = [];
  const normal = N.BLEND_MODES.indexOf("normal");
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start, mode: i.mode }), async (item, result) => {
    let mode = N.fold(H.str(item.mode, "mode")).replace(/[^a-z]/g, "");
    if (mode === "add") mode = "lineardodge";
    const value = N.BLEND_MODES.indexOf(mode);
    if (value < 0) fail("INVALID_ARGUMENT", `"${item.mode}" karışım modu tanınmıyor.`);
    const entry = await timeline.find("video", item.track, item.start);
    const target = N.pick(await intrinsic(project, entry.item, "Opacity"), N.OPACITY.blend);
    if (!target) fail("UNSUPPORTED", "Karışım modu bu Premiere sürümünde eklentiye açık değil. Efekt Denetimleri > Opaklık > Karışım Modu bölümünden elle seçin.");
    const now = await H.readParam(target.param);
    if (!Number.isInteger(now) || now < 0 || now >= N.BLEND_MODES.length) {
      fail("UNSUPPORTED", "Karışım modu bu Premiere sürümünde beklenen biçimde saklanmıyor. Efekt Denetimleri > Opaklık > Karışım Modu bölümünden elle seçin.");
    }
    // An untouched clip reads 18 (Normal). Anything else may be an earlier edit.
    result.tableConfirmed = now === normal;
    const writes = [{ key: "mode", param: target.param, value, frames: null }];
    jobs.push({ result, writes, error: null, renew: () => timeline.renewWrites(entry, writes), build: () => constantActions(writes[0].param, value) });
  });
  const undoSteps = await H.commitMany(project, "Karışım modu", jobs);
  settle(jobs);
  await verifyWrites(timeline, jobs);
  return { results, undoSteps };
}

// ---------------------------------------------------------------- transitions & effects
async function addTransitions(args) {
  const timeline = await H.openTimeline(args);
  const { project, tpf } = timeline;
  const installed = Array.from((await ppro.TransitionFactory.getVideoTransitionMatchNames()) || []);
  /** @type {any[]} */ const jobs = [];
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start, edge: i.edge }), async (item, result) => {
    if (item.edge !== "start" && item.edge !== "end") fail("INVALID_ARGUMENT", `"edge" "start" veya "end" olmalı.`);
    const matchName = N.resolveTransition(H.str(item.type, "type"), installed);
    if (!matchName) fail("TRANSITION_NOT_FOUND", `"${item.type}" geçişi bu Premiere kurulumunda bulunamadı.`);
    result.matchName = matchName;
    const entry = await clipAt(timeline, item);
    const duration = Math.max(tpf, timeline.snap(H.num(item.duration, "duration", 0.01, 60)));
    if (duration > entry.end - entry.start) fail("INVALID_ARGUMENT", `Geçiş süresi (${item.duration} sn) klipten uzun.`);
    if (await lacksHandles(timeline, item.track, entry, item.edge, duration)) result.warning = "Kesmenin iki yanında yeterli yedek görüntü yok; Premiere geçişte son ya da ilk kareyi dondurur. Süreyi kısaltın.";
    /** @type {any} */ let transition;
    const load = async () => { transition = await ppro.TransitionFactory.createVideoTransition(matchName); };
    await load();
    if (!transition) fail("TRANSITION_NOT_FOUND", `Premiere "${matchName}" geçişini hazırlayamadı.`);
    jobs.push({
      result, error: null, track: item.track, at: item.edge === "start" ? entry.start : entry.end,
      renew: async () => { await timeline.renew(entry); await load(); },
      build: () => {
        const options = new ppro.AddTransitionOptions();
        options.setApplyToStart(item.edge === "start");
        options.setDuration(tickTime(duration));
        return [entry.item.createAddVideoTransitionAction(transition, options)];
      },
    });
  });
  const undoSteps = await H.commitMany(project, "Geçiş ekle", jobs);
  settle(jobs);
  const spans = new Map();
  for (const job of jobs) {
    if (job.error) continue;
    if (!spans.has(job.track)) spans.set(job.track, await transitionSpans(timeline, job.track));
    if (spans.get(job.track).some(([from, to]) => from <= job.at + tpf && to >= job.at - tpf)) job.result.ok = true;
    else if (spans.get(job.track).unreadable) { job.result.ok = true; job.result.warning = job.result.warning || "Geçiş eklendi; bu Premiere sürümü geçişleri geri okutmadığı için gözle kontrol edin."; }
    else reject(job.result, new H.CommandError("NOT_VERIFIED", "Premiere geçişi kabul etti ama zaman çizelgesinde görünmüyor. Klibin ucunda yeterli pay olmayabilir."));
  }
  return { results, undoSteps };
}

/** True when a transition centred on this cut needs more source than either clip has. */
async function lacksHandles(timeline, track, entry, edge, duration) {
  const items = await timeline.items("video", track), at = edge === "start" ? entry.start : entry.end;
  const left = items.find((e) => Math.abs(e.end - at) <= timeline.tpf / 2), right = items.find((e) => Math.abs(e.start - at) <= timeline.tpf / 2);
  if (!left || !right) return false; // a fade at an open edge uses only the clip itself
  const slack = timeline.tpf, tail = await mediaLength(left.item), head = await mediaLength(right.item);
  return (!!tail && tail.end - ticksOf(await left.item.getOutPoint()) < duration / 2 - slack) || (!!head && ticksOf(await right.item.getInPoint()) < duration / 2 - slack);
}

/** @param {InstanceType<typeof H.Timeline>} timeline */
async function transitionSpans(timeline, trackIndex) {
  const track = await timeline.track("video", trackIndex);
  /** @type {any} */ const spans = [];
  for (const t of Array.from(track.getTrackItems(ppro.Constants.TrackItemType.TRANSITION, false) || [])) {
    if (!t) { spans.unreadable = true; continue; } // Premiere 25.6 lists transitions as null
    spans.push([ticksOf(await t.getStartTime()), ticksOf(await t.getEndTime())]);
  }
  return spans;
}

async function addEffect(args) {
  const timeline = await H.openTimeline(args);
  const { project } = timeline;
  const videoNames = Array.from((await ppro.VideoFilterFactory.getMatchNames()) || []);
  let undoSteps = 0;
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start, effect: i.effect, missingParams: [] }), async (item, result) => {
    const kind = H.kindOf(item.kind), name = H.str(item.effect, "effect");
    const entry = await timeline.find(kind, item.track, item.start);
    if (kind === "video" && !videoNames.includes(name)) fail("EFFECT_NOT_FOUND", `"${name}" efekti bu Premiere kurulumunda yok. Adları list_effects ile alın.`);
    if (kind === "audio" && !Array.from(await ppro.AudioFilterFactory.getDisplayNames()).includes(name)) fail("EFFECT_NOT_FOUND", `"${name}" ses efekti bu Premiere kurulumunda yok.`);
    const before = (await H.componentsOf(project, entry.item)).length;
    if (kind === "video") {
      const append = await appendJob(timeline, entry, [name]);
      await H.commitOne(project, "Efekt ekle", append.build, append.renew);
    } else {
      /** @type {any} */ let chain; /** @type {any} */ let effect;
      const load = async () => { chain = await entry.item.getComponentChain(); effect = await ppro.AudioFilterFactory.createComponentByDisplayName(name, entry.item); };
      await load();
      if (!effect) fail("EFFECT_NOT_FOUND", `Premiere "${name}" efektini hazırlayamadı.`);
      await H.commitOne(project, "Efekt ekle", () => [chain.createAppendComponentAction(effect)], async () => { await timeline.renew(entry); await load(); });
    }
    undoSteps++;
    const after = await H.componentsOf(project, entry.item);
    if (after.length !== before + 1) fail("NOT_VERIFIED", "Efekt klipte görünmüyor.");
    const values = item.params || {};
    if (Object.keys(values).length) {
      const params = H.paramsOf(project, after[after.length - 1].component);
      const writes = [];
      for (const key of Object.keys(values)) {
        // "#3" addresses a parameter by index when names repeat.
        const same = /^#\d+$/.test(key) ? params.filter((p) => p.index === Number(key.slice(1))) : params.filter((p) => N.fold(p.name) === N.fold(key));
        if (same.length > 1) fail("AMBIGUOUS_PARAM", `Efekt eklendi ama "${key}" adında ${same.length} ayar var; "#sıra" biçimini kullanın.`);
        if (same.length) writes.push({ key, param: same[0].param, value: nativeValue(values[key], key), frames: null });
        else result.missingParams.push(key);
      }
      if (writes.length) {
        await H.commitOne(project, "Efekt ayarı", () => writes.reduce((all, w) => all.concat(constantActions(w.param, w.value)), /** @type {any[]} */ ([])), () => timeline.renewWrites(entry, writes));
        undoSteps++;
        const job = { result, writes, error: null };
        await verifyWrites(timeline, [job]);
        if (!result.ok) return;
      }
      if (result.missingParams.length) fail("PARAMS_NOT_FOUND", `Efekt eklendi ama şu ayarlar bulunamadı: ${result.missingParams.join(", ")}.`);
    }
    result.ok = true;
  });
  return { results, undoSteps };
}

function nativeValue(value, name) {
  if (["number", "string", "boolean"].includes(typeof value)) return value;
  if (Array.isArray(value) && value.length === 2) return [H.num(value[0], name), H.num(value[1], name)];
  if (value && typeof value === "object" && "red" in value) return value;
  return fail("INVALID_ARGUMENT", `"${name}" için desteklenmeyen değer.`);
}

async function listEffects() {
  return {
    video: Array.from((await ppro.VideoFilterFactory.getMatchNames()) || []),
    audio: Array.from((await ppro.AudioFilterFactory.getDisplayNames()) || []),
    transitions: Array.from((await ppro.TransitionFactory.getVideoTransitionMatchNames()) || []),
  };
}

async function dumpEffectParams(args) {
  const timeline = await H.openTimeline(args);
  const { item } = await timeline.find(H.kindOf(args.kind), args.track, args.start);
  return { components: await describeComponents(timeline.project, item) };
}
async function describeComponents(project, item) {
  const components = [];
  for (const c of await H.componentsOf(project, item)) {
    const params = [];
    for (const p of H.paramsOf(project, c.component)) {
      let value; try { value = await H.readParam(p.param); } catch (_) { value = undefined; }
      params.push({ index: p.index, name: p.name, value: value === undefined ? null : value });
    }
    components.push({ index: c.index, matchName: c.matchName, name: String(await c.component.getDisplayName()), params });
  }
  return components;
}

// ---------------------------------------------------------------- audio
// Volume > Level is not decibels: it is an amplitude fraction where 1.0 is the
// +15 dB maximum, so 0 dB is 10^(-15/20) = 0.17782794. Measured by the MIT
// reference project through ExtendScript; UXP reads the same parameter, and the
// value found on the clip is used to confirm the scale before writing.
const dbToLevel = (db) => Math.pow(10, (db - MAX_DB) / 20);
const VOLUME_MATCH = /^(Internal Volume |audioVolume$|AE\.ADBE Volume$)/;

async function setVolume(args) {
  const timeline = await H.openTimeline(args);
  const { project } = timeline;
  /** @type {any[]} */ const jobs = [];
  let confirmed = false;
  const results = await each(args.items, "items", (i) => ({ track: i.track, start: i.start }), async (item, result) => {
    const entry = await timeline.find("audio", item.track, item.start), clip = entry.item;
    const volume = (await H.componentsOf(project, clip)).find((c) => VOLUME_MATCH.test(c.matchName));
    const target = volume && N.pick(H.paramsOf(project, volume.component), N.LEVEL);
    if (!target) fail("PARAMS_NOT_FOUND", "Klipte Ses Düzeyi (Volume > Level) ayarı bulunamadı.");
    const now = await H.readParam(target.param);
    if (typeof now !== "number" || now < 0 || now > 1.0001) {
      fail("UNSUPPORTED", `Ses düzeyi bu Premiere sürümünde beklenen ölçekte değil (okunan: ${now}). Yanlış ses basmamak için değiştirilmedi; elle ayarlayın.`);
    }
    if (Math.abs(now - dbToLevel(0)) < 1e-4) confirmed = true;
    const convert = (db) => dbToLevel(H.num(db, "db", -200, MAX_DB));
    const frames = item.keyframes == null ? null : readFrames(item.keyframes, "db", convert, timeline);
    if (!frames && item.db == null) fail("INVALID_ARGUMENT", `"db" ya da "keyframes" gerekli.`);
    if (frames) await assertNormalSpeed(clip, "ses anahtar karesi");
    const origin = ticksOf(await clip.getInPoint());
    const value = frames ? null : convert(item.db);
    const writes = [{ key: "db", param: target.param, value, frames, tolerance: 1e-5 }];
    jobs.push({
      result, origin, error: null, writes, renew: () => timeline.renewWrites(entry, writes),
      build: () => (frames ? keyframeActions(writes[0].param, frames, origin) : constantActions(writes[0].param, value)),
    });
  });
  const undoSteps = await H.commitMany(project, "Ses düzeyi", jobs);
  settle(jobs);
  await verifyWrites(timeline, jobs);
  return {
    results, undoSteps, scaleConfirmed: confirmed,
    ...(confirmed ? {} : { note: "Değerler yazıldı ve geri okundu; ancak bu kliplerde 0 dB referansı görülmediği için dB ölçeği doğrulanamadı. Sesi bir kez dinleyin." }),
  };
}

async function muteTrack(args) {
  const timeline = await H.openTimeline(args);
  const kind = H.kindOf(args.kind, "audio"), index = H.trackNo(args.track);
  if (typeof args.muted !== "boolean") fail("INVALID_ARGUMENT", `"muted" true veya false olmalı.`);
  if (index >= await timeline.count(kind)) fail("TRACK_NOT_FOUND", `${kind === "video" ? "V" : "A"}${index + 1} parçası bu sekansta yok.`);
  const track = await timeline.track(kind, index);
  await track.setMute(args.muted);
  if ((await track.isMuted()) !== args.muted) fail("NOT_VERIFIED", "Premiere parçanın ses durumunu değiştirmedi.");
  return { track: index, kind, muted: args.muted };
}

// ---------------------------------------------------------------- edits
const describe = (e) => `${e.kind === "video" ? "V" : "A"}${e.track + 1}`;

/** A clip and, unless linked:false, its audio/video partner. */
async function editTargets(timeline, args) {
  const entry = await timeline.find(H.kindOf(args.kind), args.track, args.start);
  return [entry, ...(args.linked === false ? [] : await timeline.partners(entry))];
}

/**
 * Premiere applies start/end and in/out actions like edge trims: the source
 * point follows the timeline edge (measured 26.0-26.5). So: trim the edges
 * where the clip is, then move it. If the intermediate range would touch a
 * neighbour, the clip is taken to free space first; overlapping items can
 * crash Premiere.
 */
async function trim(args) {
  const timeline = await H.openTimeline(args);
  const { project, tpf } = timeline;
  const targets = await editTargets(timeline, args);
  const lead = targets[0];
  const S = lead.start, E = lead.end;
  await assertNormalSpeed(lead.item, "kırpma");
  const I = ticksOf(await lead.item.getInPoint()), O = ticksOf(await lead.item.getOutPoint());
  const given = (key) => args[key] != null;
  if (!["newIn", "newOut", "newStart", "newEnd"].some(given)) fail("INVALID_ARGUMENT", "newIn, newOut, newStart veya newEnd değerlerinden en az biri gerekli.");
  const value = (key) => (key === "newStart" || key === "newEnd" ? timeline.snap(H.num(args[key], key, 0)) : secondsToTicks(H.num(args[key], key, 0)));
  // Head and tail offsets in whole frames, then the final start.
  const frames = (ticks) => H.snapTicks(ticks, tpf);
  const head = given("newIn") ? frames(value("newIn") - I) : given("newStart") ? value("newStart") - S : 0;
  const start = given("newStart") ? value("newStart") : S + head;
  let tail = given("newOut") ? frames(value("newOut") - O) : 0;
  if (given("newEnd")) {
    const needed = value("newEnd") - start - (E + tail - S - head);
    if (given("newOut") && Math.abs(needed) > tpf / 2) fail("INVALID_ARGUMENT", "newOut ve newEnd birbiriyle uyuşmuyor; birini verin.");
    if (!given("newOut")) tail += needed;
  }
  const trimmedStart = S + head, trimmedEnd = E + tail, shift = start - trimmedStart;
  if (trimmedEnd - trimmedStart < tpf) fail("INVALID_ARGUMENT", "Bu kırpma klipten geriye bir şey bırakmıyor.");
  if (start < 0) fail("INVALID_ARGUMENT", "Klip zaman çizelgesinin başından önceye taşınamaz.");
  if (I + head < 0) fail("OUT_OF_RANGE", "Kaynak klipte bu kadar baş payı yok.");
  const length = await mediaLength(lead.item);
  if (length && O + tail > length.end + tpf / 2) fail("OUT_OF_RANGE", "Kaynak klipte bu kadar son payı yok.");

  let direct = trimmedStart >= 0;
  for (const t of targets) {
    const blocked = await timeline.overlapping(t.kind, t.track, start, trimmedEnd + shift, targets);
    if (blocked.length) fail("OVERLAP", `Kırpılan klip ${describe(t)} parçasında başka bir klibin üstüne biniyor (${toSeconds(blocked[0].start)} sn).`);
    if ((await timeline.overlapping(t.kind, t.track, Math.min(S, trimmedStart), Math.max(E, trimmedEnd), targets)).length) direct = false;
  }
  const park = direct ? 0 : await parkingOffset(timeline, S, Math.max(0, -head));
  let undoSteps = 0;
  try {
    if (park) { await moveAll(timeline, targets, park); undoSteps++; }
    await H.commitOne(project, "Kırp", () => targets.reduce((all, t) => {
      if (head) all.push(t.item.createSetStartAction(tickTime(trimmedStart + park)));
      if (tail) all.push(t.item.createSetEndAction(tickTime(trimmedEnd + park)));
      return all;
    }, /** @type {any[]} */ ([])), () => renewAll(timeline, targets));
    if (head || tail) undoSteps++;
    await relocate(timeline, targets, trimmedStart + park);
    if (shift - park) { await moveAll(timeline, targets, shift - park); undoSteps++; }
    await relocate(timeline, targets, start);
    const got = await itemState(targets[0]);
    if (Math.abs(got.end - trimmedEnd - shift) > tpf / 2 || Math.abs(got.in - I - head) > tpf) {
      fail("NOT_VERIFIED", `Klip beklenen aralıkta değil: ${toSeconds(got.start)}–${toSeconds(got.end)} sn, kaynak ${toSeconds(got.in)} sn.`);
    }
    return { track: lead.track, start: toSeconds(got.start), end: toSeconds(got.end), in: toSeconds(got.in), out: toSeconds(got.out), linked: targets.length - 1, undoSteps };
  } catch (error) { return halfDone(error, undoSteps); }
}

/** Something was already committed: say how to get back. */
function halfDone(error, undoSteps) {
  if (!undoSteps) throw error;
  return fail(error.code || "PREMIERE_ERROR", `${H.messageOf(error)} İşlem yarım kaldı; Premiere'de ${undoSteps} kez Ctrl+Z ile geri alın.`);
}
async function itemState(entry) {
  return { start: ticksOf(await entry.item.getStartTime()), end: ticksOf(await entry.item.getEndTime()), in: ticksOf(await entry.item.getInPoint()), out: ticksOf(await entry.item.getOutPoint()) };
}
/** @param {import("@adobe/premierepro").VideoClipTrackItem} item */
async function mediaLength(item) {
  try {
    const clip = ppro.ClipProjectItem.cast(await item.getProjectItem());
    if (STILL.test(await clip.getMediaFilePath())) return null;
    const { start, duration } = await H.mediaTimes(await clip.getMedia());
    if (!(duration > 0)) return null;
    const out = ticksOf(await item.getOutPoint());
    return { end: out > duration + 1 && start > 0 ? start + duration : duration };
  } catch (_) { return null; }
}
async function parkingOffset(timeline, start, room) {
  const end = ticksOf(await timeline.sequence.getEndTime());
  return timeline.snap(toSeconds(end) + 60) + H.snapTicks(room, timeline.tpf) + timeline.tpf - start;
}
const renewAll = async (timeline, entries) => { for (const e of entries) await timeline.renew(e); };
/** @param {any} timeline @param {import("./host.js").Entry[]} targets */
async function moveAll(timeline, targets, by) {
  await H.commitOne(timeline.project, "Taşı", () => targets.map((t) => t.item.createMoveAction(tickTime(by))), () => renewAll(timeline, targets));
  await relocate(timeline, targets, targets[0].start + by);
}
/** Track items may be replaced by an edit; look each one up again by position. */
async function relocate(timeline, targets, start) {
  timeline.refresh();
  for (const t of targets) {
    const found = timeline.at(await timeline.items(t.kind, t.track), start);
    if (!found) fail("NOT_VERIFIED", `Klip ${describe(t)} parçasında ${toSeconds(start)} sn konumunda bulunamadı.`);
    Object.assign(t, found);
  }
}

async function move(args) {
  const timeline = await H.openTimeline(args);
  const targets = await editTargets(timeline, args);
  const from = targets[0].start, to = timeline.snap(H.num(args.to, "to", 0));
  if (to === from) return { track: targets[0].track, start: toSeconds(from), end: toSeconds(targets[0].end), linked: targets.length - 1, undoSteps: 0 };
  for (const t of targets) {
    const blocked = await timeline.overlapping(t.kind, t.track, to, to + t.end - t.start, targets);
    if (blocked.length) fail("OVERLAP", `Hedef konumda ${describe(t)} parçasında başka bir klip var (${toSeconds(blocked[0].start)} sn).`);
  }
  await moveAll(timeline, targets, to - from);
  return { track: targets[0].track, start: toSeconds(targets[0].start), end: toSeconds(targets[0].end), linked: targets.length - 1, undoSteps: 1 };
}

/** Video clips whose own sound still starts and ends with them. */
async function pairsInSync(timeline) {
  const key = async (e) => `${H.normPath(await H.mediaPathOf(e.item))}|${Math.round(e.start / timeline.tpf)}|${Math.round(e.end / timeline.tpf)}`;
  const sounds = new Set();
  for (const e of await timeline.allItems("audio")) sounds.add(await key(e));
  const pairs = new Set();
  for (const e of await timeline.allItems("video")) if (sounds.has(await key(e))) pairs.add(e);
  return pairs;
}

async function remove(args) {
  const timeline = await H.openTimeline(args);
  const ripple = args.ripple === true;
  /** @type {any[]} */ const entries = [];
  const results = await each(args.items, "items", (i) => ({ kind: i.kind || "video", track: i.track, start: i.start }), async (item, result) => {
    const entry = await timeline.find(H.kindOf(item.kind), item.track, item.start);
    for (const e of [entry, ...(args.linked === true ? await timeline.partners(entry) : [])]) if (!entries.some((x) => x.item === e.item)) entries.push(e);
    result.ok = true;
  });
  if (!entries.length) return { results, removed: 0, rippled: false, undoSteps: 0 };
  const tracks = new Map();
  for (const e of entries) {
    const key = e.kind + e.track;
    if (!tracks.has(key)) tracks.set(key, { kind: e.kind, track: e.track, all: await timeline.items(e.kind, e.track), gone: [] });
    tracks.get(key).gone.push(e);
  }
  const synced = ripple ? [...await pairsInSync(timeline)].filter((e) => !entries.includes(e)).length : 0;
  H.removeEntries(timeline, entries, ripple, "Klip sil");
  let removed = 0, rippled = ripple;
  for (const t of tracks.values()) {
    const now = await timeline.items(t.kind, t.track);
    removed += t.all.length - now.length;
    if (!ripple) continue;
    // Each surviving clip should sit earlier by the length removed before it.
    const left = t.all.filter((e) => !t.gone.includes(e));
    left.forEach((e, i) => {
      const cut = t.gone.filter((g) => g.start < e.start).reduce((sum, g) => sum + g.end - g.start, 0);
      if (!now[i] || Math.abs(now[i].start - (e.start - cut)) > timeline.tpf) rippled = false;
    });
  }
  if (removed !== entries.length) fail("NOT_VERIFIED", `${entries.length} klip silinmek istendi, ${removed} klip silindi. Ctrl+Z ile geri alabilirsiniz.`);
  if (ripple && (await pairsInSync(timeline)).size < synced) {
    return { results, removed, rippled, undoSteps: 1, warning: "Boşluk kapanırken bazı kliplerin görüntüsü ve sesi birbirinden kaydı. Premiere'de Ctrl+Z ile geri alın ve klipleri ripple olmadan silin." };
  }
  return {
    results, removed, rippled, undoSteps: 1,
    ...(ripple && !rippled ? { warning: "Klipler silindi ama boşluklar kapanmadı: aynı aralıkta başka parçalarda klip varken Premiere kaydırma yapmıyor. Kalan klipleri move ile taşıyın." } : {}),
  };
}

/**
 * Premiere 27.0 has no razor action (it is announced for 27.1 and used when
 * present). Otherwise: copy the clip to free space, trim the copy to the
 * second half, trim the original to the first half, bring the copy back.
 */
async function split(args) {
  const timeline = await H.openTimeline(args);
  const { project, tpf } = timeline;
  const at = timeline.snap(H.num(args.at, "at", 0));
  const kind = H.kindOf(args.kind), track = H.trackNo(args.track);
  if (track >= await timeline.count(kind)) fail("TRACK_NOT_FOUND", `${kind === "video" ? "V" : "A"}${track + 1} parçası bu sekansta yok.`);
  const lead = (await timeline.items(kind, track)).find((e) => e.start < at && e.end > at);
  if (!lead) fail("CLIP_NOT_FOUND", `${toSeconds(at)} sn konumunda bölünecek klip yok (ya da tam klip sınırındasınız).`);
  const targets = [lead, ...(args.linked === false ? [] : await timeline.partners(lead))];
  const S = lead.start, E = lead.end;
  const done = async (undoSteps, method) => {
    timeline.refresh();
    const parts = [];
    for (const t of targets) {
      const items = await timeline.items(t.kind, t.track);
      const a = timeline.at(items, S), b = timeline.at(items, at);
      if (!a || !b || Math.abs(a.end - at) > tpf / 2 || Math.abs(b.end - E) > tpf / 2) fail("NOT_VERIFIED", `${describe(t)} parçasında klip beklenen yerden bölünmedi.`);
      const gap = ticksOf(await b.item.getInPoint()) - ticksOf(await a.item.getOutPoint());
      if (Math.abs(gap) > tpf) fail("NOT_VERIFIED", `${describe(t)} parçasında ikinci yarı kaynağın yanlış yerinden başlıyor.`);
      parts.push({ kind: t.kind, track: t.track, parts: [{ index: a.index, start: toSeconds(a.start), end: toSeconds(a.end) }, { index: b.index, start: toSeconds(b.start), end: toSeconds(b.end) }] });
    }
    return { at: toSeconds(at), method, items: parts, undoSteps, ...(method === "clone" && targets.length > 1 ? { warning: "Bölünen ikinci yarının görüntü ve sesi birbirine bağlı olmayabilir." } : {}) };
  };

  /** @type {any} */ const editor = timeline.editor;
  if ("createRazorTrackAction" in editor) {
    const media = ppro.Constants.MediaType;
    await H.commitOne(project, "Böl", () => targets.map((t) => editor.createRazorTrackAction(t.kind === "video" ? media.VIDEO : media.AUDIO, t.track, tickTime(at), false, media.VIDEO)));
    try { return await done(1, "razor"); } catch (error) { return halfDone(error, 1); }
  }

  await assertNormalSpeed(lead.item, "bölme");
  for (const t of targets) {
    if (t.kind !== "video") continue;
    if ((await transitionSpans(timeline, t.track)).some(([from, to]) => to >= E - tpf && from <= E + tpf)) {
      fail("UNSUPPORTED", "Klibin sonunda geçiş var; bu durumda bölme geçişi bozar. Önce geçişi kaldırın ya da Premiere'de Kesme (C) aracıyla bölün.");
    }
  }
  const offset = await parkingOffset(timeline, S, 0);
  let undoSteps = 0;
  try {
    /** @type {any[]} */ const copies = [];
    for (const t of targets) {
      timeline.refresh();
      // Cloning a linked clip may bring its partner along.
      let copy = timeline.at(await timeline.items(t.kind, t.track), S + offset);
      if (!copy) {
        await H.commitOne(project, "Böl (kopya)", () => [timeline.editor.createCloneTrackItemAction(t.item, tickTime(offset), 0, 0, false, false)], () => timeline.renew(t));
        undoSteps++;
        timeline.refresh();
        copy = timeline.at(await timeline.items(t.kind, t.track), S + offset);
      }
      if (!copy) fail("NOT_VERIFIED", "Klibin kopyası oluşturulamadı.");
      copies.push({ ...copy });
    }
    await relocate(timeline, targets, S);
    await H.commitOne(project, "Böl (kırp)", () => [
      ...copies.map((c) => c.item.createSetStartAction(tickTime(at + offset))),
      ...targets.map((t) => t.item.createSetEndAction(tickTime(at))),
    ], () => renewAll(timeline, [...copies, ...targets]));
    undoSteps++;
    await relocate(timeline, copies, at + offset);
    await moveAll(timeline, copies, -offset);
    undoSteps++;
    return await done(undoSteps, "clone");
  } catch (error) { return halfDone(error, undoSteps); }
}

// ---------------------------------------------------------------- markers
const MARKER_COLORS = { green: "GREEN", red: "RED", magenta: "MAGNETA", purple: "MAGNETA", orange: "ORANGE", yellow: "YELLOW", blue: "BLUE", cyan: "CYAN" };

async function addMarkers(args) {
  const timeline = await H.openTimeline(args);
  const { project, tpf } = timeline;
  const markers = await ppro.Markers.getMarkers(timeline.sequence);
  const read = () => H.locked(project, () => Array.from(markers.getMarkers() || []));
  // Markers have an id only since 26.3; before that they are told apart by content.
  const key = (m) => (m.guid ? String(m.guid.toString()) : JSON.stringify([m.getName(), ticksOf(m.getStart()), m.getComments()]));
  /** @type {Map<string, number>} */ const old = new Map();
  for (const m of read()) old.set(key(m), (old.get(key(m)) || 0) + 1);
  /** @type {any[]} */ const jobs = [];
  const results = await each(args.items, "items", (i) => ({ time: i.time }), async (item, result) => {
    const color = item.color == null ? null : MARKER_COLORS[item.color];
    if (item.color != null && !color) fail("INVALID_ARGUMENT", `"${item.color}" işaret rengi desteklenmiyor. Renkler: ${Object.keys(MARKER_COLORS).join(", ")}.`);
    const time = timeline.snap(H.num(item.time, "time", 0));
    const duration = item.duration == null ? 0 : timeline.snap(H.num(item.duration, "duration", 0));
    const name = String(item.name || "Digituva"), comment = `${item.comment ? `${item.comment}\n` : ""}${MARKER_TAG}`;
    jobs.push({ result, time, name, color, error: null, build: () => [markers.createAddMarkerAction(name, ppro.Marker.MARKER_TYPE_COMMENT, tickTime(time), tickTime(duration), comment)] });
  });
  let undoSteps = await H.commitMany(project, "İşaret ekle", jobs);
  settle(jobs);
  // Colour can only be set on a marker that already exists.
  const fresh = read().filter((m) => { const left = old.get(key(m)) || 0; if (left) old.set(key(m), left - 1); return !left; });
  /** @type {any[]} */ const paints = [];
  for (const job of jobs) {
    if (job.error) continue;
    const i = fresh.findIndex((m) => m.getName() === job.name && Math.abs(ticksOf(m.getStart()) - job.time) <= tpf / 2);
    if (i < 0) { reject(job.result, new H.CommandError("NOT_VERIFIED", "İşaret zaman çizelgesinde görünmüyor.")); continue; }
    const [marker] = fresh.splice(i, 1);
    job.result.ok = true;
    if (job.color) {
      const index = Number(ppro.Constants.MarkerColor[job.color]);
      paints.push({ result: job.result, marker, index, error: null, build: () => [marker.createSetColorByIndexAction(index)] });
    }
  }
  undoSteps += await H.commitMany(project, "İşaret rengi", paints);
  for (const p of paints) if (p.error || p.marker.getColorIndex() !== p.index) p.result.warning = "İşaret eklendi ama rengi değişmedi.";
  return { results, added: results.filter((r) => r.ok).length, undoSteps };
}

async function clearMarkers(args) {
  const timeline = await H.openTimeline(args);
  const onlyOurs = args.onlyOurs !== false; // deleting the user's markers must be asked for
  const markers = await ppro.Markers.getMarkers(timeline.sequence);
  const read = () => H.locked(timeline.project, () => Array.from(markers.getMarkers() || []).filter((m) => !onlyOurs || String(m.getComments() || "").includes(MARKER_TAG)));
  const doomed = read();
  if (doomed.length) await H.commitOne(timeline.project, "İşaretleri temizle", () => doomed.map((m) => markers.createRemoveMarkerAction(m)));
  const left = read().length;
  if (left) fail("NOT_VERIFIED", `${left} işaret silinemedi.`);
  return { removed: doomed.length, undoSteps: doomed.length ? 1 : 0 };
}

// ---------------------------------------------------------------- output
/** Size and date of a file, or null when it is not there. Needs fullAccess. */
async function fileStat(path, folder = false) {
  const clean = path.replace(/\\/g, "/"), url = `file:${clean.startsWith("/") ? "" : "/"}${clean}`;
  // The docs do not say whether the URL must be escaped; Turkish user names and spaces make it matter.
  const escaped = encodeURI(url).replace(/#/g, "%23").replace(/\?/g, "%3F");
  for (const candidate of escaped === url ? [url] : [url, escaped]) {
    try {
      /** @type {any} */ const uxp = require("uxp");
      const entry = await uxp.storage.localFileSystem.getEntryWithUrl(candidate);
      if (folder) return { size: 0, modified: 0 };
      const meta = await entry.getMetadata();
      return { size: Number(meta.size) || 0, modified: Number(new Date(meta.dateModified)) || 0 };
    } catch (_) { /* try the other spelling */ }
  }
  return null;
}
async function folderVisible(folder) { return !!(await fileStat(folder.replace(/[\\/]+$/, ""), true)); }
function splitPath(path) {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (cut < 1 || cut === path.length - 1) fail("INVALID_ARGUMENT", `Tam dosya yolu gerekli: ${path}`);
  return [path.slice(0, cut + 1), path.slice(cut + 1)];
}

async function exportFrame(args) {
  const timeline = await H.openTimeline(args);
  const path = H.str(args.path, "path");
  const [folder, file] = splitPath(path);
  if (!/\.(png|jpe?g|bmp|tiff?|gif|tga|dpx|exr)$/i.test(file)) fail("INVALID_ARGUMENT", "Kare dosyası png, jpg, bmp, tif, gif, tga, dpx veya exr olmalı.");
  const time = timeline.snap(H.num(args.time, "time", 0));
  const size = await timeline.sequence.getFrameSize();
  const ratio = size.width / size.height;
  let width = args.width == null ? null : Math.round(H.num(args.width, "width", 16, 16384));
  let height = args.height == null ? null : Math.round(H.num(args.height, "height", 16, 16384));
  if (width == null) width = height == null ? size.width : Math.round(height * ratio);
  if (height == null) height = Math.round(width / ratio);

  const stem = file.replace(/\.[^.]+$/, ""), ext = file.slice(stem.length);
  // Some builds append the extension again, so "a.png.png" is also looked for.
  const candidates = [path, folder + file + ext];
  // Without a view of the folder the file could only time out here; the server looks for it instead.
  const visible = await folderVisible(folder);
  const before = [];
  for (const c of candidates) before.push(await fileStat(c));
  const run = (name) => ppro.Exporter.exportSequenceFrame(timeline.sequence, tickTime(time), name, folder, width, height);
  let done;
  try { done = await run(file); } catch (error) {
    if (!/format/i.test(String(error && error.message))) throw error;
    done = await run(stem);
  }
  if (done === false) fail("EXPORT_FAILED", "Premiere kareyi dışa aktarmadı.");
  if (!visible) return { path, time: toSeconds(time), width, height, verified: false };
  // Premiere answers before the file is on disk (about 2 s later on 26.5).
  let last = -1;
  for (let waited = 0; waited < 20000; waited += 250) {
    for (let i = 0; i < candidates.length; i++) {
      const now = await fileStat(candidates[i]);
      const old = before[i];
      if (!now || !now.size || (old && old.modified === now.modified && old.size === now.size)) continue;
      if (now.size === last) return { path: candidates[i], time: toSeconds(time), width, height };
      last = now.size;
    }
    await wait(250);
  }
  return fail("EXPORT_FAILED", `Premiere kareyi aktardığını söyledi ama dosya oluşmadı: ${path}`);
}

async function exportSequence(args) {
  const { sequence } = await H.openTimeline(args);
  const path = H.str(args.path, "path");
  splitPath(path);
  const mode = args.mode == null ? "ame" : args.mode;
  if (mode !== "ame" && mode !== "now") fail("INVALID_ARGUMENT", `"mode" "ame" veya "now" olmalı.`);
  if (args.preset && !(await fileStat(args.preset))) fail("PRESET_NOT_FOUND", `Dışa aktarma ön ayarı bulunamadı: ${args.preset}`);
  if (await fileStat(path)) fail("FILE_EXISTS", `Bu adda bir dosya zaten var, üzerine yazılmadı: ${path}`);
  const manager = ppro.EncoderManager.getManager();
  if (mode === "ame" && !manager.isAMEInstalled) fail("AME_MISSING", "Adobe Media Encoder kurulu değil. Creative Cloud'dan kurun ya da doğrudan Premiere'den dışa aktarın.");
  const type = mode === "ame" ? ppro.Constants.ExportType.QUEUE_TO_AME : ppro.Constants.ExportType.IMMEDIATELY;
  const accepted = await manager.exportSequence(sequence, type, path, args.preset || undefined, true);
  if (!accepted) fail("EXPORT_FAILED", "Premiere dışa aktarmayı başlatmadı. Ön ayarı ve hedef klasörü kontrol edin.");
  const result = { path, mode, accepted: true, fileExists: mode === "now" ? !!(await fileStat(path)) : false };
  if (mode === "now") return result;
  if (args.startQueue === true && typeof manager.startBatchEncode === "function") return { ...result, queueStarted: !!(await manager.startBatchEncode()) };
  return { ...result, queueStarted: false, note: "İş Media Encoder kuyruğuna eklendi. Kuyruk kendiliğinden başlamazsa Media Encoder'da yeşil Başlat düğmesine basın." };
}

async function setPlayhead(args) {
  const timeline = await H.openTimeline(args);
  const time = timeline.snap(H.num(args.time, "time", 0));
  if ((await timeline.sequence.setPlayerPosition(tickTime(time))) === false) fail("PREMIERE_ERROR", "Premiere oynatma çubuğunu taşımadı.");
  return { time: toSeconds(time) };
}

async function saveProject() {
  const project = await H.getProject();
  if (!(await project.save())) fail("SAVE_FAILED", "Premiere projeyi kaydetmedi.");
  return { path: project.path };
}

/** Everything needed to fix a naming or scale mismatch from afar. No media paths or project names. */
async function diagnostics() {
  // Text values can hold LUT paths or titles, so only their presence is reported.
  const describeSafely = async (project, item) => (await describeComponents(project, item))
    .map((c) => ({ ...c, params: c.params.map((p) => (typeof p.value === "string" ? { ...p, value: "(metin)" } : p)) }));
  /** @type {any} */ const report = { panel: VERSION, host: hostInfo(), problems: [] };
  const attempt = async (name, work) => { try { report[name] = await work(); } catch (error) { report.problems.push(`${name}: ${H.messageOf(error)}`); } };
  await attempt("transitions", async () => Array.from(await ppro.TransitionFactory.getVideoTransitionMatchNames()));
  await attempt("lumetriInstalled", async () => Array.from(await ppro.VideoFilterFactory.getMatchNames()).includes(LUMETRI_MATCH));
  await attempt("razorApi", async () => "createRazorTrackAction" in (await H.openTimeline({})).editor);
  await attempt("sequence", async () => {
    const t = await H.openTimeline({});
    const size = await t.sequence.getFrameSize();
    return { ticksPerFrame: t.tpf, width: size.width, height: size.height, video: await t.count("video"), audio: await t.count("audio") };
  });
  await attempt("videoClip", async () => {
    const t = await H.openTimeline({});
    const all = await t.allItems("video");
    if (!all.length) return null;
    let chosen = all[0];
    for (const e of all.slice(0, 200)) if (await findLumetri(t.project, e.item)) { chosen = e; break; }
    return describeSafely(t.project, chosen.item);
  });
  if (!report.videoClip || !report.videoClip.some((c) => c.matchName === LUMETRI_MATCH)) {
    report.problems.push("Lumetri ayar adları yok: açık sekansta Lumetri eklenmiş bir klip bulunmalı.");
  }
  await attempt("audioClip", async () => {
    const t = await H.openTimeline({});
    const [first] = await t.allItems("audio");
    return first ? describeSafely(t.project, first.item) : null;
  });
  return report;
}

/** @type {Record<string, (args: any) => Promise<any>>} */
const commands = {
  ping, project_info: projectInfo, import_files: importFiles, create_sequence: createSequence, place_clips: placeClips, timeline_info: timelineInfo,
  set_color: setColor, set_transform: setTransform, set_blend: setBlend, add_transitions: addTransitions, add_effect: addEffect,
  list_effects: listEffects, dump_effect_params: dumpEffectParams, set_volume: setVolume, mute_track: muteTrack,
  trim, move, remove, split, add_markers: addMarkers, clear_markers: clearMarkers,
  export_frame: exportFrame, export_sequence: exportSequence, set_playhead: setPlayhead, save_project: saveProject, diagnostics,
  template_target: templateTarget, insert_template: insertTemplate, stash_template: stashTemplate, apply_to_selection: applyToSelection, apply_motion: applyMotion, apply_fx: applyFx,
};

/** Never throws. @returns {Promise<{ok:true,result:any}|{ok:false,error:string,code:string}>} */
async function run(cmd, args) {
  H.waits.until = Date.now() + 24000; // the Claude side stops listening after 38 s
  try {
    if (!Object.prototype.hasOwnProperty.call(commands, cmd)) fail("UNKNOWN_COMMAND", `Panel "${cmd}" komutunu tanımıyor. Eklentiyi güncelleyin.`);
    return { ok: true, result: await commands[cmd](args || {}) };
  } catch (error) {
    return { ok: false, error: H.messageOf(error), code: (error && error.code && String(error.code)) || "PREMIERE_ERROR" };
  }
}

module.exports = { commands, run, VERSION, hostInfo, dbToLevel, LUMETRI_MATCH, MARKER_TAG };
