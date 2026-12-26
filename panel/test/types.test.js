"use strict";
// Static check of the shipped files against Adobe's own ppro.d.ts (checkJs).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("./typescript.js");

function check(extra = {}) {
  const file = path.join(__dirname, "tsconfig.json");
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, __dirname);
  assert.deepEqual(config.errors.map((e) => ts.flattenDiagnosticMessageText(e.messageText, " ")), []);
  const host = ts.createCompilerHost(config.options);
  const read = host.readFile;
  host.readFile = (f) => (extra[path.basename(f)] ? extra[path.basename(f)](read.call(host, f)) : read.call(host, f));
  const program = ts.createProgram(config.fileNames, config.options, host);
  return ts.getPreEmitDiagnostics(program).map((d) => {
    const at = d.file ? `${path.basename(d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1} ` : "";
    return at + ts.flattenDiagnosticMessageText(d.messageText, " ");
  });
}

test("panel type-checks against ppro.d.ts", () => assert.deepEqual(check(), []));

test("the check really catches an invented method", () => {
  const found = check({ "host.js": (text) => text.replace("project.getActiveSequence()", "project.getMagicSequence()") });
  assert.ok(found.some((d) => d.includes("getMagicSequence")), found.join("\n"));
});

test("every Premiere method name used exists in ppro.d.ts", () => {
  // Values typed `any` escape the compiler, so names are also checked literally.
  const declared = fs.readFileSync(path.join(__dirname, "types/premierepro.d.ts"), "utf8");
  for (const file of ["host.js", "place.js", "commands.js"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", file), "utf8").replace(/(Number|Array)\.is\w+/g, "").replace(/\/\/.*$/gm, "");
    for (const [, name] of text.matchAll(/\.((?:create|get|set|is|add|export|import|start)[A-Z]\w*)\(/g)) {
      if (["getEntryWithUrl", "getMetadata"].includes(name)) continue; // UXP storage, not Premiere
      if (name === "createRazorTrackAction") { assert.match(text, /"createRazorTrackAction" in editor/); continue; } // 27.1, feature-detected
      assert.ok(new RegExp(`\\b${name}\\(`).test(declared), `${file}: ${name}`);
    }
  }
});
