import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPortfolio, OZ_IN_GRAMS } from '../lib/portfolio.js';
import { onRequestGet } from '../lib/api.js';

const tabs = JSON.parse(readFileSync(new URL('../dev/sample-tabs.json', import.meta.url)));
delete tabs._note;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('values holdings in GBP, converting USD and GBX, skipping FX rows', () => {
  const p = buildPortfolio(tabs, { goldGbpPerGram: 100, goldSource: 'test' });
  const t = Object.fromEntries(p.holdings.map((h) => [h.ticker, h]));
  assert.deepEqual(Object.keys(t).sort(), ['AAA', 'BBB', 'CASH', 'CCC', 'GOLD']);
  close(t.AAA.value, 1250);
  close(t.BBB.priceGBP, 100 / 1.28); // Price (GBP) was #N/A, so derived from USD price
  close(t.GOLD.value, 1000);
  close(t.CCC.gain, 351.5 - 500);
  assert.equal(t.AAA.type, 'ETF');
  const total = 1250 + 1000 / 1.28 + 351.5 + 1000 + 20;
  close(p.summary.value, total);
  close(p.summary.cost, 2920);
  close(p.holdings.reduce((s, h) => s + h.weight, 0), 1);
  close(p.summary.realised, 110.25);
  close(p.summary.dividends, 7.1);
  assert.equal(p.divMonthly.length, 6);
  assert.equal(p.divMonthly[1].amount, 0);
  assert.equal(p.meta.goldSource, 'test');
});

test('uses XAU/GBP from the sheet when it has a price', () => {
  const t2 = structuredClone(tabs);
  t2.Holdings[8][6] = 3110.34768;
  const p = buildPortfolio(t2, { goldGbpPerGram: 1 });
  close(p.holdings.find((h) => h.ticker === 'GOLD').priceGBP, 3110.34768 / OZ_IN_GRAMS);
  assert.match(p.meta.goldSource, /Google Finance/);
});

test('without a gold price, gold is left out of value and cost', () => {
  const p = buildPortfolio(tabs);
  assert.deepEqual(p.meta.missingPrices, ['GOLD']);
  close(p.summary.cost, 2320);
});

test('works with only the holdings tab', () => {
  const p = buildPortfolio({ Untitled: tabs.Holdings });
  assert.equal(p.summary.realised, null);
  assert.equal(p.summary.dividends, null);
  assert.equal(p.holdings.find((h) => h.ticker === 'AAA').type, 'Other');
});

