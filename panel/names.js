"use strict";
// Display names differ per Premiere language; match names do not.
// EN names are certain. The other languages are best-effort candidates; anything
// that does not match is reported in missingParams, never guessed.

const LUMETRI = {
  exposure: ["Exposure", "Belichtung", "Exposition", "Exposición", "Esposizione", "Exposição"],
  contrast: ["Contrast", "Kontrast", "Contraste", "Contrasto"],
  highlights: ["Highlights", "Glanzlichter", "Lichter", "Tons clairs", "Hautes lumières", "Iluminaciones", "Resaltados", "Luces altas", "Evidenziazioni", "Luci", "Realces", "Destaques"],
  shadows: ["Shadows", "Schatten", "Tiefen", "Ombres", "Tons foncés", "Sombras", "Ombre"],
  whites: ["Whites", "Weiß", "Weißtöne", "Blancs", "Blancos", "Bianchi", "Brancos"],
  blacks: ["Blacks", "Schwarz", "Schwarztöne", "Noirs", "Negros", "Neri", "Pretos"],
  temperature: ["Temperature", "Temperatur", "Farbtemperatur", "Température", "Temperatura"],
  tint: ["Tint", "Färbung", "Tönung", "Farbton", "Teinte", "Matiz", "Tinte", "Tinta", "Tonalidade"],
  saturation: ["Saturation", "Sättigung", "Saturación", "Saturazione", "Saturação"],
  vibrance: ["Vibrance", "Dynamik", "Lebendigkeit", "Vibración", "Vibranza", "Vividezza", "Vibração", "Vibratilidade"],
  fadedFilm: ["Faded Film", "Verblasster Film", "Verblichener Film", "Film délavé", "Film estompé", "Película descolorida", "Película atenuada", "Pellicola sbiadita", "Filme desbotado", "Filme esmaecido"],
  sharpen: ["Sharpen", "Schärfen", "Scharfzeichnen", "Netteté", "Accentuer", "Accentuation", "Enfocar", "Nitidez", "Nitidezza", "Tornar nítido"],
};
const SECTIONS = {
  basic: ["Basic Correction", "Grundlegende Korrektur", "Einfache Korrektur", "Correction de base", "Corrección básica", "Correzione di base", "Correzione base", "Correção básica"],
  creative: ["Creative", "Kreativ", "Créatif", "Création", "Creativo", "Creativa", "Criativo"],
  curves: ["Curves", "Kurven", "Courbes", "Curvas", "Curve"],
};
const CREATIVE_KEYS = new Set(["vibrance", "fadedFilm", "sharpen"]);

// Fixed parameter order of the intrinsic effects, used when the name is unknown.
const MOTION = {
  position: { names: ["Position", "Posición", "Posizione", "Posição"], index: 0 },
  scale: { names: ["Scale", "Skalierung", "Echelle", "Échelle", "Escala", "Scala"], index: 1 },
  rotation: { names: ["Rotation", "Drehung", "Rotación", "Rotazione", "Rotação"], index: 4 },
};
const OPACITY = {
  opacity: { names: ["Opacity", "Deckkraft", "Opacité", "Opacidad", "Opacità", "Opacidade"], index: 0 },
  blend: { names: ["Blend Mode", "Füllmethode", "Mischmodus", "Mode de fusion", "Modo de fusión", "Metodo di fusione", "Modo de mesclagem"], index: 1 },
};
const LEVEL = { names: ["Level", "Pegel", "Niveau", "Nivel", "Livello", "Nível"], index: 1 };

// Popup index order measured on Premiere 25.2.3 by the MIT "premiere-pro-mcp"
// project: alphabetical, then Subtract and Divide. Normal is 18, which is also
// what an untouched clip must read back, so the table is checked before use.
const BLEND_MODES = [
  "color", "colorburn", "colordodge", "darken", "darkercolor", "difference", "dissolve", "exclusion",
  "hardlight", "hardmix", "hue", "lighten", "lightercolor", "linearburn", "lineardodge", "linearlight",
  "luminosity", "multiply", "normal", "overlay", "pinlight", "saturation", "screen", "softlight",
  "vividlight", "subtract", "divide",
];

const fold = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const isOneOf = (name, candidates) => candidates.some((c) => fold(c) === fold(name));

/** @param {{index:number,name:string,param:any}[]} params @param {{names:string[],index:number}} spec */
function pick(params, spec) {
  return params.find((p) => isOneOf(p.name, spec.names)) || params.find((p) => p.index === spec.index) || null;
}

/**
 * Lumetri repeats names (Saturation is in Basic, Creative and HSL Secondary;
 * Sharpen, Temperature, Contrast also return in HSL Secondary), so a name is
 * only accepted inside its own section.
 * @template {{index:number,name:string}} P @param {P[]} params @returns {Record<string, P|null>}
 */
function resolveLumetri(params) {
  const header = (key, from) => params.findIndex((p, i) => i >= from && isOneOf(p.name, SECTIONS[key]));
  const basic = header("basic", 0);
  const creative = header("creative", basic + 1);
  const curves = header("curves", Math.max(basic, creative) + 1);
  const end = params.length;
  const basicRange = [basic + 1, creative >= 0 ? creative : curves >= 0 ? curves : end];
  let creativeRange = [creative + 1, curves >= 0 ? curves : end];
  if (creative < 0) {
    // No readable headers: Creative starts at Faded Film, which exists only there.
    const film = params.findIndex((p) => isOneOf(p.name, LUMETRI.fadedFilm));
    creativeRange = film >= 0 ? [film, curves >= 0 ? curves : end] : [end, end];
  }
  /** @type {Record<string, P|null>} */ const out = {};
  for (const key of Object.keys(LUMETRI)) {
    const [from, to] = CREATIVE_KEYS.has(key) ? creativeRange : basicRange;
    out[key] = params.slice(from, to).find((p) => isOneOf(p.name, LUMETRI[key])) || null;
  }
  return out;
}

const TRANSITIONS = {
  cross_dissolve: ["crossdissolvenew", "crossdissolve"],
  film_dissolve: ["filmdissolve"],
  dip_black: ["diptoblack"],
  dip_white: ["diptowhite"],
};
const bare = (matchName) => String(matchName).replace(/^(AE|PR)\./i, "").replace(/ADBE/gi, "").replace(/[^a-z0-9]/gi, "").toLowerCase();

/** Friendly name or exact match name -> installed match name, or null. */
function resolveTransition(type, installed) {
  if (installed.includes(type)) return type;
  const wanted = TRANSITIONS[type] || [bare(type)];
  for (const key of wanted) {
    const exact = installed.find((name) => bare(name) === key);
    if (exact) return exact;
  }
  for (const key of wanted) {
    const near = key && installed.find((name) => bare(name).startsWith(key));
    if (near) return near;
  }
  return null;
}

module.exports = { LUMETRI, MOTION, OPACITY, LEVEL, BLEND_MODES, fold, bare, pick, resolveLumetri, resolveTransition };
