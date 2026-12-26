#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Bridge } from './bridge.mjs';
import { Jobs } from './jobs.mjs';
import { INSTRUCTIONS, registerTools } from './tools.mjs';
import { TOKEN } from './token.mjs';
import { killAllChildren, log } from './util.mjs';

// stdout belongs to the MCP protocol; libraries must not print there.
console.log = console.info = console.debug = console.warn = (...a) => log(...a);
process.on('uncaughtException', (e) => { if (e?.code === 'EPIPE') return shutdown(); log('Beklenmeyen hata:', e?.stack ?? e); });
process.on('unhandledRejection', (e) => log('Beklenmeyen hata:', e?.stack ?? e));

let bridge;
const jobs = new Jobs({ onProgress: (j) => bridge?.event({ type: 'progress', job: j.id, pct: j.pct, text: j.text, done: !!j.finishedAt }) });
bridge = new Bridge({ onRequest: (m) => { if (m.action === 'cancel') jobs.cancelAll(); }, isBusy: () => jobs.active().length > 0 });

let closing = false;
function shutdown() {
  if (closing) return; closing = true;
  jobs.cancelAll(); killAllChildren(); bridge.close();
  setTimeout(() => process.exit(0), 200);
}
process.stdin.on('end', shutdown); process.stdin.on('close', shutdown);
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown); process.on('exit', killAllChildren);

const server = new McpServer({ name: 'digituva-kurgu', version: '1.0.0' }, { instructions: INSTRUCTIONS });
registerTools(server, { bridge, jobs });
if (/^__.*__$/.test(process.env.DIGITUVA_TOKEN || TOKEN)) log('UYARI: köprü anahtarı kurulum paketinde değiştirilmemiş; bu bilgisayardaki her program bağlanabilir.');
await server.connect(new StdioServerTransport());
if (!(await bridge.start())) log(bridge.detail);
