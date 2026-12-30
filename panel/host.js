"use strict";
// Thin, honest layer over the Premiere UXP API: time maths, transactions,
// timeline lookup and parameter reading. No command logic lives here.

/** @type {import("@adobe/premierepro").premierepro} */
const ppro = require("premierepro");

const TICKS_PER_SECOND = 254016000000;
const UNDO_PREFIX = "Digituva: ";

class CommandError extends Error {
  /** @param {string} code @param {string} message Turkish, shown to the user */
  constructor(code, message) {
    super(message);
    this.name = "CommandError";
    this.code = code;
  }
}

/** @returns {never} */
function fail(code, message) { throw new CommandError(code, message); }

// ---------------------------------------------------------------- time
// Doubles hold ticks exactly up to 2^53, about 9.8 hours of timeline.
const secondsToTicks = (seconds) => Math.round(seconds * TICKS_PER_SECOND);
const ticksToSeconds = (ticks) => ticks / TICKS_PER_SECOND;
const snapTicks = (ticks, ticksPerFrame) => Math.round(ticks / ticksPerFrame) * ticksPerFrame;
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const toSeconds = (ticks) => round6(ticksToSeconds(ticks));
/** @param {number} ticks */
const tickTime = (ticks) => ppro.TickTime.createWithTicks(String(Math.round(ticks)));
/** @param {import("@adobe/premierepro").TickTime} time */
const ticksOf = (time) => Number(time.ticks);

function exactRate(fps) {
  // 23.976 / 29.97 / 59.94 / 119.88 are really n*1000/1001.
  const whole = Math.round(fps);
  const ntsc = (whole * 1000) / 1001;
  return Math.abs(fps - ntsc) < 0.006 && Math.abs(fps - whole) > 0.006 ? ntsc : fps;
}

// ---------------------------------------------------------------- input checks
function num(value, name, min = -Infinity, max = Infinity) {
  if (typeof value !== "number" || !Number.isFinite(value)) fail("INVALID_ARGUMENT", `"${name}" bir sayı olmalı.`);
  if (value < min || value > max) fail("INVALID_ARGUMENT", `"${name}" izin verilen aralığın dışında: ${value}`);
  return value;
}
function trackNo(value, name = "track") {
  if (!Number.isInteger(value) || value < 0 || value > 98) fail("INVALID_ARGUMENT", `"${name}" 0 veya daha büyük bir tam sayı olmalı.`);
  return value;
}
function str(value, name) {
  if (typeof value !== "string" || !value.trim()) fail("INVALID_ARGUMENT", `"${name}" boş olamaz.`);
  return value;
}
function list(value, name) {
  if (!Array.isArray(value) || !value.length) fail("INVALID_ARGUMENT", `"${name}" en az bir öğe içermeli.`);
  return value;
}
function kindOf(value, fallback = "video") {
  if (value == null) return fallback;
  if (value !== "video" && value !== "audio") fail("INVALID_ARGUMENT", `Parça türü "video" veya "audio" olmalı.`);
  return value;
}

function messageOf(error) {
  if (error instanceof CommandError) return error.message;
  if (lostObject(error)) return "Premiere şu an meşgul ve işlemi geri çevirdi. Klip değişmedi; birkaç saniye bekleyip yeniden deneyin.";
  return `Premiere işlemi reddetti: ${(error && error.message) || String(error)}`;
}

// ---------------------------------------------------------------- transactions
/** Run a synchronous read under the project lock and return its value. @template T @param {any} project @param {() => T} fn @returns {T} */
function locked(project, fn) {
  /** @type {any} */ let value;
  /** @type {any} */ let error = null;
  project.lockedAccess(() => {
    try { value = fn(); } catch (e) { error = e || new Error("unknown"); }
  });
  if (error) throw error;
  return value;
}

/**
 * One undoable step. All actions are created first (inside the lock), so a
 * creation failure leaves the project untouched.
 * @param {import("@adobe/premierepro").Project} project
 * @param {string} label @param {() => any[]} build synchronous
 * @param {boolean} [late] create the actions inside the transaction callback, as Adobe's samples do
 */
