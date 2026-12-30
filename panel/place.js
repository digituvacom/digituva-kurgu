"use strict";
// create_sequence and place_clips: the two commands that build a timeline.
const H = require("./host.js");
const { ppro, fail, tickTime, toSeconds, secondsToTicks, snapTicks, ticksOf } = H;

const AUDIO_ONLY = /\.(wav|mp3|aac|m4a|aif|aiff|flac|ogg|wma|bwf)$/i;
const STILL = /\.(png|jpe?g|tiff?|psd|bmp|gif|webp|heic|exr|dpx|tga|ai|eps)$/i;
const MINUTE = 60 * H.TICKS_PER_SECOND;

async function createSequence(args) {
  const wantedName = H.str(args.name, "name").trim();
  const width = args.width == null ? null : H.num(args.width, "width", 16, 16384);
  const height = args.height == null ? null : H.num(args.height, "height", 16, 16384);
  const fps = args.fps == null ? null : H.num(args.fps, "fps", 1, 240);
  const project = await H.getProject();
  const taken = new Set(Array.from((await project.getSequences()) || []).map((s) => s.name));
  let name = wantedName;
  for (let i = 2; taken.has(name); i++) name = `${wantedName} (${i})`;

  let sequence;
  if (args.basedOnPath) {
    const wanted = H.normPath(args.basedOnPath);
    const found = (await H.listProjectItems(project)).find((i) => i.path && H.normPath(i.path) === wanted);
    if (!found) fail("NOT_IMPORTED", `Örnek klip projede yok: ${args.basedOnPath}. Önce import_files ile içe aktarın.`);
    sequence = await project.createSequenceFromMedia(name, [found.clip]);
    if (!sequence) fail("SEQUENCE_FAILED", "Premiere yeni sekansı oluşturmadı.");
    // Creating from media also places that clip; the new sequence must start empty.
    const timeline = new H.Timeline(project, sequence, await H.ticksPerFrameOf(sequence));
    H.removeEntries(timeline, [...await timeline.allItems("video"), ...await timeline.allItems("audio")], false, "Yeni sekansı boşalt");
    if ((await timeline.allItems("video")).length || (await timeline.allItems("audio")).length) {
      fail("SEQUENCE_FAILED", `"${name}" oluşturuldu ama içindeki örnek klip kaldırılamadı.`);
    }
  } else {
    sequence = await project.createSequence(name);
    if (!sequence) fail("SEQUENCE_FAILED", "Premiere yeni sekansı oluşturmadı.");
  }

  const settings = await sequence.getSettings();
  let changed = false;
  if (fps != null) {
    const rate = ppro.FrameRate.createWithValue(H.exactRate(fps));
    if (settings.setVideoFrameRate(rate) === false) fail("SETTINGS_REJECTED", `Premiere ${fps} fps ayarını kabul etmedi.`);
    changed = true;
  }
  if (width != null || height != null) {
    const now = await settings.getVideoFrameRect();
    const rect = new ppro.RectF();
    rect.width = width == null ? now.width : width;
    rect.height = height == null ? now.height : height;
    if ((await settings.setVideoFrameRect(rect)) === false) fail("SETTINGS_REJECTED", `Premiere ${rect.width}x${rect.height} boyutunu kabul etmedi.`);
    changed = true;
  }
  if (changed) await H.commitOne(project, "Sekans ayarları", () => [sequence.createSetSettingsAction(settings)]);
  await project.setActiveSequence(sequence);

  // Report what Premiere really stored, not what was asked for.
  const size = await sequence.getFrameSize();
  const actualFps = round3(H.TICKS_PER_SECOND / await H.ticksPerFrameOf(sequence));
  const warnings = [];
  if (fps != null && Math.abs(actualFps - H.exactRate(fps)) > 0.01) warnings.push(`Kare hızı ${fps} yerine ${actualFps} oldu.`);
  if ((width != null && size.width !== width) || (height != null && size.height !== height)) {
    warnings.push(`Görüntü boyutu ${width || "?"}x${height || "?"} yerine ${size.width}x${size.height} oldu.`);
  }
  return { id: H.guidText(sequence), name: sequence.name, width: size.width, height: size.height, fps: actualFps, warnings };
}
const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Project-item marks are absolute (camera timecode) or relative to media start
 * depending on the item; the docs do not say. An item whose own marks sit
 * beyond its duration can only be absolute.
 */
