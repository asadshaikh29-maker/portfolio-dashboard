// Local preview with made-up data: node dev/server.mjs, then open http://localhost:8788
// (Only for developers. The real site runs on Cloudflare Pages.)
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { buildPortfolio } from '../lib/portfolio.js';

const root = new URL('../public/', import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const tabs = JSON.parse(readFileSync(new URL('./sample-tabs.json', import.meta.url)));
delete tabs._note;

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/portfolio') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...buildPortfolio(tabs, { goldGbpPerGram: 100, goldSource: 'sample data' }), updatedAt: new Date().toISOString() }));
    return;
  }
  let file = normalize(join(root, url.pathname));
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('Not found'); return; }
  res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(8788, () => console.log('http://localhost:8788'));
