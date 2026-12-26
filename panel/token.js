"use strict";
// The key is made by the Claude side on this computer (server/src/token.mjs); nothing secret ships with the panel.
const KEY_PATH = ["DigituvaKurgu", "baglanti-anahtari.txt"];

/** @param {any} [req] @returns {string|null} null while the Claude side has not run yet */
function loadToken(req) {
  // Written as plain calls so UXP and the type check both see them.
  /** @type {any} */ const os = req ? req("os") : require("os");
  /** @type {any} */ const fs = req ? req("fs") : require("fs");
  try {
    const home = String(os.homedir()).replace(/\\/g, "/").replace(/\/+$/, "");
    const url = "file:" + (home[0] === "/" ? "" : "/") + home + "/" + KEY_PATH.join("/");
    const text = String(fs.readFileSync(url, { encoding: "utf-8" })).trim();
    return /^[0-9a-f]{48}$/.test(text) ? text : null;
  } catch (_) { return null; }
}
module.exports = { loadToken };