function markBase(mediaStart, mediaDuration, markIn, markOut) {
  if (!(mediaStart > 0) || !(mediaDuration > 0)) return 0;
  return markIn >= mediaStart - 1 && markOut > mediaDuration + 1 ? mediaStart : 0;
}

/** @param {Awaited<ReturnType<typeof H.listProjectItems>>[number]} found */
async function readSource(found) {
  const { clip } = found;
  const audioOnly = AUDIO_ONLY.test(found.path), still = STILL.test(found.path);
  const type = audioOnly ? ppro.Constants.MediaType.AUDIO : ppro.Constants.MediaType.VIDEO;
  const read = async () => [ticksOf(await clip.getInPoint(type)), ticksOf(await clip.getOutPoint(type))];
  const [markIn, markOut] = await read();
  let start = 0, duration = 0, frame = 0;
  try {
    ({ start, duration } = await H.mediaTimes(await clip.getMedia()));
  } catch (_) { /* unknown length: range is checked by readback */ }
  if (!audioOnly) {
    try {
      const rate = (await clip.getFootageInterpretation()).getFrameRate();
      if (rate > 0) frame = H.TICKS_PER_SECOND / H.exactRate(rate);
    } catch (_) { /* keep unsnapped */ }
  }
  const base = markBase(start, duration, markIn, markOut);
  const unmarked = markIn < 0 || markOut <= markIn || (Math.abs(markIn - base) < 2 && duration > 0 && Math.abs(markOut - base - duration) < 2);
  return { ...found, audioOnly, still, frame, duration: still ? 0 : duration, base, read, markIn, markOut, unmarked };
}

/** Lowest track index from which every track upward is free in [from, to). */
async function freeFrom(timeline, kind, from, to, planned) {
  const total = await timeline.count(kind);
  let free = total;
  for (let i = total - 1; i >= 0; i--) {
    if ((await timeline.overlapping(kind, i, from, to)).length) break;
    free = i;
  }
  for (const p of planned) if (p.track >= free && p.from < to && p.to > from) free = p.track + 1;
  return free;
}

/** Creates missing tracks. Only insert is documented to do this, so a clip is parked past the end and removed again. */
async function ensureTracks(timeline, needVideo, needAudio, sources, parking) {
  let used = 0, parked = false;
  const wants = [["video", needVideo, sources.filter((s) => !s.audioOnly)], ["audio", needAudio, sources.filter((s) => !s.still)]];
  try {
    for (const [kind, need, candidates] of /** @type {["video"|"audio", number, any[]][]} */ (wants)) {
      for (const source of candidates.slice(0, 6)) {
        for (;;) {
          const before = await timeline.count(kind);
          if (before >= need) break;
          let grew = false;
          // The docs say "greater than the number of existing tracks", which can
          // be read as either index; the second is tried only if the first did nothing.
          for (const index of [before, before + 1]) {
            const v = kind === "video" ? index : 0, a = kind === "audio" ? index : 0;
            await H.commitOne(timeline.project, "Parça ekle", () => [
              timeline.editor.createInsertProjectItemAction(source.item, tickTime(parking), v, a, true),
            ]);
            parked = true;
            grew = await timeline.count(kind) > before;
            await clearParking(timeline, parking);
            parked = false; used += 2;
            if (grew) break;
          }
          if (!grew) break; // this clip has no such stream; try the next
        }
      }
      if (await timeline.count(kind) < need) {
        fail("UNSUPPORTED", `${kind === "video" ? "Video" : "Ses"} parçası eklenemedi. Premiere'de sekansa elle ${need}. ${kind === "video" ? "video" : "ses"} parçasını ekleyip yeniden deneyin.`);
      }
    }
  } finally {
    if (parked) { await clearParking(timeline, parking); used++; }
  }
  return used;
}
async function clearParking(timeline, parking) {
  timeline.refresh();
  const junk = [...await timeline.allItems("video"), ...await timeline.allItems("audio")].filter((e) => e.start >= parking - 1);
  H.removeEntries(timeline, junk, false, "Geçici klibi kaldır");
}

