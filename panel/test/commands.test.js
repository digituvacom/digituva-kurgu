// Run: node --test panel/test/*.test.js   (UI: python3 panel/test/render.py OUTDIR)
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { createPremiere, LUMETRI_EN, T } = require("./mock-premiere.js");

const ROOT = path.join(__dirname, "..");
const near = (a, b, e = 0.03) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);

/** Fresh copy of the panel modules bound to a fresh mock host. */
function setup(options, files = new Map()) {
  const host = createPremiere(options);
  const uxp = {
    host: { version: "27.0.0", buildNumber: "42", uiLocale: "en_US" },
    storage: { localFileSystem: { getEntryWithUrl: async (url) => { const f = files.get(url) || (options && options.blind ? null : !/\.\w+$/.test(url) && { size: 0, at: 0 }); if (!f) throw new Error("missing"); return { getMetadata: async () => ({ size: f.size, dateModified: new Date(f.at) }) }; } } },
  };
  for (const key of Object.keys(require.cache)) if (key.startsWith(ROOT + path.sep) && !key.startsWith(__dirname)) delete require.cache[key];
  const load = Module._load;
  Module._load = function (id, ...rest) { return id === "premierepro" ? host.ppro : id === "uxp" ? uxp : load.call(this, id, ...rest); };
  const api = require("../commands.js");
  if (options && options.lose) require("../host.js").waits.ms = [1, 1, 1, 1, 1, 1];
  Module._load = load;
  // commands.js asks for uxp lazily
  const run = async (cmd, args) => { Module._load = function (id, ...rest) { return id === "premierepro" ? host.ppro : id === "uxp" ? uxp : load.call(this, id, ...rest); }; try { return await api.run(cmd, args); } finally { Module._load = load; } };
  const ok = async (cmd, args) => { const r = await run(cmd, args); assert.equal(r.ok, true, `${cmd}: ${r.error}`); return r.result; };
  const bad = async (cmd, args, code) => { const r = await run(cmd, args); assert.equal(r.ok, false, `${cmd} should fail`); assert.equal(r.code, code, r.error); return r; };
  return { host, run, ok, bad, api, files };
}
const A = "C:\\Çekim\\Gelin Çıkışı.mp4", B = "D:\\Kamera 2\\şölen.mov", MUSIC = "C:\\Müzik\\ağır roman.wav", TITLE = "C:\\İş\\başlık.mov", PHOTO = "C:\\İş\\foto.jpg";
function wedding(options, files) {
  const s = setup(options, files);
  const m = {
    a: s.host.addMedia({ name: "a", path: A, duration: 600, video: 1, audio: 1, width: 3840, height: 2160, fps: 25 }),
    b: s.host.addMedia({ name: "b", path: B, duration: 300, video: 1, audio: 1 }),
    music: s.host.addMedia({ name: "m", path: MUSIC, duration: 180, audio: 1 }),
    title: s.host.addMedia({ name: "t", path: TITLE, duration: 5, video: 1 }),
    photo: s.host.addMedia({ name: "p", path: PHOTO, duration: 10, video: 1 }),
  };
  return { ...s, m, seq: s.host.addSequence("Kurgu") };
}
const spans = (track) => track.items.slice().sort((x, y) => x.start - y.start).map((i) => [i.start / T, i.end / T, i.in / T]);

test("ping works with and without a project", async () => {
  assert.deepEqual(await wedding().ok("ping"), { version: "1.5.0", host: "27.0.0", projectName: "Düğün.prproj", sequenceName: "Kurgu" });
  const none = setup({ noProject: true });
  assert.equal((await none.ok("ping")).projectName, null);
  await none.bad("project_info", {}, "NO_PROJECT");
  await none.bad("boom", {}, "UNKNOWN_COMMAND");
  await none.bad("constructor", {}, "UNKNOWN_COMMAND");
});

test("import_files makes nested bins, skips existing files, isolates bad ones", async () => {
  const s = wedding();
  s.host.project.disk.set("E:\\yeni 1.mp4", { duration: 5, video: 1 });
  s.host.project.disk.set("E:\\yeni 2.mp4", { duration: 5, video: 1 });
  const r = await s.ok("import_files", { paths: ["c:/çekim/gelin çıkışı.mp4", "E:\\yeni 1.mp4", "E:\\yok.mp4", "E:\\yeni 2.mp4"], bin: "Digituva/Başlıklar" });
  assert.deepEqual(r.items.map((i) => i.existed), [true, false, false]);
  assert.equal(r.failed[0].path, "E:\\yok.mp4");
  const info = await s.ok("project_info");
  assert.equal(info.items.find((i) => i.path === "E:\\yeni 2.mp4").bin, "Digituva/Başlıklar");
  assert.equal(info.items.length, 7);
  await s.ok("import_files", { paths: ["E:\\yeni 1.mp4"], bin: "Digituva/Başlıklar" });
  assert.equal((await s.ok("project_info")).items.length, 7);
  await s.bad("import_files", { paths: ["E:\\yok.mp4"] }, "IMPORT_FAILED");
});

test("create_sequence empties a media-based sequence and reads settings back", async () => {
  const s = wedding();
  const r = await s.ok("create_sequence", { name: "Kurgu", basedOnPath: A, width: 1920, height: 1080, fps: 29.97 });
  assert.deepEqual([r.name, r.width, r.height, r.fps, r.warnings], ["Kurgu (2)", 1920, 1080, 29.97, []]);
  assert.equal(s.host.project.active.video[0].items.length, 0);
  assert.equal(s.host.project.active.audio[0].items.length, 0);
  assert.equal(s.host.project.active.tpf, 8475667200);
  assert.equal((await s.ok("create_sequence", { name: "Boş", fps: 25 })).fps, 25);
  const stubborn = wedding({ ignoreSettings: true });
  assert.equal((await stubborn.ok("create_sequence", { name: "x", width: 1280, height: 720, fps: 50 })).warnings.length, 2);
  await s.bad("create_sequence", { name: "x", basedOnPath: "Z:\\q.mp4" }, "NOT_IMPORTED");
});