function commit(project, label, build, late = false) {
  /** @type {any} */ let error = null;
  const make = () => {
    const actions = build();
    for (const action of actions) if (!action) fail("ACTION_REJECTED", `Premiere "${label}" işlemini hazırlayamadı.`);
    return actions;
  };
  const done = locked(project, () => {
    const early = late ? null : make();
    if (early && !early.length) return true;
    const ok = project.executeTransaction((compound) => {
      try {
        for (const action of early || make()) {
          if (compound.addAction(action) === false) fail("ACTION_REJECTED", `Premiere "${label}" işlemini kabul etmedi.`);
        }
      } catch (e) { error = e; throw e; }
    }, UNDO_PREFIX + label);
    if (error) throw error;
    return ok;
  });
  if (!done) fail("TRANSACTION_FAILED", `Premiere "${label}" işlemini uygulamadı.`);
}

/**
 * Premiere 26.3-27.0 sometimes loses the native half of objects a panel holds, for seconds at a time and
 * most often right after a lot of calls (measured on 27.0.1). The action is then refused while it is being
 * created, so nothing has changed and the same step can be repeated with freshly fetched objects.
 */
const lostObject = (error) => /no longer valid|nullptr was dereferenced/i.test(String((error && error.message) || error));
/** Asks a few times in a row for one native object; long steps make dozens of them. @template T @param {() => T} make @returns {T} */
function again(make) {
  for (let left = 3; ; left--) { try { return make(); } catch (error) { if (!left || !lostObject(error)) throw error; } }
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waits = { ms: [60, 250, 600, 1200, 2000, 3000, 4000, 5000], until: Infinity };

/** @typedef {{build: () => any[], renew?: () => Promise<any>, error?: any}} Job */
/**
 * Commit many independent jobs as one undo step. If Premiere refuses the
 * batch, each job is retried alone so one bad clip cannot sink the others.
 * Jobs refused only because of a lost object are repeated after a short rest.
 * @param {any} project @param {string} label @param {Job[]} jobs
 * @returns {Promise<number>} undo steps used
 */
async function commitMany(project, label, jobs) {
  let steps = 0, open = jobs;
  for (let round = 0; open.length; round++) {
    if (round) {
      if (round > waits.ms.length || Date.now() + waits.ms[round - 1] > waits.until) break;
      await pause(waits.ms[round - 1]);
      for (const job of open) {
        try { if (job.renew) await job.renew(); job.error = null; } catch (error) { job.error = error; }
      }
    }
    const ready = open.filter((job) => !job.error), late = round % 2 === 1;
    if (ready.length) {
      try {
        commit(project, label, () => ready.reduce((all, job) => all.concat(job.build()), /** @type {any[]} */ ([])), late);
        steps++;
      } catch (error) {
        if (ready.length === 1) ready[0].error = error;
        else for (const job of ready) { try { commit(project, label, job.build, late); steps++; } catch (own) { job.error = own; } }
      }
    }
    open = open.filter((job) => job.error && lostObject(job.error));
  }
  return steps;
}
/** One step that waits out the same trouble. @param {any} project @param {string} label @param {() => any[]} build @param {() => Promise<any>} [renew] */
async function commitOne(project, label, build, renew) {
  /** @type {Job} */ const job = { build, renew, error: null };
  await commitMany(project, label, [job]);
  if (job.error) throw job.error;
}

// ---------------------------------------------------------------- project
/** @typedef {import("@adobe/premierepro").Project} Project @typedef {import("@adobe/premierepro").Sequence} Sequence */
/** @returns {Promise<Project>} */
async function getProject() {
  const project = await ppro.Project.getActiveProject();
  return project || fail("NO_PROJECT", "Açık bir Premiere projesi yok. Önce bir proje açın.");
}

/** Media length and start in ticks. The getters came with 26.5; 25.6 only has promise properties. */
async function mediaTimes(media) {
  if (typeof media.getDuration === "function") return { start: ticksOf(media.getStart()), duration: ticksOf(media.getDuration()) };
  return { start: ticksOf(await media.start), duration: ticksOf(await media.duration) };
}

const guidText = (object) => String(object.guid.toString());

/** Accepts a sequence id or name; defaults to the active sequence. @param {Project} project @returns {Promise<Sequence>} */
async function getSequence(project, wanted) {
  const active = await project.getActiveSequence();
  if (wanted == null || wanted === "") {
    return active || fail("NO_SEQUENCE", "Açık bir sekans yok. Önce bir sekans açın veya oluşturun.");
  }
  const all = Array.from((await project.getSequences()) || []);
  const byId = all.find((s) => guidText(s) === String(wanted));
  if (byId) return byId;
  if (active && active.name === wanted) return active;
  const named = all.filter((s) => s.name === wanted);
  if (named.length === 1) return named[0];
  if (named.length > 1) fail("AMBIGUOUS_SEQUENCE", `"${wanted}" adında birden fazla sekans var; sekans kimliğini kullanın.`);
  return fail("SEQUENCE_NOT_FOUND", `"${wanted}" sekansı bulunamadı.`);
}

/** @param {Sequence} sequence */
async function ticksPerFrameOf(sequence) {
  const base = Number(await sequence.getTimebase());
  if (base > 0) return base;
  const rate = (await sequence.getSettings()).getVideoFrameRate();
  if (rate && rate.value > 0) return Math.round(TICKS_PER_SECOND / exactRate(rate.value));
  return fail("NO_TIMEBASE", "Sekansın kare hızı okunamadı.");
}

/** Everything a timeline command needs. */
async function openTimeline(args) {
  const project = await getProject();
  const sequence = await getSequence(project, args && args.sequence);
  const tpf = await ticksPerFrameOf(sequence);
  return new Timeline(project, sequence, tpf);
}

/**
 * @typedef {{item:import("@adobe/premierepro").VideoClipTrackItem, kind:"video"|"audio", track:number, index:number, start:number, end:number, place?:number}} Entry
 * start/end are timeline ticks.
 */
class Timeline {
  /** @param {Project} project @param {Sequence} sequence @param {number} tpf ticks per frame */
  constructor(project, sequence, tpf) {
    this.project = project;
    this.sequence = sequence;
    this.tpf = tpf;
    /** @type {Map<string, Entry[]>} */
    this.cache = new Map();
  }
  get editor() { return ppro.SequenceEditor.getEditor(this.sequence); }
  snap(seconds) { return snapTicks(secondsToTicks(seconds), this.tpf); }
  /** Forget cached items; call after every mutation. */
  refresh() { this.cache.clear(); }
  /** @returns {Promise<number>} */
  count(kind) { return kind === "video" ? this.sequence.getVideoTrackCount() : this.sequence.getAudioTrackCount(); }
  /** @returns {Promise<any>} VideoTrack or AudioTrack */
  track(kind, index) { return kind === "video" ? this.sequence.getVideoTrack(index) : this.sequence.getAudioTrack(index); }

  /** @returns {Promise<Entry[]>} */
  async items(kind, index) {
    const key = kind + index;
    const known = this.cache.get(key);
    if (known) return known;
    const track = await this.track(kind, index);
    const raw = Array.from(track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false) || []);
    const entries = [];
    for (const [place, item] of raw.entries()) {
      entries.push({ item, kind, track: index, index: 0, place, start: ticksOf(await item.getStartTime()), end: ticksOf(await item.getEndTime()) });
    }
    entries.sort((a, b) => a.start - b.start);
    entries.forEach((entry, i) => { entry.index = i; });
    this.cache.set(key, entries);
    return entries;
  }
  /** @returns {Promise<Entry[]>} */
  async allItems(kind) {
    const out = [];
    const total = await this.count(kind);
    for (let i = 0; i < total; i++) out.push(...await this.items(kind, i));
    return out;
  }
  /** Find the clip whose start is within half a frame of `startSeconds`. */
  async find(kind, trackIndex, startSeconds) {
    trackNo(trackIndex);
    num(startSeconds, "start");
    const label = `${kind === "video" ? "V" : "A"}${trackIndex + 1}`;
    if (trackIndex >= await this.count(kind)) fail("TRACK_NOT_FOUND", `${label} parçası bu sekansta yok.`);
    return this.at(await this.items(kind, trackIndex), secondsToTicks(startSeconds))
      || fail("CLIP_NOT_FOUND", `${label} parçasında ${startSeconds} sn konumunda başlayan klip yok.`);
  }
  /** Fetches the clip behind an entry again; the old handle may have died. */
  async renew(entry) {
    const track = await this.track(entry.kind, entry.track);
    const all = () => Array.from(track.getTrackItems(ppro.Constants.TrackItemType.CLIP, false) || []);
    const right = async (item) => !!item && Math.abs(ticksOf(await item.getStartTime()) - entry.start) <= this.tpf / 2;
    let place = entry.place;
    const first = all();
    if (place == null || !(await right(first[place]))) {
      place = -1;
      for (let i = 0; i < first.length && place < 0; i++) if (await right(first[i])) place = i;
      if (place < 0) fail("CLIP_NOT_FOUND", "Klip bu sırada yerinden oynadı; yeniden deneyin.");
    }
    entry.place = place;
    entry.item = all()[place];
    return entry;
  }
  /** Same for the parameters of planned writes. */
  async renewWrites(entry, writes) {
    await this.renew(entry);
    const chain = await entry.item.getComponentChain();
    locked(this.project, () => {
      for (const w of writes) {
        const at = paramPlace.get(w.param);
        if (!at) continue;
        w.param = chain.getComponentAtIndex(at[0]).getParam(at[1]);
        paramPlace.set(w.param, at);
      }
    });
  }
  at(entries, startTicks) {
    let best = null;
    for (const entry of entries) {
      const gap = Math.abs(entry.start - startTicks);
      if (gap <= this.tpf / 2 + 1 && (!best || gap < Math.abs(best.start - startTicks))) best = entry;
    }
    return best;
  }
  /** Items on a track that overlap [from, to), ignoring `except`. */
  async overlapping(kind, trackIndex, from, to, except = []) {
    const skip = new Set(except.map((e) => e.item));
    return (await this.items(kind, trackIndex)).filter((e) => !skip.has(e.item) && e.start < to - 1 && e.end > from + 1);
  }
  /** Audio (or video) items that share source file, start and end: the linked partner. */
  async partners(entry) {
    const path = normPath(await mediaPathOf(entry.item));
    if (!path) return [];
    const other = entry.kind === "video" ? "audio" : "video";
    const out = [];
    for (const candidate of await this.allItems(other)) {
      if (Math.abs(candidate.start - entry.start) > this.tpf / 2 || Math.abs(candidate.end - entry.end) > this.tpf / 2) continue;
      if (normPath(await mediaPathOf(candidate.item)) === path) out.push(candidate);
    }
    return out;
  }
}

