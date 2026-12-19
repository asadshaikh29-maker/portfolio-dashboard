// Cloudflare Worker entry: /api/portfolio is answered here; everything else is
// served from ./public as static files (with headers from public/_headers).
import { onRequestGet } from '../lib/api.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/portfolio') {
      if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
      return onRequestGet({ request, env, ctx });
    }
    return env.ASSETS.fetch(request);
  },
};