for (const readMarksAt of ["execute", "create"]) for (const floorMarks of [false, true]) {
  test(`place_clips: ranges, reuse, video-only, music (marks read at ${readMarksAt}, floor ${floorMarks})`, async () => {
    const s = wedding({ readMarksAt, floorMarks });
    s.m.a.marks = [12 * T, 40 * T]; // the user's own marks
    s.host.put(s.seq, "audio", 0, s.m.music, 0, 60); // must survive video-only clips
    const r = await s.ok("place_clips", { clips: [
      { path: A, in: 10, out: 14, start: 0, videoTrack: 0, audioTrack: 0, keepAudio: false, name: "Açılış" },
      { path: B, in: 1.013, out: 5.5, start: 4, videoTrack: 0, audioTrack: 0, keepAudio: false },
      { path: A, in: 100, out: 103, start: 8.487, videoTrack: 0, audioTrack: 1, keepAudio: true },
      { path: TITLE, in: 0, out: 5, start: 1, videoTrack: 1, audioTrack: 0, keepAudio: false },
      { path: MUSIC, in: 20, out: 50, start: 0, videoTrack: 0, audioTrack: 2, keepAudio: true },
      { path: "Z:\\yok.mp4", in: 0, out: 1, start: 90, videoTrack: 0, audioTrack: 0, keepAudio: false },
    ] });
    assert.deepEqual(r.placed.map((p) => p.ok), [true, true, true, true, true, false], JSON.stringify(r.placed));
    assert.equal(r.placed[5].code, "NOT_IMPORTED");
    assert.deepEqual(r.placed.slice(0, 5).map((p) => p.ref), ["v0:0", "v0:1", "v0:2", "v1:0", "a2:0"]);
    const v = spans(s.seq.video[0]);
    near(v[0][2], 10); near(v[1][2], 1); near(v[2][2], 100);
    assert.equal(v[0][1], v[1][0]); assert.equal(v[1][1], v[2][0]); // no gaps
    assert.deepEqual(spans(s.seq.audio[0]), [[0, 60, 0]]);
    assert.equal(s.seq.audio[1].items.length, 1);
    near(spans(s.seq.audio[2])[0][2], 20);
    assert.equal(s.seq.audio.slice(3).flatMap((x) => x.items).length, 0);
    assert.equal(s.seq.video[0].items.find((i) => i.start === 0).name, "Açılış");
    assert.ok(Math.abs(s.m.a.marks[0] / T - 12) < 0.05 && Math.abs(s.m.a.marks[1] / T - 40) < 0.05);
    assert.equal(s.m.b.marks, null);
  });
}

test("place_clips opens missing tracks without leaving parked clips", async () => {
  const s = wedding({ overwriteCreatesTracks: false });
  const r = await s.ok("place_clips", { clips: [{ path: TITLE, in: 0, out: 2, start: 3, videoTrack: 5, audioTrack: 0, keepAudio: false }, { path: A, in: 0, out: 2, start: 0, videoTrack: 0, audioTrack: 4, keepAudio: true }] });
  assert.deepEqual(r.placed.map((p) => [p.ref, p.ok]), [["v5:0", true], ["v0:0", true]]);
  assert.equal(s.seq.video.length, 6); assert.ok(s.seq.audio.length >= 5);
  assert.equal([...s.seq.video, ...s.seq.audio].flatMap((x) => x.items).length, 3);
  const stuck = wedding({ insertCreatesTracks: false, overwriteCreatesTracks: false });
  const q = await stuck.ok("place_clips", { clips: [{ path: A, in: 0, out: 2, start: 0, videoTrack: 7, audioTrack: 0, keepAudio: false }] });
  assert.equal(q.placed[0].code, "UNSUPPORTED");
  assert.equal([...stuck.seq.video, ...stuck.seq.audio].flatMap((x) => x.items).length, 0);
});

test("place_clips handles camera timecode, multichannel sound, stills, bad ranges", async () => {
  const s = wedding();
  s.host.addMedia({ name: "tc", path: "C:\\tc.mxf", duration: 100, video: 1, audio: 4, startSeconds: 36000, absoluteMarks: true });
  const r = await s.ok("place_clips", { clips: [
    { path: "C:\\tc.mxf", in: 10, out: 12, start: 0, videoTrack: 0, audioTrack: 0, keepAudio: false },
    { path: PHOTO, in: 0, out: 25, start: 2, videoTrack: 0, audioTrack: 0, keepAudio: true },
    { path: B, in: 299, out: 310, start: 50, videoTrack: 0, audioTrack: 0, keepAudio: false },
    { path: B, in: 5, out: 5, start: 50, videoTrack: 0, audioTrack: 0, keepAudio: false },
  ] });
  assert.deepEqual(r.placed.map((p) => p.code || "ok"), ["ok", "ok", "OUT_OF_RANGE", "INVALID_ARGUMENT"], JSON.stringify(r.placed));
  near(spans(s.seq.video[0])[0][2], 10);
  assert.equal(s.seq.audio.flatMap((x) => x.items).length, 0);
});

