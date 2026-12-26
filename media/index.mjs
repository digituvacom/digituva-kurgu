// Digituva Kurgu media module: titles, fonts, looks, overlays. See CONTRACT.md "Media module API".
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from './lib/fonts.mjs';
export { listFonts } from './lib/fonts.mjs';
export { listTitleStyles, renderTitle, previewTitle } from './titles.mjs';
export { listOverlays, renderOverlay, previewOverlay } from './overlays.mjs';
const LOOKS = JSON.parse(readFileSync(path.join(MEDIA_DIR, 'looks.json'), 'utf8'));
export const listLooks = () => LOOKS.map(({ id, name, description, params, category }) => ({ id, name, description, params: { ...params }, category }));
/** Absolute path of a look's .cube file. */
export const lutPath = id => path.join(MEDIA_DIR, 'luts', id + '.cube');
