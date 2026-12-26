// Lazy wrapper around ../../media (built separately). The server must start without it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UserError, log } from './util.mjs';

const file = process.env.DIGITUVA_MEDIA || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'media', 'index.mjs');
let mod = null; export let mediaError = null;
export async function media(fn) {
  if (!mod) {
    if (!fs.existsSync(file)) mediaError = 'Yazı, görünüm ve ışık efekti paketi (media) bulunamadı. Digituva Kurgu\'yu yeniden kurun.';
    else try { mod = await import(pathToFileURL(file).href); mediaError = null; } catch (e) { log(e.stack); mediaError = `Yazı, görünüm ve ışık efekti paketi (media) açılamadı: ${String(e.message).split('\n')[0]}`; }
    if (!mod) throw new UserError(mediaError, 'MEDIA_YOK');
  }
  if (fn && typeof mod[fn] !== 'function') throw new UserError(`Media paketinde "${fn}" işlevi yok; paket sürümü eski olabilir.`, 'MEDIA_YOK');
  return fn ? mod[fn] : mod;
}
export async function findLook(id) {
  if (!id) return null; const looks = await (await media('listLooks'))(); const l = looks.find((x) => x.id === id);
  if (!l) throw new UserError(`"${id}" adında bir görünüm yok. Seçenekler: ${looks.map((x) => x.id).join(', ')}`, 'GORUNUM_YOK'); return l;
}