test("place_clips never overwrites silently; overwrite: true is explicit", async () => {
  const s = wedding();
  const old = s.host.put(s.seq, "video", 0, s.m.b, 0, 20), song = s.host.put(s.seq, "audio", 1, s.m.music, 0, 60);
  const clip = (extra) => ({ path: A, in: 0, out: 5, start: 4, videoTrack: 0, audioTrack: 0, keepAudio: false, ...extra });
  assert.equal((await s.ok("place_clips", { clips: [clip()] })).placed[0].code, "OVERLAP");
  // picture track free, sound track taken: the old sound survives
  assert.equal((await s.ok("place_clips", { clips: [clip({ videoTrack: 1, audioTrack: 1, keepAudio: true })] })).placed[0].code, "OVERLAP");
  // four-channel camera sound would spill from A1 onto the song on A2
  s.host.addMedia({ name: "4k", path: "C:\\4k.mxf", duration: 100, video: 1, audio: 4 });
  const spill = await s.ok("place_clips", { clips: [clip({ path: "C:\\4k.mxf", videoTrack: 1, keepAudio: true })] });
  assert.equal(spill.placed[0].code, "OVERLAP"); assert.match(spill.placed[0].error, /4 parçaya/);
  assert.deepEqual(spans(s.seq.video[0]), [[0, 20, 0]]); assert.deepEqual(spans(s.seq.audio[1]), [[0, 60, 0]]);
  assert.ok(s.seq.video[0].items.includes(old) && s.seq.audio[1].items.includes(song));
  assert.equal([...s.seq.video, ...s.seq.audio].flatMap((x) => x.items).length, 2, "no parked leftovers");
  // a one-channel clip above the song is fine, and so is a silent clip with keepAudio
  assert.equal((await s.ok("place_clips", { clips: [clip({ videoTrack: 1, keepAudio: true })] })).placed[0].ok, true);
  const mute = await s.ok("place_clips", { clips: [clip({ path: TITLE, videoTrack: 2, audioTrack: 1, keepAudio: true })] });
  assert.equal(mute.placed[0].ok, true); assert.match(mute.placed[0].warning, /sesi yok/); assert.deepEqual(spans(s.seq.audio[1]), [[0, 60, 0]]);
  assert.equal((await s.ok("place_clips", { overwrite: true, clips: [clip()] })).placed[0].ok, true);
  assert.equal(s.seq.video[0].items.length, 3);
});

test("place_clips: the user's marks do not creep, even after a failed edit", async () => {
  const s = wedding({ floorMarks: true });
  s.m.a.marks = [12 * T, 40 * T];
  for (let i = 0; i < 5; i++) await s.ok("place_clips", { clips: [{ path: A, in: 100, out: 102, start: i * 2, videoTrack: 0, audioTrack: 0, keepAudio: false }] });
  assert.ok(Math.abs(s.m.a.marks[0] / T - 12) < 0.02 && Math.abs(s.m.a.marks[1] / T - 40) < 0.02, JSON.stringify(s.m.a.marks.map((x) => x / T)));
  const kept = s.m.a.marks.slice();
  const editor = s.host.ppro.SequenceEditor.getEditor(s.seq.api);
  Object.defineProperty(s.seq, "editor", { value: new Proxy(editor, { get: (t, k) => { if (k === "createOverwriteItemAction") throw new Error("boom"); return t[k]; } }) });
  assert.equal((await s.ok("place_clips", { clips: [{ path: A, in: 200, out: 202, start: 50, videoTrack: 0, audioTrack: 0, keepAudio: false }] })).placed[0].ok, false);
  assert.deepEqual(s.m.a.marks.map((x) => Math.round((x / T) * 25)), kept.map((x) => Math.round((x / T) * 25)));
});

test("add_transitions warns when the cut has no spare picture", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5, 10); s.host.put(s.seq, "video", 0, s.m.b, 5, 9, 0); s.host.put(s.seq, "video", 0, s.m.b, 9, 12, 100);
  const r = await s.ok("add_transitions", { items: [{ track: 0, start: 5, edge: "start", type: "cross_dissolve", duration: 1 }, { track: 0, start: 9, edge: "start", type: "cross_dissolve", duration: 1 }, { track: 0, start: 0, edge: "start", type: "dip_black", duration: 1 }] });
  assert.deepEqual(r.results.map((x) => [x.ok, !!x.warning]), [[true, true], [true, false], [true, false]]);
});

test("remove: linked sound goes along; a ripple that breaks sync is reported", async () => {
  const s = wedding();
  const put = (from, to, sound) => { s.host.put(s.seq, "video", 0, s.m.a, from, to, from); if (sound) s.host.put(s.seq, "audio", 0, s.m.a, from, to, from); };
  put(0, 4, true); put(4, 8, false); put(8, 12, true);
  const r = await s.ok("remove", { items: [{ track: 0, start: 4 }], ripple: true });
  assert.match(r.warning, /kaydı/);
  const q = wedding(); q.host.put(q.seq, "video", 0, q.m.a, 0, 4); q.host.put(q.seq, "audio", 0, q.m.a, 0, 4);
  assert.equal((await q.ok("remove", { items: [{ track: 0, start: 0 }], linked: true })).removed, 2);
});

test("timeline_info", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 1, s.m.a, 2, 6, 30);
  const r = await s.ok("timeline_info");
  assert.equal(r.fps, 25); assert.equal(r.duration, 6);
  assert.deepEqual(r.video[1].items, [{ index: 0, name: "a", path: A, start: 2, end: 6, in: 30, out: 34 }]);
  await s.bad("timeline_info", { sequence: "yok" }, "SEQUENCE_NOT_FOUND");
});

test("set_color writes the right Saturation, reads back, updates in place", async () => {
  const s = wedding();
  const it = s.host.put(s.seq, "video", 0, s.m.a, 0, 5);
  const params = { exposure: 0.4, contrast: 10, highlights: -20, shadows: 5, whites: 1, blacks: -3, temperature: 8, tint: -2, saturation: 110, vibrance: 12, fadedFilm: 6, sharpen: 15 };
  const r = await s.ok("set_color", { items: [{ track: 0, start: 0.01, params }, { track: 0, start: 40, params }] });
  assert.equal(r.results[0].ok, true, r.results[0].error);
  assert.equal(r.results[1].code, "CLIP_NOT_FOUND");
  const lum = () => it.components.filter((c) => c.matchName === "AE.ADBE Lumetri");
  const at = (name, n = 0) => lum()[0].params.filter((p) => p.name === name)[n].value;
  assert.deepEqual([at("Saturation"), at("Saturation", 1), at("Saturation", 2), at("Sharpen"), at("Sharpen", 1), at("Temperature", 1), at("Vibrance")], [110, 100, 100, 15, 100, 100, 12]);
  await s.ok("set_color", { items: [{ track: 0, start: 0, params: { exposure: -1 } }] });
  assert.equal(lum().length, 1); assert.equal(at("Exposure"), -1); assert.equal(at("Contrast"), 10);
});

