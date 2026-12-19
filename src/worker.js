// Cloudflare Worker entry: /api/portfolio is answered here; everything else is
// served from ./public as static files (with headers from public/_headers).
import { onRequestGet, recordSnapshot } from '../lib/api.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/portfolio') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return onRequestGet({ request, env, ctx });
    }
    return env.ASSETS.fetch(request);
  },
  // Daily cron (see wrangler.jsonc): saves each account's value to the History tab.
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(recordSnapshot(env).then(
      (r) => console.log('Snapshot saved', r.date, r.rows.length, 'accounts'),
      (e) => console.error('Snapshot failed:', e.message),
    ));
  },
};
