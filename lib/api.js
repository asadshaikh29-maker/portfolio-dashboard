// GET /api/portfolio — reads your Google Sheet on the server and returns the
// dashboard's numbers. Runs on Cloudflare Workers' free plan.
//
// Settings (Cloudflare > your Worker > Settings > Variables and secrets):
//   SHEET_API_URL       the Apps Script web app URL (ends in /exec)
//   SHEET_API_TOKEN     the token setup() printed (add it as a Secret)
//   (only if you don't use the Worker's own Access switch:)
//   TEAM_DOMAIN         e.g. https://yourteam.cloudflareaccess.com (or ACCESS_TEAM_DOMAIN)
//   POLICY_AUD          the Application Audience (AUD) tag(s), comma-separated (or ACCESS_AUD)
//   ALLOWED_EMAILS      optional, comma-separated, e.g. you@gmail.com

import { verifyAccess } from './access.js';
import { buildPortfolio, snapshotRows } from './portfolio.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
});

async function goldFallback(fetchImpl) {
  // Free, keyless indicative spot price (https://xaus.com/api), used only when
  // the sheet's XAU/GBP cell has no price. Cached at the edge for 5 minutes.
  try {
    const res = await fetchImpl('https://xaus.com/api/v1/spot?currency=GBP&unit=gram&compact=1', { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!res.ok) return null;
    const body = await res.json();
    const price = Number(body?.xau?.price);
    if (!Number.isFinite(price) || price <= 0 || String(body?.xau?.currency).toUpperCase() !== 'GBP') return null;
    return { goldGbpPerGram: price, goldSource: 'XAUS spot price (xaus.com)' };
  } catch {
    return null;
  }
}

async function readSheet(env, fetchImpl, params = {}) {
  const url = new URL(env.SHEET_API_URL);
  url.searchParams.set('token', env.SHEET_API_TOKEN);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetchImpl(url.toString(), { redirect: 'follow' });
  if (!res.ok) throw new Error(`Google returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error === 'unauthorised' ? 'The sheet rejected the token.' : body.error);
  return { tabs: body.tabs || {}, updatedAt: body.updatedAt || new Date().toISOString(), body };
}

/** Today's date in London, as YYYY-MM-DD. */
export const londonDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d);

async function valuePortfolio(tabs, fetchImpl) {
  const today = londonDate();
  let portfolio = buildPortfolio(tabs, { today });
  if (portfolio.holdings.some((h) => h.ticker.toUpperCase() === 'GOLD' && h.value === null)) {
    const gold = await goldFallback(fetchImpl);
    if (gold) portfolio = buildPortfolio(tabs, { ...gold, today });
  }
  return portfolio;
}

/**
 * Runs once a day from the Worker's cron trigger: values each account and asks
 * the Apps Script to save the figures in the sheet's History tab.
 */
export async function recordSnapshot(env, fetchImpl = fetch) {
  if (!env.SHEET_API_URL || !env.SHEET_API_TOKEN) throw new Error('SHEET_API_URL and SHEET_API_TOKEN are not set.');
  const { tabs } = await readSheet(env, fetchImpl);
  const portfolio = await valuePortfolio(tabs, fetchImpl);
  const rows = snapshotRows(portfolio.holdings);
  if (!rows.length) throw new Error('No account had a full set of prices.');
  const date = londonDate();
  const { body } = await readSheet(env, fetchImpl, { action: 'snapshot', date, rows: JSON.stringify(rows) });
  return { date, rows, saved: body.saved };
}

export async function onRequestGet({ request, env, ctx }, fetchImpl = fetch) {
  try {
    await verifyAccess(request, env, fetchImpl, ctx);
  } catch (e) {
    return json({ error: 'Sign in required.', detail: e.message }, 401);
  }

  if (!env.SHEET_API_URL || !env.SHEET_API_TOKEN) {
    return json({ error: 'The site is not connected to your sheet yet (SHEET_API_URL and SHEET_API_TOKEN).' }, 500);
  }

  let tabs, updatedAt;
  try {
    ({ tabs, updatedAt } = await readSheet(env, fetchImpl));
  } catch (e) {
    return json({ error: 'Could not read your sheet.', detail: e.message }, 502);
  }

  try {
    const portfolio = await valuePortfolio(tabs, fetchImpl);
    return json({ ...portfolio, updatedAt });
  } catch (e) {
    return json({ error: 'Your sheet is not in the expected layout.', detail: e.message }, 500);
  }
}