test("set_color: localized names, missing names, no section headers", async () => {
  const de = LUMETRI_EN.map((n) => ({ "Basic Correction": "Grundlegende Korrektur", Creative: "Kreativ", Curves: "Kurven", Saturation: "Sättigung", Exposure: "Belichtung", Vibrance: "???" }[n] || n));
  const s = wedding({ lumetriNames: de });
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5);
  const [r] = (await s.ok("set_color", { items: [{ track: 0, start: 0, params: { exposure: 1, saturation: 90, vibrance: 5 } }] })).results;
  assert.equal(r.ok, false); assert.deepEqual(r.missingParams, ["vibrance"]);
  const { resolveLumetri } = require("../names.js");
  const bare = LUMETRI_EN.map((name, index) => ({ name: ["Basic Correction", "Creative", "Curves", "HSL Secondary"].includes(name) ? "" : name, index }));
  const found = resolveLumetri(bare);
  assert.equal(found.saturation.index, 4); assert.equal(found.sharpen.index, 15); assert.equal(found.temperature.index, 2);
});

for (const positionInPixels of [false, true]) test(`set_transform (pixels ${positionInPixels})`, async () => {
  const s = wedding({ positionInPixels });
  const it = s.host.put(s.seq, "video", 0, s.m.a, 2, 8, 30);
  const [r] = (await s.ok("set_transform", { items: [{ track: 0, start: 2, scale: 110, position: [0.5, 0.25], rotation: -3, opacity: 80 }] })).results;
  assert.equal(r.ok, true, r.error);
  const p = Object.fromEntries(it.components.flatMap((c) => c.params).map((x) => [x.name, x]));
  assert.equal(p.Scale.value, 110); assert.equal(p.Rotation.value, -3); assert.equal(p.Opacity.value, 80);
  assert.equal(p.Position.value.y, positionInPixels ? 270 : 0.25);
  const [k] = (await s.ok("set_transform", { items: [{ track: 0, start: 2, keyframes: { scale: [[0, 100], [6, 112]], position: [[0, [0.5, 0.5]], [6, [0.52, 0.5]]] } }] })).results;
  assert.equal(k.ok, true, k.error);
  assert.deepEqual(p.Scale.keys.map((x) => [x.at / T, x.v]), [[30, 100], [36, 112]]); // media time, stray key gone
  await s.ok("set_transform", { items: [{ track: 0, start: 2, scale: 100 }] });
  assert.equal(p.Scale.varying, false);
  it.speed = 2;
  assert.equal((await s.ok("set_transform", { items: [{ track: 0, start: 2, keyframes: { scale: [[0, 1]] } }] })).results[0].code, "UNSUPPORTED");
});

test("set_blend checks the table before writing", async () => {
  const s = wedding();
  const it = s.host.put(s.seq, "video", 1, s.m.title, 0, 5);
  const [r, x] = (await s.ok("set_blend", { items: [{ track: 1, start: 0, mode: "screen" }, { track: 1, start: 0, mode: "sihir" }] })).results;
  assert.deepEqual([r.ok, r.tableConfirmed, x.code], [true, true, "INVALID_ARGUMENT"]);
  const blend = it.components[0].params[1];
  assert.equal(blend.value, 22);
  blend.value = 4096;
  assert.equal((await s.ok("set_blend", { items: [{ track: 1, start: 0, mode: "normal" }] })).results[0].code, "UNSUPPORTED");
});

test("add_transitions resolves friendly names and verifies", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5); s.host.put(s.seq, "video", 0, s.m.b, 5, 9);
  const items = ["cross_dissolve", "dip_black", "dip_white", "film_dissolve", "AE.ADBE Morph Cut", "yok"].map((type, i) => ({ track: 0, start: i % 2 ? 5 : 0, edge: i % 2 ? "end" : "start", type, duration: 1 }));
  const r = await s.ok("add_transitions", { items });
  assert.deepEqual(r.results.map((x) => x.matchName), ["AE.ADBE Cross Dissolve New", "ADBE Dip To Black", "ADBE Dip To White", "ADBE Film Dissolve", "AE.ADBE Morph Cut", undefined]);
  assert.equal(r.results[5].code, "TRANSITION_NOT_FOUND"); assert.equal(r.undoSteps, 1);
  const no = wedding({ rejectTransitions: true });
  no.host.put(no.seq, "video", 0, no.m.a, 0, 5);
  assert.equal((await no.ok("add_transitions", { items: [items[0]] })).results[0].code, "NOT_VERIFIED");
});

test("effects: list, add, dump", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5); s.host.put(s.seq, "audio", 0, s.m.a, 0, 5);
  assert.equal((await s.ok("list_effects")).transitions.length, 7);
  const effect = "PR.ADBE Gamma Correction";
  const r = await s.ok("add_effect", { items: [{ track: 0, start: 0, effect, params: { gamma: 7, "#2": 9 } }, { track: 0, start: 0, effect: "yok" }, { track: 0, start: 0, effect, params: { Same: 1 } }, { track: 0, start: 0, kind: "audio", effect: "DeNoise", params: { Amount: 0.2 } }] });
  assert.deepEqual(r.results.map((x) => x.code || "ok"), ["ok", "EFFECT_NOT_FOUND", "AMBIGUOUS_PARAM", "ok"]);
  const d = await s.ok("dump_effect_params", { track: 0, start: 0 });
  assert.deepEqual(d.components[2].params.map((p) => p.value), [7, 1, 9]);
  assert.deepEqual(d.components[1].params[0], { index: 0, name: "Position", value: [0.5, 0.5] });
});

