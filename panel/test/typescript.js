"use strict";
// Finds a TypeScript compiler without adding a dependency to the panel.
const { execSync } = require("node:child_process");
const { createRequire } = require("node:module");
const path = require("node:path");
function load() {
  const roots = [path.join(__dirname, ".."), path.join(__dirname, "../../server"), process.cwd()];
  try { roots.push(path.join(execSync("npm root -g", { encoding: "utf8" }).trim(), "..")); } catch { /* no npm */ }
  roots.push("/opt/node-tools", "/opt/npm-tools");
  for (const root of roots) {
    for (const name of ["typescript"]) {
      try { return createRequire(path.join(root, "x.js"))(name); } catch { /* next */ }
    }
  }
  throw new Error("TypeScript bulunamadı: npm i -g typescript");
}
module.exports = load();