async function placeClips(args) {
  const requests = H.list(args.clips, "clips");
  const timeline = await H.openTimeline(args);
  const { project, tpf } = timeline;
  /** @type {any[]} */
  const results = requests.map((c) => ({ ref: null, start: c && c.start, end: null, ok: false }));

  // 1. Validate and convert to ticks. A bad clip is reported, the rest go on.
  const byPath = new Map();
  for (const item of await H.listProjectItems(project)) {
    if (item.path && !byPath.has(H.normPath(item.path))) byPath.set(H.normPath(item.path), item);
  }
  const sources = new Map();
  /** @type {any[]} */ const plan = [];
  for (let i = 0; i < requests.length; i++) {
    try {
      const c = requests[i] || {};
      const key = H.normPath(H.str(c.path, "path"));
      if (!byPath.has(key)) fail("NOT_IMPORTED", `Klip projede yok: ${c.path}. Önce import_files ile içe aktarın.`);
      if (!sources.has(key)) sources.set(key, await readSource(byPath.get(key)));
      const source = sources.get(key);
      const inSec = c.in == null ? 0 : H.num(c.in, "in", 0);
      const outSec = c.out == null ? H.toSeconds(source.duration) : H.num(c.out, "out", 0);
      if (outSec <= inSec) fail("INVALID_ARGUMENT", `Klip için geçerli bir çıkış noktası gerekli (in ${inSec}, out ${outSec}).`);
      const from = timeline.snap(H.num(c.start, "start", 0));
      let to = timeline.snap(c.start + (outSec - inSec)); // snap the end, so back-to-back clips meet exactly
      if (to - from < tpf) fail("INVALID_ARGUMENT", "Klip bir kareden kısa.");
      const inTicks = source.frame ? snapTicks(secondsToTicks(inSec), source.frame) : secondsToTicks(inSec);
      if (source.duration) {
        if (inTicks >= source.duration) fail("OUT_OF_RANGE", `Giriş noktası (${inSec} sn) klibin süresini (${H.toSeconds(source.duration)} sn) aşıyor.`);
        const spare = source.duration - inTicks;
        if (to - from > spare + 2 * tpf) fail("OUT_OF_RANGE", `Çıkış noktası (${outSec} sn) klibin süresini (${H.toSeconds(source.duration)} sn) aşıyor.`);
        if (to - from > spare) to = from + Math.floor(spare / tpf) * tpf; // rounding only
      }
      const wantsAudio = source.audioOnly || (c.keepAudio === true && !source.still);
      if (!source.audioOnly) H.trackNo(c.videoTrack, "videoTrack");
      if (wantsAudio) H.trackNo(c.audioTrack, "audioTrack");
      plan.push({ i, source, from, to, inTicks, wantsAudio, video: source.audioOnly ? null : c.videoTrack, audio: wantsAudio ? c.audioTrack : null, name: c.name, item: source.item });
    } catch (error) { note(results[i], error); }
  }
  if (!plan.length) return finish(0);

  // 2. Tracks. The stream a clip does not need still has to land somewhere, and
  // overwrite would destroy whatever is there. It goes to a free lane above
  // everything (multi-channel audio spills upward) and is removed afterwards.
  let end = ticksOf(await timeline.sequence.getEndTime());
  for (const p of plan) end = Math.max(end, p.to);
  const parking = snapTicks(end + MINUTE, tpf);
  let undoSteps = 0;
  // Overwriting is never silent: a clip that would land on something is refused
  // unless the caller asked for it.
  if (args.overwrite !== true) {
    for (const p of [...plan]) {
      try { undoSteps += await assertFree(timeline, p, parking); } catch (error) { note(results[p.i], error); plan.splice(plan.indexOf(p), 1); }
    }
    if (!plan.length) return finish(undoSteps);
  }
  const plannedAudio = plan.filter((p) => p.audio != null).map((p) => ({ track: p.audio, from: p.from, to: p.to }));
  const plannedVideo = plan.filter((p) => p.video != null).map((p) => ({ track: p.video, from: p.from, to: p.to }));
  let needVideo = 0, needAudio = 0;
  for (const p of plan) {
    if (p.video == null) {
      // No picture to park: any free lane, existing if possible.
      p.laneVideo = await freeFrom(timeline, "video", p.from, p.to, plannedVideo);
    } else { p.laneVideo = p.video; needVideo = Math.max(needVideo, p.video + 1); }
    if (p.audio == null) {
      p.laneAudio = await freeFrom(timeline, "audio", p.from, p.to, plannedAudio);
      plannedAudio.push({ track: p.laneAudio, from: p.from, to: p.to });
      if (!p.source.still) needAudio = Math.max(needAudio, p.laneAudio + 1);
    } else { p.laneAudio = p.audio; needAudio = Math.max(needAudio, p.audio + 1); }
  }
  const ordered = [...plan].sort((a, b) => Number(b.wantsAudio) - Number(a.wantsAudio)).map((p) => p.source);
  try {
    // Silent sources cannot open an audio lane, and then none is needed.
    undoSteps += await ensureTracks(timeline, needVideo, plan.some((p) => p.wantsAudio) ? Math.max(0, ...plan.filter((p) => p.wantsAudio).map((p) => p.audio + 1)) : 0, [...new Set(ordered)], parking);
    try { undoSteps += await ensureTracks(timeline, 0, needAudio, [...new Set(ordered)], parking); } catch (error) { if (error.code !== "UNSUPPORTED") throw error; }
  } catch (error) {
    for (const p of plan) note(results[p.i], error);
    return finish(undoSteps);
  }

  // 3. Marks live on the project item, so one source can appear once per round.
  timeline.refresh();
  const known = new Set((await timeline.allItems("audio")).map((e) => `${e.track}:${e.start}:${e.end}`));
  for (const round of makeRounds(plan)) {
    try {
      undoSteps += await H.commitMany(project, "Klip aralıkları", round.map((p) => markJob(p, 0)));
      // Some builds floor a mark on an exact frame boundary to the frame before.
      const early = [];
      for (const p of round) if (!p.error && await markedEarly(p, tpf)) early.push(p);
      if (early.length) undoSteps += await H.commitMany(project, "Klip aralıkları", early.map((p) => markJob(p, (p.source.frame || tpf) / 4)));
      const ready = round.filter((p) => !p.error);
      const jobs = ready.map((p) => ({ p, error: null, build: () => [timeline.editor.createOverwriteItemAction(p.item, tickTime(p.from), p.laneVideo, p.laneAudio)] }));
      undoSteps += await H.commitMany(project, "Klipleri yerleştir", jobs);
      for (const job of jobs) if (job.error) job.p.error = job.error;
    } catch (error) {
      for (const p of round) p.error = p.error || error;
    }
  }
  // 4. Put the user's own marks back, whatever happened above.
  const restore = [...sources.values()].filter((s) => plan.some((p) => p.source === s)).map((s) => restoreJob(s, 0));
  undoSteps += await H.commitMany(project, "Klip işaretlerini geri yükle", restore);
  // The same flooring as above would move the user's marks a frame earlier on every call.
  const drifted = [];
  for (const job of restore) if (!job.error && !(await marksBack(job.source, tpf))) drifted.push(restoreJob(job.source, (job.source.frame || tpf) / 4));
  undoSteps += await H.commitMany(project, "Klip işaretlerini geri yükle", drifted);
  for (const job of drifted) if (!job.error && !(await marksBack(job.source, tpf))) job.error = new Error("marks");
  const warnings = [...restore, ...drifted].some((r) => r.error) ? ["Bazı kaynak kliplerin giriş/çıkış işaretleri eski haline döndürülemedi."] : [];

  // 5. Drop unwanted sound, then check every clip on the real timeline.
  timeline.refresh();
  const unwanted = [], spill = [];
  for (const entry of await timeline.allItems("audio")) {
    if (known.has(`${entry.track}:${entry.start}:${entry.end}`)) continue;
    const owner = await ownerOf(plan, entry, tpf);
    if (!owner) continue;
    if (!owner.wantsAudio) unwanted.push(entry);
    else if (entry.track !== owner.audio) spill.push(entry);
  }
  if (unwanted.length) {
    H.removeEntries(timeline, unwanted, false, "İstenmeyen sesi kaldır");
    undoSteps++;
  }
  if (spill.length) warnings.push(`${spill.length} klibin ek ses kanalları başka ses parçalarına da yerleşti (çok kanallı kayıt).`);
  undoSteps += await closeFrameGaps(timeline, plan);
  timeline.refresh();
  const renames = [];
  for (const p of plan) {
    const result = results[p.i];
    if (p.error) { note(result, p.error); continue; }
    const kind = p.video == null ? "audio" : "video";
    const track = p.video == null ? p.audio : p.video;
    const label = `${kind === "video" ? "V" : "A"}${track + 1}`;
    const entry = track < await timeline.count(kind) ? timeline.at(await timeline.items(kind, track), p.from) : null;
    if (!entry || H.normPath(await H.mediaPathOf(entry.item)) !== H.normPath(p.source.path)) {
      note(result, new H.CommandError("NOT_PLACED", `Klip ${label} parçasında istenen yere yerleşmedi (${H.toSeconds(p.from)} sn).`));
      continue;
    }
    p.entry = entry;
    result.ref = `${kind === "video" ? "v" : "a"}${track}:${entry.index}`;
    result.start = toSeconds(entry.start);
    result.end = toSeconds(entry.end);
    if (Math.abs(entry.end - p.to) > Math.max(tpf, p.source.frame) + 1) {
      note(result, new H.CommandError("WRONG_LENGTH", `Klibin süresi beklenenden farklı: ${toSeconds(entry.end - entry.start)} sn (istenen ${toSeconds(p.to - p.from)} sn).`));
      continue;
    }
    if (p.to - entry.end > tpf / 2) result.warning = "Klip bir kare kısa kaldı; sonunda siyah kare görünebilir.";
    const gotIn = ticksOf(await entry.item.getInPoint());
    const tolerance = Math.max(tpf, p.source.frame) + 1;
    if (!p.source.still && Math.abs(gotIn - p.inTicks) > tolerance && Math.abs(gotIn - p.inTicks - p.source.base) > tolerance) {
      note(result, new H.CommandError("WRONG_RANGE", `Klip yanlış yerden başlıyor: kaynakta ${toSeconds(gotIn)} sn (istenen ${toSeconds(p.inTicks)} sn).`));
      continue;
    }
    if (kind === "video" && p.wantsAudio) {
      const sound = p.audio < await timeline.count("audio") ? timeline.at(await timeline.items("audio", p.audio), p.from) : null;
      if (sound) result.audioRef = `a${p.audio}:${sound.index}`;
      else result.warning = "Bu klibin sesi yok ya da ses parçasına yerleşmedi.";
    }
    if (p.silent) result.warning = "Bu klibin sesi yok; yalnız görüntüsü kondu.";
    result.ok = true;
    if (typeof p.name === "string" && p.name.trim()) renames.push({ result, error: null, renew: () => timeline.renew(entry), build: () => [entry.item.createSetNameAction(p.name.trim())] });
  }
  undoSteps += await H.commitMany(project, "Klip adları", renames);
  for (const r of renames) if (r.error) r.result.warning = "Klibin adı değiştirilemedi.";
  return finish(undoSteps, warnings);

  function finish(steps, notes = /** @type {string[]} */ ([])) { return { placed: results, undoSteps: steps, warnings: notes }; }
}