test("set_volume uses the +15 dB scale and refuses an unknown one", async () => {
  const s = wedding();
  const it = s.host.put(s.seq, "audio", 1, s.m.music, 0, 20, 5);
  const level = it.components[0].params[1];
  let r = await s.ok("set_volume", { items: [{ track: 1, start: 0, db: -12 }] });
  assert.equal(r.results[0].ok, true); assert.equal(r.scaleConfirmed, true); near(level.value, 0.044668, 1e-5);
  r = await s.ok("set_volume", { items: [{ track: 1, start: 0, keyframes: [[0, -60], [2, 0]] }, { track: 1, start: 0, db: 16 }] });
  assert.equal(r.results[0].ok, true, r.results[0].error); assert.equal(r.scaleConfirmed, false); assert.ok(r.note);
  assert.deepEqual(level.keys.map((k) => k.at / T), [5, 7]);
  assert.equal(r.results[1].code, "INVALID_ARGUMENT");
  const odd = wedding({ levelValue: 40 });
  odd.host.put(odd.seq, "audio", 0, odd.m.music, 0, 5);
  assert.equal((await odd.ok("set_volume", { items: [{ track: 0, start: 0, db: 0 }] })).results[0].code, "UNSUPPORTED");
  assert.deepEqual(await s.ok("mute_track", { track: 0, muted: true, kind: "audio" }), { track: 0, kind: "audio", muted: true });
  assert.equal(s.seq.audio[0].muted, true);
  await s.bad("mute_track", { track: 40, muted: true }, "TRACK_NOT_FOUND");
});

test("trim: edges, slip, linked sound, neighbours", async () => {
  const s = wedding();
  const v = s.host.put(s.seq, "video", 0, s.m.a, 10, 20, 100, 1), a = s.host.put(s.seq, "audio", 0, s.m.a, 10, 20, 100, 1);
  s.host.put(s.seq, "video", 0, s.m.b, 20, 25);
  let r = await s.ok("trim", { track: 0, start: 10, newStart: 12, newEnd: 18 });
  assert.deepEqual([r.start, r.end, r.in, r.out, r.linked], [12, 18, 102, 108, 1]);
  assert.deepEqual([a.start / T, a.in / T], [12, 102]);
  r = await s.ok("trim", { track: 0, start: 12, newIn: 104 });
  assert.deepEqual([r.start, r.end], [14, 18]);
  r = await s.ok("trim", { track: 0, start: 14, newIn: 110, newOut: 114, newStart: 14 }); // slip next to a neighbour
  assert.deepEqual([r.start, r.end, r.in, r.out], [14, 18, 110, 114]);
  r = await s.ok("trim", { track: 0, start: 14, newIn: 50, newOut: 54, newStart: 14 });
  assert.deepEqual([r.start, r.end, r.in], [14, 18, 50]);
  await s.bad("trim", { track: 0, start: 14, newEnd: 22 }, "OVERLAP");
  await s.bad("trim", { track: 0, start: 14, newStart: 18 }, "INVALID_ARGUMENT");
  await s.bad("trim", { track: 0, start: 20, newOut: 400, linked: false }, "OUT_OF_RANGE");
  assert.deepEqual([v.start / T, v.end / T], [14, 18]);
});

test("move and remove", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5, 0, 1); const a = s.host.put(s.seq, "audio", 0, s.m.a, 0, 5, 0, 1);
  s.host.put(s.seq, "video", 0, s.m.b, 5, 8);
  await s.bad("move", { track: 0, start: 0, to: 6 }, "OVERLAP");
  assert.deepEqual(await s.ok("move", { track: 0, start: 0, to: 8 }), { track: 0, start: 8, end: 13, linked: 1, undoSteps: 1 });
  assert.equal(a.start / T, 8);
  const r = await s.ok("remove", { items: [{ kind: "video", track: 0, start: 5 }, { kind: "video", track: 0, start: 77 }], ripple: true });
  assert.deepEqual([r.removed, r.rippled, r.results[1].code], [1, true, "CLIP_NOT_FOUND"]);
  s.host.put(s.seq, "video", 1, s.m.title, 5, 10);
  s.host.put(s.seq, "video", 0, s.m.b, 20, 22);
  const blocked = await s.ok("remove", { items: [{ kind: "video", track: 0, start: 5 }], ripple: true });
  assert.equal(blocked.rippled, false); assert.ok(blocked.warning);
});

for (const razor of [false, true]) test(`split (${razor ? "razor" : "clone"})`, async () => {
  const s = wedding({ razor });
  s.host.put(s.seq, "video", 0, s.m.a, 0, 10, 50, 1); s.host.put(s.seq, "audio", 0, s.m.a, 0, 10, 50, 1);
  s.host.put(s.seq, "video", 0, s.m.b, 10, 15);
  const r = await s.ok("split", { track: 0, at: 4 });
  assert.equal(r.method, razor ? "razor" : "clone"); assert.equal(r.items.length, 2);
  assert.deepEqual(spans(s.seq.video[0]), [[0, 4, 50], [4, 10, 54], [10, 15, 0]]);
  assert.deepEqual(spans(s.seq.audio[0]), [[0, 4, 50], [4, 10, 54]]);
  await s.bad("split", { track: 0, at: 10 }, "CLIP_NOT_FOUND");
  if (!razor) {
    await s.ok("add_transitions", { items: [{ track: 0, start: 10, edge: "end", type: "dip_black", duration: 1 }] });
    await s.bad("split", { track: 0, at: 12 }, "UNSUPPORTED");
  }
});

test("markers: colour, tag, clear only ours", async () => {
  const s = wedding();
  await s.ok("add_markers", { items: [{ time: 1, name: "Kullanıcı" }] });
  s.seq.markers[0].comments = "benim";
  const r = await s.ok("add_markers", { items: [{ time: 3, name: "Elle düzelt", comment: "Netlik kaçmış", color: "red", duration: 1 }, { time: 3, name: "Elle düzelt", color: "red" }, { time: 4, color: "pembe" }] });
  assert.equal(r.added, 2); assert.equal(r.results[2].code, "INVALID_ARGUMENT");
  assert.deepEqual(s.seq.markers.map((m) => m.color), [0, 1, 1]);
  assert.equal((await s.ok("clear_markers", { onlyOurs: true })).removed, 2);
  assert.equal(s.seq.markers.length, 1);
  assert.equal((await s.ok("clear_markers", { onlyOurs: false })).removed, 1);
});