/** @param {Timeline} timeline @param {Entry[]} entries
 * Remove track items in one step. The selection is only valid inside its callback. */
function removeEntries(timeline, entries, ripple, label) {
  if (!entries.length) return;
  const kinds = new Set(entries.map((e) => e.kind));
  const type = kinds.size > 1 ? ppro.Constants.MediaType.ANY
    : kinds.has("video") ? ppro.Constants.MediaType.VIDEO : ppro.Constants.MediaType.AUDIO;
  let committed = false;
  /** @type {any} */ let error = null;
  timeline.project.lockedAccess(() => {
    try {
      ppro.TrackItemSelection.createEmptySelection((selection) => {
        try {
          for (const entry of entries) selection.addItem(entry.item, true);
          const action = timeline.editor.createRemoveItemsAction(selection, !!ripple, type, false);
          committed = timeline.project.executeTransaction((compound) => {
            if (compound.addAction(action) === false) fail("ACTION_REJECTED", `Premiere "${label}" işlemini kabul etmedi.`);
          }, UNDO_PREFIX + label);
        } catch (e) { error = e; }
      });
    } catch (e) { error = error || e; }
  });
  timeline.refresh();
  if (error) throw error;
  if (!committed) fail("TRANSACTION_FAILED", `Premiere "${label}" işlemini uygulamadı.`);
}

