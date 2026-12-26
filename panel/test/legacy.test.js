"use strict";
// Premiere 25.6 has no Media.getDuration/getStart (26.5), Marker.guid or startBatchEncode (26.3).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
test("every command test also passes on a Premiere 25.6 host", () => {
  const env = { ...process.env, PPRO_LEGACY: "1" }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ["--test", path.join(__dirname, "commands.test.js")], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout.split("\n").filter((l) => /not ok|✖|Error|error/.test(l)).slice(0, 30).join("\n"));
});