test("export_frame waits for the file and sees a doubled extension", async () => {
  const files = new Map();
  let suffix = "";
  const s = wedding({ onFrame: (p) => setTimeout(() => files.set(`file:/${(p + suffix).replace(/\\/g, "/")}`, { size: 9, at: Date.now() }), 300) }, files);
  const r = await s.ok("export_frame", { time: 1.01, path: "C:\\Kareler\\kare ş.png", width: 640 });
  assert.deepEqual(r, { path: "C:\\Kareler\\kare ş.png", time: 1, width: 640, height: 360 });
  suffix = ".png";
  assert.equal((await s.ok("export_frame", { time: 1, path: "C:\\Kareler\\b.png" })).path, "C:\\Kareler\\b.png.png");
  await s.bad("export_frame", { time: 1, path: "C:\\Kareler\\b.txt" }, "INVALID_ARGUMENT");
});

test("export_sequence, set_playhead, save_project, diagnostics", async () => {
  const files = new Map([["file:/C:/on ayar.epr", { size: 5, at: 1 }]]);
  const s = wedding({}, files);
  s.host.put(s.seq, "video", 0, s.m.a, 0, 5);
  const r = await s.ok("export_sequence", { path: "C:\\son.mp4", preset: "C:\\on ayar.epr", mode: "ame" });
  assert.equal(r.queueStarted, false); assert.ok(r.note);
  files.set("file:/C:/Film%20%C3%A7ift.mp4", { size: 5, at: 1 }); // a host that wants escaped URLs
  await s.bad("export_sequence", { path: "C:\\Film çift.mp4" }, "FILE_EXISTS");
  await s.bad("export_sequence", { path: "C:\\son.mp4", preset: "C:\\yok.epr" }, "PRESET_NOT_FOUND");
  await wedding({ ame: false }).bad("export_sequence", { path: "C:\\son.mp4" }, "AME_MISSING");
  assert.equal((await s.ok("set_playhead", { time: 2.013 })).time, 2);
  await s.ok("save_project"); assert.equal(s.host.project.saved, 1);
  const d = await s.ok("diagnostics");
  assert.equal(d.host.build, "42"); assert.ok(d.problems.some((p) => p.includes("Lumetri")));
  assert.ok(!JSON.stringify(d).includes("Çekim"));
});

test("a refused batch falls back to single clips", async () => {
  const s = wedding();
  const good = s.host.put(s.seq, "video", 0, s.m.a, 0, 5), broken = s.host.put(s.seq, "video", 0, s.m.a, 5, 9);
  broken.components[1].params[1].value = "metin"; // createKeyframe will refuse a number
  const r = await s.ok("set_transform", { items: [{ track: 0, start: 0, scale: 120 }, { track: 0, start: 5, scale: 120 }] });
  assert.deepEqual(r.results.map((x) => x.ok), [true, false]);
  assert.equal(good.components[1].params[1].value, 120);
});

test("the mock itself is strict", async () => {
  const { host } = wedding();
  const project = await host.ppro.Project.getActiveProject(), seq = await project.getActiveSequence();
  assert.throws(() => project.explode, /NOT IN ppro\.d\.ts/);
  assert.throws(() => host.ppro.Application, /NOT IN/);
  assert.throws(() => seq.createSetInPointAction(host.ppro.TickTime.TIME_ZERO), /outside lockedAccess|not modelled/);
  const it = host.put(host.project.active, "video", 0, host.project.root.children[0], 0, 5).api;
  assert.throws(() => it.createMoveAction(host.ppro.TickTime.TIME_ZERO), /outside lockedAccess/);
  assert.throws(() => project.lockedAccess(() => it.createMoveAction(5)), /expected TickTime/);
});

test("library: files go to the playhead on a free track, nothing is overwritten", async () => {
  const s = wedding();
  s.host.put(s.seq, "video", 0, s.m.a, 0, 20, 0);
  s.host.put(s.seq, "video", 1, s.m.b, 4, 9, 0);
  s.seq.playhead = 6 * T;
  const file = "C:\\Users\\Çağrı\\DigituvaKurgu\\sablonlar\\İpek İmza - Elif.mov";
  s.host.project.disk.set(file, { duration: 5, video: 1 });
  const spot = await s.ok("template_target");
  assert.deepEqual([spot.playhead, spot.width, spot.fps], [6, s.seq.width, 25]);
  const first = await s.ok("insert_template", { path: file, start: 6, duration: 5, bin: "Digituva Kurgu/Şablonlar" });
  assert.deepEqual([first.track, first.start, first.end], [2, 6, 11]);
  const second = await s.ok("insert_template", { path: file, start: 8, duration: 5, bin: "Digituva Kurgu/Şablonlar" });
  assert.equal(second.track, 3); // a new track was opened
  assert.equal((await s.ok("insert_template", { path: file, start: 15, duration: 5 })).track, 1);
  assert.deepEqual(spans(s.seq.video[0]), [[0, 20, 0]]);
  assert.deepEqual(spans(s.seq.video[1]), [[4, 9, 0], [15, 20, 0]]);
  await s.bad("insert_template", { path: "C:\\yok.mov", start: 0, duration: 5 }, "IMPORT_FAILED");
});

