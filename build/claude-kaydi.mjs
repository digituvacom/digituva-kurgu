// Registers our MCP server in Claude Desktop's own settings file. Run by the setup program with the bundled node.exe:
//   node claude-kaydi.mjs ekle <node.exe> <index.mjs>   |   node claude-kaydi.mjs sil
// Needed because many Windows builds of Claude Desktop do not open .mcpb files. Exit codes: 0 done, 4 Claude not found, 5 settings could not be changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY = 'digituva-kurgu', FILE = 'claude_desktop_config.json';
const [mode, node, script] = process.argv.slice(2);
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const sub = (d) => { try { return fs.readdirSync(d).map((n) => path.join(d, n)).filter(isDir); } catch { return []; } };

/** Every place Claude Desktop is known to keep its settings: classic, store package, and the newer Claude-Data. */
export function folders(env = process.env) {
  const home = os.homedir(), roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming'), local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const packages = sub(path.join(local, 'Packages')).filter((d) => /(^|\.)claude_/i.test(path.basename(d)));
  const data = [path.join(local, 'Claude-Data'), ...packages.map((d) => path.join(d, 'LocalCache', 'Local', 'Claude-Data'))]
    .flatMap(sub).filter((d) => /claude_/i.test(path.basename(d)) || fs.existsSync(path.join(d, FILE)));
  return [path.join(roaming, 'Claude'), ...packages.map((d) => path.join(d, 'LocalCache', 'Roaming', 'Claude')), ...data].filter(isDir);
}

function change(dir) {
  const file = path.join(dir, FILE); let text = null, config = {};
  if (fs.existsSync(file)) {
    text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    if (text.trim()) config = JSON.parse(text); // a damaged file is left alone
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('beklenmeyen içerik');
    if (config.mcpServers != null && (typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers))) throw new Error('beklenmeyen mcpServers');
  }
  if (mode === 'ekle') config.mcpServers = { ...config.mcpServers, [KEY]: { command: node, args: [script] } };
  else { if (!config.mcpServers?.[KEY]) return 'kayıt yok'; delete config.mcpServers[KEY]; }
  const next = JSON.stringify(config, null, 2);
  if (text !== null && text.trim() === next) return 'zaten kayıtlı';
  if (text !== null && !fs.existsSync(`${file}.digituva-yedek`)) fs.copyFileSync(file, `${file}.digituva-yedek`);
  const tmp = `${file}.digituva-gecici`; fs.writeFileSync(tmp, next); fs.renameSync(tmp, file);
  if (JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8'))) !== JSON.stringify(config)) throw new Error('yazılan ayar okunamadı');
  return mode === 'ekle' ? 'kaydedildi' : 'silindi';
}

if (mode === 'ekle' || mode === 'sil') {
  const lines = [], found = folders(); let ok = 0;
  for (const d of found) try { const r = change(d); ok++; lines.push(`${r}: ${path.join(d, FILE)}`); } catch (e) { lines.push(`HATA: ${path.join(d, FILE)}: ${e.message}`); }
  if (!found.length) lines.push('Claude masaüstü uygulamasının ayar klasörü bulunamadı.');
  console.log(lines.join('\n'));
  if (mode === 'ekle') try { const w = path.join(os.homedir(), 'DigituvaKurgu'); fs.mkdirSync(w, { recursive: true }); fs.writeFileSync(path.join(w, 'kurulum-kaydi.txt'), `${new Date().toISOString()}\r\n${lines.join('\r\n')}\r\n`); } catch { /* only a note for support */ }
  process.exitCode = !found.length ? 4 : ok < found.length ? 5 : 0;
}
