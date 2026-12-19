// Turns the sheet's tabs into the numbers the dashboard shows. All figures in GBP.

export const OZ_IN_GRAMS = 31.1034768;

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (s.startsWith('#')) return null; // #N/A and other formula errors
  const n = Number(s.replace(/[£$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const str = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

/** Rows of a tab as objects keyed by lower-cased header, starting from the first row that has `required`. */
export function tabRows(grid, required = []) {
  if (!Array.isArray(grid)) return [];
  const want = required.map((r) => r.toLowerCase());
  const hi = grid.findIndex((row) => {
    const cells = row.map((c) => String(c).trim().toLowerCase());
    return want.every((w) => cells.includes(w));
  });
  if (hi < 0) return [];
  const header = grid[hi].map((c) => String(c).trim().toLowerCase());
  return grid.slice(hi + 1).map((row) => {
    const o = {};
    header.forEach((h, i) => { if (h) o[h] = row[i]; });
    return o;
  });
}

function findTab(tabs, name) {
  const key = Object.keys(tabs).find((k) => k.trim().toLowerCase() === name);
  return key ? tabs[key] : null;
}

/** The holdings tab is the first one with Ticker and Units columns. */
function findHoldingsTab(tabs) {
  for (const name of Object.keys(tabs)) {
    if (tabRows(tabs[name], ['ticker', 'units']).length) return tabs[name];
  }
  return null;
}

/**
 * @param {object} tabs     tab name -> 2D array of cells, as the Apps Script returns
 * @param {object} opts     { goldGbpPerGram?: number, goldSource?: string }
 */
export function buildPortfolio(tabs, opts = {}) {
  const grid = findHoldingsTab(tabs);
  if (!grid) throw new Error('No tab with Ticker and Units columns was found in the sheet.');
  const sheet = tabRows(grid, ['ticker', 'units']);

  const byTicker = (t) => sheet.find((r) => str(r.ticker) === t);
  const gbpusd = num(byTicker('GBP/USD')?.price);
  const xaugbp = num(byTicker('XAU/GBP')?.price);

  let goldPerGram = null;
  let goldSource = null;
  if (xaugbp) { goldPerGram = xaugbp / OZ_IN_GRAMS; goldSource = 'Google Finance (XAU/GBP in your sheet)'; }
  else if (opts.goldGbpPerGram) { goldPerGram = opts.goldGbpPerGram; goldSource = opts.goldSource || 'Live spot price'; }

  const catRows = tabRows(findTab(tabs, 'categories'), ['ticker']);
  const cat = {};
  catRows.forEach((c) => { if (str(c.ticker)) cat[str(c.ticker)] = c; });

  const skip = new Set(['GBP/USD', 'XAU/GBP', 'TOTAL']);
  const holdings = sheet
    .filter((r) => str(r.ticker) && !skip.has(str(r.ticker).toUpperCase()) && num(r.units) !== null)
    .map((r) => {
      const ticker = str(r.ticker);
      const units = num(r.units);
      const price = num(r.price);
      const currency = (str(r.currency) || 'GBP').toUpperCase();
      let priceGBP = num(r['price (gbp)']);
      if (ticker.toUpperCase() === 'GOLD') priceGBP = goldPerGram;
      else if (priceGBP === null && price !== null) {
        priceGBP = currency === 'GBX' ? price / 100 : currency === 'USD' ? (gbpusd ? price / gbpusd : null) : price;
      }
      const value = priceGBP === null ? null : units * priceGBP;
      const cost = num(r['cost (gbp)']);
      const gain = value === null || cost === null ? null : value - cost;
      const c = cat[ticker] || {};
      return {
        ticker, name: str(r.name) || ticker, account: str(r.account) || 'Other',
        type: str(c.type) || 'Other', region: str(c.region) || 'Other', sector: str(c.sector) || 'Other',
        units, priceGBP, value, cost, gain, gainPct: gain === null || !cost ? null : gain / cost,
      };
    });
  const total = holdings.reduce((s, d) => s + (d.value || 0), 0);
  holdings.forEach((d) => { d.weight = total && d.value !== null ? d.value / total : null; });
  holdings.sort((a, b) => (b.value || 0) - (a.value || 0));

  const dividends = tabRows(findTab(tabs, 'dividends'), ['date', 'amount'])
    .map((d) => ({ date: str(d.date) ? str(d.date).slice(0, 10) : null, ticker: str(d.ticker), name: str(d.name), amount: num(d.amount) }))
    .filter((d) => d.date && d.amount !== null);

  const realised = tabRows(findTab(tabs, 'realised'), ['gain'])
    .map((d) => ({ ticker: str(d.ticker), name: str(d.name) || str(d.ticker), gain: num(d.gain) }))
    .filter((d) => d.name && d.gain !== null)
    .sort((a, b) => b.gain - a.gain);

  const cost = holdings.reduce((s, d) => s + (d.cost || 0), 0);
  const missing = holdings.filter((d) => d.value === null).map((d) => d.ticker);
  const top = holdings.filter((d) => d.ticker.toUpperCase() !== 'CASH')[0] || {};
  const summary = {
    value: total, cost: missing.length ? holdings.filter((d) => d.value !== null).reduce((s, d) => s + (d.cost || 0), 0) : cost,
    realised: realised.length ? realised.reduce((s, d) => s + d.gain, 0) : null,
    dividends: dividends.length ? dividends.reduce((s, d) => s + d.amount, 0) : null,
    topName: top.name || null, topWeight: top.weight ?? null,
  };
  summary.gain = summary.value - summary.cost;
  summary.gainPct = summary.cost ? summary.gain / summary.cost : null;

  const allocation = {};
  for (const dim of ['type', 'region', 'sector', 'account']) {
    const m = new Map();
    holdings.forEach((d) => m.set(d[dim], (m.get(d[dim]) || 0) + (d.value || 0)));
    allocation[dim] = [...m].sort((a, b) => b[1] - a[1]).map(([group, value]) => ({ group, value, weight: total ? value / total : null }));
  }

  const today = opts.today || new Date().toISOString().slice(0, 10);
  return {
    holdings, summary, allocation, dividends, divMonthly: monthly(dividends), realised,
    history: buildHistory(findTab(tabs, 'history'), snapshotRows(holdings), today),
    lisa: buildLisa(holdings, findTab(tabs, 'lisa')),
    meta: { gbpusd, goldPerGram, goldSource, missingPrices: missing, hasDividends: dividends.length > 0, hasRealised: realised.length > 0 },
  };
}

function monthly(dividends) {
  const m = new Map();
  dividends.forEach((d) => { const k = d.date.slice(0, 7); m.set(k, (m.get(k) || 0) + d.amount); });
  const keys = [...m.keys()].sort();
  if (!keys.length) return [];
  const out = [];
  let [y, mo] = keys[0].split('-').map(Number);
  const [ly, lm] = keys[keys.length - 1].split('-').map(Number);
  while (y < ly || (y === ly && mo <= lm)) {
    const k = `${y}-${String(mo).padStart(2, '0')}`;
    out.push({ month: k, amount: Math.round((m.get(k) || 0) * 100) / 100 });
    mo += 1; if (mo > 12) { mo = 1; y += 1; }
  }
  return out;
}

/**
 * One row per account for today's snapshot: { account, value, cost }.
 * An account with any holding that has no price is left out, so a missing
 * price never shows up as a sudden drop in the history chart.
 */
export function snapshotRows(holdings) {
  const m = new Map();
  holdings.forEach((h) => {
    const a = m.get(h.account) || { account: h.account, value: 0, cost: 0, missing: false };
    if (h.value === null) a.missing = true; else { a.value += h.value; a.cost += h.cost || 0; }
    m.set(h.account, a);
  });
  return [...m.values()].filter((a) => !a.missing).map(({ account, value, cost }) => ({
    account, value: Math.round(value * 100) / 100, cost: Math.round(cost * 100) / 100,
  }));
}

/**
 * Value over time from the History tab (Date, Account, Value), plus today's live
 * figures as the last point. An account missing on a date keeps its last value.
 */
export function buildHistory(grid, live = [], today = null) {
  const byDate = new Map();
  tabRows(grid, ['date', 'account', 'value']).forEach((r) => {
    const date = str(r.date) ? str(r.date).slice(0, 10) : null;
    const account = str(r.account);
    const value = num(r.value) ?? num(r['value (gbp)']);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !account || value === null) return;
    if (!byDate.has(date)) byDate.set(date, new Map());
    byDate.get(date).set(account, value);
  });
  if (today && live.length) {
    const m = byDate.get(today) || new Map();
    live.forEach((r) => m.set(r.account, r.value));
    byDate.set(today, m);
  }
  const dates = [...byDate.keys()].sort();
  const accounts = [];
  dates.forEach((d) => byDate.get(d).forEach((v, a) => { if (!accounts.includes(a)) accounts.push(a); }));
  const last = {};
  const points = dates.map((date) => {
    const row = byDate.get(date);
    const byAccount = {};
    accounts.forEach((a) => {
      if (row.has(a)) last[a] = row.get(a);
      byAccount[a] = last[a] ?? 0;
    });
    const total = Object.values(byAccount).reduce((s, v) => s + v, 0);
    return { date, total: Math.round(total * 100) / 100, byAccount };
  });
  // Largest account first, so colours follow a stable order.
  const latest = points.length ? points[points.length - 1].byAccount : {};
  accounts.sort((a, b) => (latest[b] || 0) - (latest[a] || 0));
  return { accounts, points };
}

/** Lifetime ISA split: what you paid in, the government bonus, and growth. */
export function buildLisa(holdings, grid) {
  const isLisa = (a) => /lifetime|\blisa\b/i.test(a || '');
  const rows = holdings.filter((h) => isLisa(h.account));
  if (!rows.length) return null;
  const missing = rows.some((h) => h.value === null);
  const value = rows.reduce((s, h) => s + (h.value || 0), 0);
  const cost = rows.reduce((s, h) => s + (h.cost || 0), 0);
  const entries = tabRows(grid, ['bonus']);
  let bonus, paidIn, source;
  if (entries.length) {
    bonus = entries.reduce((s, r) => s + (num(r.bonus) || 0), 0);
    const hasPaid = entries.some((r) => num(r['paid in']) !== null);
    paidIn = hasPaid ? entries.reduce((s, r) => s + (num(r['paid in']) || 0), 0) : cost - bonus;
    source = 'sheet';
  } else {
    // The bonus is 25% of what you pay in, so it is one fifth of the total.
    bonus = cost * 0.2; paidIn = cost - bonus; source = 'estimate';
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  return { account: rows[0].account, value: missing ? null : r2(value), cost: r2(cost), bonus: r2(bonus), paidIn: r2(paidIn), growth: missing ? null : r2(value - cost), source };
}