test("library: movements work on the selected clips, around their own size", async () => {
  const s = wedding(), { MOTIONS } = require("../motions.js");
  s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); s.host.put(s.seq, "video", 0, s.m.b, 4, 4.2, 5);
  await s.bad("apply_motion", { id: "yavas-yakinlas" }, "NO_SELECTION");
  await s.bad("apply_to_selection", { params: { exposure: 1 } }, "NO_SELECTION");
  const [long, short] = s.seq.video[0].items;
  await s.ok("set_transform", { items: [{ track: 0, start: 0, scale: 50, position: [0.4, 0.5] }] });
  long.selected = short.selected = true;
  assert.deepEqual((await s.ok("apply_to_selection", { params: { exposure: 0.4 } })).results.map((x) => x.ok), [true, true]);
  const cut = await s.ok("apply_to_selection", { transition: "dip_black", edge: "end" });
  assert.deepEqual(cut.results.map((x) => [x.start, x.edge, x.ok]), [[0, "end", true], [4, "end", true]]);
  await s.bad("apply_motion", { id: "yok" }, "UNKNOWN_MOTION");
  const r = await s.ok("apply_motion", { id: "yavas-yakinlas" });
  assert.deepEqual(r.results.map((x) => x.ok), [true, true], JSON.stringify(r));
  const scale = long.components.find((c) => /Motion/.test(c.matchName)).params.find((p) => p.name === "Scale");
  assert.deepEqual(scale.keys.map((k) => [Math.round(k.at / T * 100) / 100, k.v]), [[10, 50], [13.96, 57]]);
  for (const m of MOTIONS) {
    const again = wedding(); again.host.put(again.seq, "video", 0, again.m.a, 0, 4, 10); again.host.put(again.seq, "video", 0, again.m.b, 4, 4.2, 5);
    for (const i of again.seq.video[0].items) i.selected = true;
    const done = await again.ok("apply_motion", { id: m.id });
    assert.deepEqual(done.results.map((x) => x.error || x.ok), [true, true], m.id);
  }
});

test("transitions Premiere 25.6 cannot list are not reported as a failure", async () => {
  const s = wedding({ nullTransitions: true });
  s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); s.host.put(s.seq, "video", 0, s.m.b, 4, 8, 5);
  const [r] = (await s.ok("add_transitions", { items: [{ track: 0, start: 4, edge: "start", type: "cross_dissolve", duration: 1 }] })).results;
  assert.equal(r.ok, true, r.error); assert.match(r.warning, /gözle/);
});

test("library: effects are Premiere's own, on the clip itself, and never half applied", async () => {
  const { FX, fxLayers } = require("../fx.js");
  for (const fx of FX) for (const rename of [{}, { Blurriness: "Yumuşaklık", "Wave Height": "Wellenhöhe", "Horizontal Blocks": "Bloques" }]) {
    const s = wedding({ rename }); s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); s.host.put(s.seq, "video", 0, s.m.b, 4, 4.2, 5);
    const clips = s.seq.video[0].items; for (const i of clips) i.selected = true;
    const r = await s.ok("apply_fx", { id: fx.id });
    assert.deepEqual(r.results.map((x) => x.error || x.ok), [true, true], fx.id);
    assert.equal(s.seq.video[1].items.length, 0); assert.equal(clips.length, 2); // no layer was added
    assert.deepEqual(clips[0].components.slice(2).map((c) => c.matchName), fxLayers(fx.id, { duration: 4, frame: 0.04 }).map((l) => l.effect));
  }
  const s = wedding(); s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); const [clip] = s.seq.video[0].items;
  await s.bad("apply_fx", { id: "ruya" }, "NO_SELECTION"); clip.selected = true;
  await s.ok("apply_fx", { id: "netleserek-basla" });
  const keys = clip.components[2].params[0].keys; assert.deepEqual([keys[0].at / T, keys[0].v, keys.at(-1).v], [10, 90, 0]); assert.equal(clip.components[2].params[2].value, true);
  assert.match((await s.ok("apply_fx", { id: "yok" })).results[0].error, /yok/); assert.equal(clip.components.length, 3);
  const old = wedding({ withoutEffects: ["AE.ADBE Noise2"] }); old.host.put(old.seq, "video", 0, old.m.a, 0, 4, 10); const [c2] = old.seq.video[0].items; c2.selected = true;
  assert.match((await old.ok("apply_fx", { id: "eski-kaset" })).results[0].error, /sürümünüzde yok/); assert.equal(c2.components.length, 2);
  const odd = wedding({ lumetriNames: ["Bilinmeyen"] }); odd.host.put(odd.seq, "video", 0, odd.m.a, 0, 4, 10); const [c3] = odd.seq.video[0].items; c3.selected = true;
  assert.equal((await odd.ok("apply_fx", { id: "ruya" })).results[0].ok, false); assert.equal(c3.components.length, 2); // taken off again
});

test("library: a big project does not slow a click down", async () => {
  for (const noSelectionApi of [false, true]) {
    const s = setup({ noSelectionApi }), seq = s.host.addSequence("Büyük"), file = "C:\\şablon\\Kar.mov";
    for (let i = 0; i < 300; i++) { const m = s.host.addMedia({ name: `k${i}`, path: `D:\\k\\${i}.mov`, duration: 60, video: 1 }); if (i < 120) s.host.put(seq, "video", 0, m, i * 2, i * 2 + 2, 10); }
    s.host.project.disk.set(file, { duration: 5, video: 1 });
    let calls = 0; const add = s.host.calls.add.bind(s.host.calls); s.host.calls.add = (x) => { calls++; return add(x); };
    const cost = async (cmd, args) => { calls = 0; await s.ok(cmd, args); return calls; };
    assert.ok(await cost("stash_template", { path: file }) < 60);
    assert.ok(await cost("insert_template", { path: file, start: 3, duration: 5 }) < 60);
    seq.video[0].items[5].selected = true;
    const limit = noSelectionApi ? 700 : 150;
    assert.ok(await cost("apply_motion", { id: "darbe" }) < limit); assert.ok(await cost("apply_to_selection", { params: { exposure: 1 } }) < limit);
  }
});