// ---------------------------------------------------------------- project items
/** Windows paths: case-insensitive, either slash, optional \\?\ prefix. */
function normPath(path) {
  if (!path) return "";
  const clean = String(path).replace(/^\\\\\?\\/, "").replace(/\\/g, "/").normalize("NFC");
  return /^[a-z]:\//i.test(clean) || clean.startsWith("//") ? clean.toLowerCase() : clean;
}

/** @param {import("@adobe/premierepro").VideoClipTrackItem} trackItem */
async function mediaPathOf(trackItem) {
  try {
    const projectItem = await trackItem.getProjectItem();
    if (!projectItem) return "";
    return (await ppro.ClipProjectItem.cast(projectItem).getMediaFilePath()) || "";
  } catch (_) { return ""; } // titles, adjustment layers and nests have no file
}

const isFolder = (item) => item.type === ppro.ProjectItem.TYPE_BIN || item.type === ppro.ProjectItem.TYPE_ROOT;

// Some views returned by Premiere 26.5 have no getId until they are cast.
const asProjectItem = (item) => ("getId" in item ? item : ppro.ProjectItem.cast(item));

/** Flat list of project media. @param {Project} project @returns {Promise<{id:string,name:string,path:string,bin:string,item:import("@adobe/premierepro").ProjectItem,clip:import("@adobe/premierepro").ClipProjectItem,isSequence:boolean}[]>} */
async function listProjectItems(project) {
  const out = [];
  const walk = async (folder, bin) => {
    for (const raw of Array.from((await folder.getItems()) || [])) {
      if (isFolder(raw)) {
        await walk(ppro.FolderItem.cast(raw), bin ? `${bin}/${raw.name}` : raw.name);
        continue;
      }
      const item = asProjectItem(raw);
      let clip = null, path = "", isSequence = false;
      try {
        clip = ppro.ClipProjectItem.cast(raw);
        isSequence = !!(await clip.isSequence());
        if (!isSequence) path = (await clip.getMediaFilePath()) || "";
      } catch (_) { /* no media behind this item */ }
      out.push({ id: String(item.getId()), name: raw.name, path, bin, item, clip, isSequence });
    }
  };
  await walk(await project.getRootItem(), "");
  return out;
}