/**
 * Marks sit on source frames. When the source and sequence rates differ, the
 * placed clip can end a frame before the next one starts: a black flash. Pull
 * such ends to the planned frame; a clip is never pushed into its neighbour.
 */
async function closeFrameGaps(timeline, plan) {
  timeline.refresh();
  const jobs = [];
  for (const p of plan) {
    if (p.error) continue;
    for (const [kind, first] of /** @type {["video"|"audio", number|null][]} */ ([["video", p.video], ["audio", p.audio]])) {
      if (first == null) continue;
      const total = await timeline.count(kind);
      for (let i = first; i < (kind === "audio" ? total : Math.min(total, first + 1)); i++) {
        const row = await timeline.items(kind, i), entry = timeline.at(row, p.from);
        if (!entry || Math.abs(entry.end - p.to) < 2 || Math.abs(entry.end - p.to) > Math.max(timeline.tpf, p.source.frame) + 1) continue;
        if (H.normPath(await H.mediaPathOf(entry.item)) !== H.normPath(p.source.path)) continue;
        if (row.some((e) => e.item !== entry.item && e.start >= entry.start && e.start < p.to - 1)) continue;
        jobs.push({ error: null, renew: () => timeline.renew(entry), build: () => [entry.item.createSetEndAction(tickTime(p.to))] });
      }
    }
  }
  return H.commitMany(timeline.project, "Kare boşluğunu kapat", jobs);
}