test("Premiere 27 loses objects for a while: the step is repeated, never doubled", async () => {
  {
    const at = (s) => [{ track: 0, start: 0 }, { track: 0, start: 4 }].map((x) => ({ ...x }));
    const jobs = {
      set_transform: (s) => ({ items: at(s).map((x) => ({ ...x, scale: 120, keyframes: { position: [[0, [0.4, 0.5]], [1, [0.6, 0.5]]] } })) }),
      set_color: (s) => ({ items: at(s).map((x) => ({ ...x, params: { exposure: 1 } })) }),
      add_effect: (s) => ({ items: at(s).map((x) => ({ ...x, effect: "AE.ADBE Tint", params: { "Amount to Tint": 40 } })) }),
      add_transitions: (s) => ({ items: [{ track: 0, start: 4, edge: "start", type: "AE.AE_Impact_Glitch", duration: 0.5 }] }),
      apply_fx: () => ({ id: "nostalji" }), apply_motion: () => ({ id: "darbe" }), move: () => ({ track: 0, start: 4, to: 20 }), trim: () => ({ track: 0, start: 4, newOut: 13 }),
    };
    for (const [cmd, args] of Object.entries(jobs)) for (const pattern of ["first", "often"]) {
      let n = 0; const s = wedding({ lose: () => (pattern === "first" ? n++ < 6 : n++ % 5 === 0 && n < 60) });
      s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); s.host.put(s.seq, "video", 0, s.m.b, 4, 8, 10); for (const i of s.seq.video[0].items) i.selected = true;
      const plain = wedding(); plain.host.put(plain.seq, "video", 0, plain.m.a, 0, 4, 10); plain.host.put(plain.seq, "video", 0, plain.m.b, 4, 8, 10); for (const i of plain.seq.video[0].items) i.selected = true;
      const r = await s.ok(cmd, args(s)); await plain.ok(cmd, args(plain)); assert.ok(n > 1, cmd);
      if (r.results) assert.deepEqual(r.results.map((x) => x.error || x.ok), r.results.map(() => true), `${cmd} ${pattern}`);
      const picture = (x) => x.seq.video[0].items.map((i) => [i.start, i.end, i.components.map((c) => [c.matchName, c.params.map((p) => [p.varying, p.keys.map((k) => k.at)])])]);
      assert.deepEqual(picture(s), picture(plain), `${cmd} ${pattern}`); assert.equal(s.seq.video[0].transitions.length, plain.seq.video[0].transitions.length);
    }
    const s = wedding({ lose: () => true }); s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10);
    const r = await s.ok("set_transform", { items: [{ track: 0, start: 0, scale: 120 }] }); assert.match(r.results[0].error, /meşgul/); assert.equal(s.host.log.length, 0);
  }
});

test("library: effects and transitions follow the installed Premiere", async () => {
  const { fxFits } = require("../fx.js"), gone = ["AE.ADBE Motion Blur", "AE.ADBE Lens Flare"];
  const s = wedding({ withoutEffects: gone }); s.host.put(s.seq, "video", 0, s.m.a, 0, 4, 10); const [clip] = s.seq.video[0].items; clip.selected = true;
  assert.deepEqual((await s.ok("apply_fx", { id: "yatay-hiz" })).results.map((x) => x.error || x.ok), [true]);
  const [blur] = clip.components.slice(-1); assert.equal(blur.matchName, "AE.Impact_Directional_Blur_FX"); assert.deepEqual([blur.params[2].value, blur.params[3].keys[0].v], [90, 100]);
  assert.ok(fxFits("yatay-hiz", (e) => !gone.includes(e))); assert.ok(!fxFits("isik-sizintisi", (e) => !/Impact/.test(e))); assert.ok(fxFits("ruya", (e) => !/Impact/.test(e)));
  const { TRANSITIONS } = require("../transitions.js"); assert.deepEqual(require("../library/catalog.js").transitions, TRANSITIONS);
});

test("library catalog, previews and drag payload", () => {
  const fs = require("node:fs"), catalog = require("../library/catalog.js"), { MOTIONS } = require("../motions.js");
  const { TABS, canDrag, dragPayload, weaken, fold } = require("../library.js");
  assert.deepEqual(catalog.fx.map((m) => m.id), require("../fx.js").FX.map((m) => m.id), "run media/scripts/library.mjs");
  assert.deepEqual(catalog.motions.map((m) => m.id), MOTIONS.map((m) => m.id), "run media/scripts/library.mjs");
  for (const tab of TABS) { assert.ok(tab.items.length); assert.equal(new Set(tab.items.map((i) => i.id)).size, tab.items.length); for (const item of tab.items) for (const end of tab.still ? [""] : ["", "-film"]) assert.ok(fs.statSync(path.join(ROOT, "library", `${tab.image(item)}${end}.jpg`)).size > 500, item.id); }
  assert.deepEqual(["25.6.6", "26.5.0", "27.0.0", "28.1", "?"].map(canDrag), [false, false, true, true, false]);
  const { version, items: [item] } = JSON.parse(dragPayload({ name: "Neon", path: "C:\\Users\\Çağrı K\\a#1 100%.mov" }));
  assert.deepEqual([version, item.name, item.content_type, item.uri], ["1.0.0", "a#1 100%.mov", "video/quicktime", "file:///C:/Users/%C3%87a%C4%9Fr%C4%B1%20K/a%231%20100%25.mov"]);
  assert.deepEqual(weaken({ exposure: 1, saturation: 80 }, 0.5), { exposure: 0.5, saturation: 90 });
  assert.equal(fold("GÜL Işık İpek"), "gul isik ipek");
});

test("every contract command exists, manifest and icons are complete", () => {
  const fs = require("node:fs");
  const { api } = setup();
  const contract = "ping project_info import_files create_sequence place_clips timeline_info set_color set_transform set_blend add_transitions add_effect list_effects dump_effect_params set_volume mute_track trim move remove split add_markers clear_markers export_frame export_sequence set_playhead save_project template_target insert_template stash_template apply_to_selection apply_motion apply_fx";
  for (const name of contract.split(" ")) assert.equal(typeof api.commands[name], "function", name);
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.deepEqual([manifest.manifestVersion, manifest.host.minVersion, manifest.version], [5, "25.6.0", api.VERSION]);
  for (const icon of [...manifest.icons, ...manifest.entrypoints[0].icons]) for (const scale of icon.scale) {
    const png = fs.readFileSync(path.join(ROOT, scale === 1 ? icon.path : icon.path.replace(".png", `@${scale}x.png`)));
    assert.equal(png.readUInt32BE(16), icon.width * scale);
  }
});