// ---- endpoint with a real signed Access token ----
const b64url = (buf) => Buffer.from(buf).toString('base64url');
let kidN = 0;
async function setupAccess() {
  const kid = 'k' + (++kidN);
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid };
  const sign = async (payload) => {
    const h = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
    const p = b64url(JSON.stringify(payload));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64url(sig)}`;
  };
  return { jwk, sign };
}
const env = { TEAM_DOMAIN: 'https://team.cloudflareaccess.com', POLICY_AUD: 'previewaud, aud123', ALLOWED_EMAILS: 'me@example.com', SHEET_API_URL: 'https://script.google.com/macros/s/x/exec', SHEET_API_TOKEN: 'secret' };

function fakeFetch(jwk, calls) {
  return async (url) => {
    calls.push(String(url));
    if (String(url).includes('/cdn-cgi/access/certs')) return Response.json({ keys: [jwk] });
    if (String(url).startsWith(env.SHEET_API_URL)) {
      return new URL(url).searchParams.get('token') === 'secret' ? Response.json({ updatedAt: '2026-01-01T00:00:00Z', tabs }) : Response.json({ error: 'unauthorised' });
    }
    if (String(url).startsWith('https://xaus.com/')) return Response.json({ xau: { price: 100, currency: 'GBP', unit: 'gram' } });
    return new Response('nope', { status: 404 });
  };
}

test('endpoint: valid Access token gets data, with gold fallback', async () => {
  const { jwk, sign } = await setupAccess();
  const now = Math.floor(Date.now() / 1000);
  const token = await sign({ iss: 'https://team.cloudflareaccess.com', aud: ['aud123'], email: 'me@example.com', exp: now + 600, nbf: now - 10 });
  const calls = [];
  const res = await onRequestGet({ request: new Request('https://x.pages.dev/api/portfolio', { headers: { 'Cf-Access-Jwt-Assertion': token } }), env }, fakeFetch(jwk, calls));
  assert.equal(res.status, 200);
  const body = await res.json();
  close(body.holdings.find((h) => h.ticker === 'GOLD').value, 1000);
  assert.ok(calls.some((c) => c.startsWith('https://xaus.com/')));
  assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
});

test('endpoint: rejects missing, wrong-audience, expired, wrong-email and forged tokens', async () => {
  const { jwk, sign } = await setupAccess();
  const other = await setupAccess();
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: 'https://team.cloudflareaccess.com', aud: ['aud123'], email: 'me@example.com', exp: now + 600 };
  const cases = [
    null,
    await sign({ ...good, aud: ['other'] }),
    await sign({ ...good, exp: now - 5 }),
    await sign({ ...good, email: 'someone@else.com' }),
    await sign({ ...good, iss: 'https://evil.cloudflareaccess.com' }),
    await other.sign(good), // signed by a key Access doesn't publish
  ];
  for (const tok of cases) {
    const headers = tok ? { 'Cf-Access-Jwt-Assertion': tok } : {};
    const calls = [];
    const res = await onRequestGet({ request: new Request('https://x.pages.dev/api/portfolio', { headers }), env }, fakeFetch(jwk, calls));
    assert.equal(res.status, 401);
    assert.ok(!calls.some((c) => c.startsWith(env.SHEET_API_URL)), 'sheet must not be read');
  }
});

test('endpoint: refuses when Access is not configured', async () => {
  const res = await onRequestGet({ request: new Request('https://x/api/portfolio'), env: { SHEET_API_URL: 'a', SHEET_API_TOKEN: 'b' } }, async () => { throw new Error('no fetch'); });
  assert.equal(res.status, 401);
});

test('endpoint: Worker-level Access (ctx.access) with allow-list', async () => {
  const base = { ALLOWED_EMAILS: 'me@example.com', SHEET_API_URL: env.SHEET_API_URL, SHEET_API_TOKEN: 'secret' };
  const mk = (email) => ({ access: { aud: 'x', getIdentity: async () => ({ email }) } });
  const calls = [];
  let res = await onRequestGet({ request: new Request('https://x/api/portfolio'), env: base, ctx: mk('Me@Example.com') }, fakeFetch({}, calls));
  assert.equal(res.status, 200);
  res = await onRequestGet({ request: new Request('https://x/api/portfolio'), env: base, ctx: mk('other@example.com') }, fakeFetch({}, []));
  assert.equal(res.status, 401);
  res = await onRequestGet({ request: new Request('https://x/api/portfolio'), env: { ...base, ALLOWED_EMAILS: '' }, ctx: mk('me@example.com') }, fakeFetch({}, []));
  assert.equal(res.status, 401);
});

test('endpoint: TEAM_DOMAIN without POLICY_AUD still checks team signature and email', async () => {
  const { jwk, sign } = await setupAccess();
  const now = Math.floor(Date.now() / 1000);
  const e2 = { ...env, POLICY_AUD: '' };
  const ok = await sign({ iss: 'https://team.cloudflareaccess.com', aud: ['anything'], email: 'me@example.com', exp: now + 600 });
  let res = await onRequestGet({ request: new Request('https://x/api/portfolio', { headers: { 'Cf-Access-Jwt-Assertion': ok } }), env: e2 }, fakeFetch(jwk, []));
  assert.equal(res.status, 200);
  const bad = await sign({ iss: 'https://team.cloudflareaccess.com', aud: ['anything'], email: 'x@example.com', exp: now + 600 });
  res = await onRequestGet({ request: new Request('https://x/api/portfolio', { headers: { 'Cf-Access-Jwt-Assertion': bad } }), env: e2 }, fakeFetch(jwk, []));
  assert.equal(res.status, 401);
  res = await onRequestGet({ request: new Request('https://x/api/portfolio', { headers: { 'Cf-Access-Jwt-Assertion': ok } }), env: { ...e2, ALLOWED_EMAILS: '' } }, fakeFetch(jwk, []));
  assert.equal(res.status, 401);
});

// ---- history and Lifetime ISA ----
import { buildHistory, buildLisa, snapshotRows } from '../lib/portfolio.js';
import { recordSnapshot } from '../lib/api.js';

test('history: carries an account forward on dates it is missing, and adds today live', () => {
  const grid = [
    ['Date', 'Account', 'Value', 'Cost'],
    ['2026-01-01', 'A', 100, 90], ['2026-01-01', 'B', 50, 50],
    ['2026-01-02', 'A', 110, 90],
    ['2026-01-03T00:00:00', 'B', 60, 50],
    ['not a date', 'A', 1, 1], ['2026-01-04', 'A', '#N/A', 1],
  ];
  const h = buildHistory(grid, [{ account: 'A', value: 120 }, { account: 'C', value: 5 }], '2026-01-05');
  assert.deepEqual(h.points.map((p) => p.date), ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-05']);
  assert.deepEqual(h.points.map((p) => p.total), [150, 160, 170, 185]);
  assert.equal(h.points[1].byAccount.B, 50);
  assert.equal(h.points[0].byAccount.C, 0);
  assert.deepEqual(h.accounts, ['A', 'B', 'C']);
});

test('history: works with no History tab', () => {
  const p = buildPortfolio({ Untitled: tabs.Holdings }, { goldGbpPerGram: 100, today: '2026-02-01' });
  assert.equal(p.history.points.length, 1);
  close(p.history.points[0].total, p.summary.value);
});

test('snapshot rows leave out an account with a missing price', () => {
  const p = buildPortfolio(tabs, { today: '2026-02-01' }); // gold has no price
  const rows = snapshotRows(p.holdings);
  assert.ok(!rows.some((r) => r.account === 'Vault'));
  assert.ok(rows.some((r) => r.account === 'Broker A'));
});

test('lisa: estimates the bonus as a fifth of cost, or uses a LISA tab', () => {
  const p = buildPortfolio(tabs, { goldGbpPerGram: 100 });
  const l = p.lisa;
  assert.equal(l.account, 'Lifetime ISA');
  close(l.cost, 520); close(l.bonus, 104); close(l.paidIn, 416); close(l.growth, 371.5 - 520);
  assert.equal(l.source, 'estimate');
  const l2 = buildLisa(p.holdings, [['Date', 'Paid in', 'Bonus'], ['2025-01-01', 400, 100], ['2025-02-01', 16, 4]]);
  close(l2.bonus, 104); close(l2.paidIn, 416);
  assert.equal(l2.source, 'sheet');
  assert.equal(buildLisa(p.holdings.filter((h) => h.account !== 'Lifetime ISA'), null), null);
});

test('recordSnapshot sends today\'s per-account values to the sheet', async () => {
  const calls = [];
  const f = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.searchParams.get('action') === 'snapshot') return Response.json({ saved: JSON.parse(u.searchParams.get('rows')).length });
    if (String(url).startsWith(env.SHEET_API_URL)) return Response.json({ updatedAt: 'x', tabs });
    if (String(url).startsWith('https://xaus.com/')) return Response.json({ xau: { price: 100, currency: 'GBP', unit: 'gram' } });
    return new Response('nope', { status: 404 });
  };
  const r = await recordSnapshot(env, f);
  assert.equal(r.saved, 3);
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
  const u = new URL(calls.find((c) => c.includes('action=snapshot')));
  assert.equal(u.searchParams.get('token'), 'secret');
  assert.ok(JSON.parse(u.searchParams.get('rows')).some((x) => x.account === 'Vault' && x.value === 1000));
});