function note(result, error) {
  result.ok = false;
  result.error = H.messageOf(error);
  result.code = error.code || "PREMIERE_ERROR";
}
function markJob(p, bias) {
  const from = p.inTicks + p.source.base + bias;
  return { get error() { return p.error; }, set error(e) { p.error = e; }, build: () => [p.source.clip.createSetInOutPointsAction(tickTime(from), tickTime(from + p.to - p.from))] };
}
function restoreJob(source, bias) {
  /** @type {any} */ const job = { source, error: null };
  job.build = () => [source.unmarked ? source.clip.createClearInOutPointsAction() : source.clip.createSetInOutPointsAction(tickTime(source.markIn + bias), tickTime(source.markOut + bias))];
  return job;
}
async function marksBack(source, tpf) {
  if (source.unmarked) return true;
  try {
    const [a, b] = await source.read(), slack = (source.frame || tpf) / 2;
    return Math.abs(a - source.markIn) < slack && Math.abs(b - source.markOut) < slack;
  } catch (_) { return false; }
}

/** Throws when the clip would overwrite existing items. Returns the undo steps used. */
async function assertFree(timeline, p, parking) {
  // Premiere may end the neighbour a frame late when frame rates differ.
  const slack = Math.min(1.5 * Math.max(timeline.tpf, p.source.frame), (p.to - p.from) / 4);
  const busy = async (kind, track) => (track < await timeline.count(kind) ? (await timeline.overlapping(kind, track, p.from + slack, p.to - slack))[0] : null);
  const refuse = (kind, track, hit, extra = "") => fail("OVERLAP", `${kind === "video" ? "V" : "A"}${track + 1} parçasında ${toSeconds(hit.start)} sn konumunda başka bir klip var; üzerine yazılmadı.${extra}`);
  if (p.video != null) { const hit = await busy("video", p.video); if (hit) refuse("video", p.video, hit); }
  if (!p.wantsAudio) return 0;
  // A clip with several audio channels also fills the tracks below its own.
  /** @type {{track:number, hit:any}[]} */ const taken = [];
  for (let i = p.audio; i < await timeline.count("audio"); i++) { const hit = await busy("audio", i); if (hit) taken.push({ track: i, hit }); }
  if (!taken.length) return 0;
  let steps = 0;
  if (p.source.channels == null) { p.source.channels = await audioTracksOf(timeline, p.source, parking); steps = 2; }
  if (p.source.channels === 0 && p.video != null) { p.wantsAudio = false; p.audio = null; p.silent = true; return steps; }
  const clash = taken.find((x) => x.track < p.audio + Math.max(1, p.source.channels));
  if (clash) refuse("audio", clash.track, clash.hit, p.source.channels > 1 ? ` Bu klibin sesi ${p.source.channels} parçaya yayılıyor; altında yeterince boş ses parçası olan bir yer seçin ya da keepAudio: false verin.` : " Boş bir ses parçası seçin ya da keepAudio: false verin.");
  return steps;
}
/** How many audio tracks the source fills, measured on a copy parked past the end. */
async function audioTracksOf(timeline, source, parking) {
  try {
    await H.commitOne(timeline.project, "Ses kanallarını say", () => [timeline.editor.createOverwriteItemAction(source.item, tickTime(parking), 0, 0)]);
    timeline.refresh();
    return new Set((await timeline.allItems("audio")).filter((e) => e.start >= parking - 1).map((e) => e.track)).size;
  } finally { await clearParking(timeline, parking); }
}
async function markedEarly(p, tpf) {
  const [got] = await p.source.read();
  return p.inTicks + p.source.base - got > (p.source.frame || tpf) / 2;
}
async function ownerOf(plan, entry, tpf) {
  const path = H.normPath(await H.mediaPathOf(entry.item));
  // A clip placed twice at the same time is told apart by its planned lane.
  const same = plan.filter((p) => Math.abs(p.from - entry.start) <= tpf / 2 && H.normPath(p.source.path) === path);
  return same.find((p) => p.laneAudio === entry.track) || same.sort((a, b) => b.laneAudio - a.laneAudio).find((p) => p.laneAudio <= entry.track) || null;
}

/** Use each source once per round. Order only matters when clips overlap. */
function makeRounds(plan) {
  const overlaps = plan.some((p, i) => plan.some((q, j) => j > i && p.from < q.to && q.from < p.to
    && ((p.video != null && p.video === q.video) || (p.audio != null && p.audio === q.audio))));
  /** @type {any[][]} */ const rounds = [];
  const uses = new Map();
  for (const p of plan) {
    let n = uses.get(p.source) || 0;
    if (overlaps) n = Math.max(n, rounds.length - 1, 0);
    (rounds[n] = rounds[n] || []).push(p);
    uses.set(p.source, n + 1);
  }
  return rounds;
}

module.exports = { createSequence, placeClips, STILL, AUDIO_ONLY, markBase, makeRounds };