/** Find or create a bin path such as "Digituva Kurgu/Başlıklar". @param {Project} project */
async function ensureBin(project, path) {
  let folder = await project.getRootItem();
  for (const name of String(path).split("/").map((s) => s.trim()).filter(Boolean)) {
    const find = async () => Array.from((await folder.getItems()) || []).find((i) => i.type === ppro.ProjectItem.TYPE_BIN && i.name === name);
    let next = await find();
    if (!next) {
      const parent = folder;
      await commitOne(project, "Klasör oluştur", () => [parent.createBinAction(name, false)]);
      next = await find();
    }
    if (!next) fail("BIN_FAILED", `"${name}" klasörü oluşturulamadı.`);
    folder = ppro.FolderItem.cast(next);
  }
  return folder;
}

// ---------------------------------------------------------------- components
/** Where a component or parameter sits on its clip, so it can be fetched again. */
const componentPlace = new WeakMap();
/** @type {WeakMap<any, number[]>} */ const paramPlace = new WeakMap();
/** @returns {Promise<{index:number, component:import("@adobe/premierepro").Component, matchName:string}[]>} */
async function componentsOf(project, item) {
  const chain = await item.getComponentChain();
  if (!chain) return [];
  const raw = locked(project, () => {
    const all = [];
    for (let i = 0; i < chain.getComponentCount(); i++) all.push(chain.getComponentAtIndex(i));
    return all;
  });
  const out = [];
  for (let i = 0; i < raw.length; i++) componentPlace.set(raw[i], i);
  for (let i = 0; i < raw.length; i++) out.push({ index: i, component: raw[i], matchName: String(await raw[i].getMatchName()) });
  return out;
}

/** @returns {{index:number, name:string, param:import("@adobe/premierepro").ComponentParam}[]} @param {any} project @param {import("@adobe/premierepro").Component} component */
function paramsOf(project, component) {
  return locked(project, () => {
    const all = [];
    for (let i = 0; i < component.getParamCount(); i++) {
      const param = component.getParam(i);
      if (!param) continue;
      if (componentPlace.has(component)) paramPlace.set(param, [componentPlace.get(component), i]);
      all.push({ index: i, name: String(param.displayName || ""), param });
    }
    return all;
  });
}

/** Unwraps Keyframe / PointKeyframe / {value:{value}} / PointF / [x,y]. */
function plain(value) {
  let v = value;
  for (let depth = 0; depth < 4; depth++) {
    if (v == null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(Number);
    if ("value" in v) { v = v.value; continue; }
    if ("x" in v && "y" in v) return [Number(v.x), Number(v.y)];
    if ("red" in v) return { red: v.red, green: v.green, blue: v.blue, alpha: v.alpha };
    return undefined;
  }
  return undefined;
}
const readParam = async (param) => plain(await param.getStartValue());

function sameValue(a, b, tolerance = 0.01) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i], tolerance));
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= Math.max(tolerance, Math.abs(b) * 1e-5);
  return a === b;
}

module.exports = { mediaTimes,
  ppro, CommandError, fail, messageOf, TICKS_PER_SECOND, secondsToTicks, ticksToSeconds, snapTicks, toSeconds, tickTime, ticksOf,
  exactRate, num, trackNo, str, list, kindOf, locked, commit, commitMany, commitOne, waits, again, getProject, getSequence, openTimeline, ticksPerFrameOf,
  Timeline, guidText, removeEntries, normPath, mediaPathOf, listProjectItems, ensureBin, asProjectItem, componentsOf, paramsOf, plain, readParam, sameValue,
};
