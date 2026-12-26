// Font catalogue + lazy registration. Every face gets a private alias so weights/system fonts can never interfere.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';

export const MEDIA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONTS = JSON.parse(readFileSync(path.join(MEDIA_DIR, 'fonts', 'fonts.json'), 'utf8'));
const byId = new Map(FONTS.map(f => [f.id, f]));
const registered = new Set();

export const listFonts = () => FONTS.map(f => ({ ...f }));

const norm = s => String(s).toLocaleLowerCase('en').replace(/[^a-z0-9]/g, '');
/** Accepts a font id or a family name (loosely matched). Returns the catalogue entry or null. */
export function findFont(name) {
  if (!name) return null;
  if (byId.has(name)) return byId.get(name);
  const n = norm(name);
  return FONTS.find(f => norm(f.id) === n || norm(f.family) === n)
    || (n.length >= 4 && FONTS.find(f => norm(f.family).startsWith(n))) || null;
}
/** Registers the face (once) and returns the CSS family alias to use in ctx.font. */
export function useFont(name, fallback = 'cormorant') {
  const f = findFont(name) || findFont(fallback);
  const alias = 'DK_' + f.id.replace(/-/g, '_');
  if (!registered.has(alias)) {
    if (!GlobalFonts.registerFromPath(path.join(MEDIA_DIR, ...f.file.split('/')), alias)) throw new Error(`Yazı tipi yüklenemedi: ${f.family}`);
    registered.add(alias);
  }
  return alias;
}
