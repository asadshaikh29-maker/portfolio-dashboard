# Portfolio dashboard

A private, single-user portfolio dashboard. It runs on Cloudflare Workers with static assets (free plan)
behind Cloudflare Access, and reads live figures from a Google Sheet. It uses no AI
or paid APIs when it runs, and **this repository contains no portfolio figures**:
they live only in the Google Sheet.

## How it fits together

```
Browser ──(Cloudflare Access login)──► Cloudflare Worker (src/worker.js)
                                         ├─ public/            static page, charts (d3)
                                         └─ /api/portfolio  →  lib/api.js
                                               │ 1. checks the Access sign-in token
                                               │ 2. calls the Apps Script with a secret token
                                               ▼
                                     Google Apps Script (apps-script/Code.gs)
                                               │ returns every tab of the sheet as JSON
                                               ▼
                                     "Portfolio prices" Google Sheet (GOOGLEFINANCE prices)
```

* Gold uses `XAU/GBP` from the sheet when Google Finance has a price. Google Finance
  usually returns `#N/A` for gold, so the server then falls back to the free, keyless
  [XAUS spot API](https://xaus.com/api) (GBP per gram, cached for 5 minutes).
* The data endpoint refuses any request without a valid Cloudflare Access token for
  this app (signature, issuer, audience, expiry and optional email allow-list are all checked).

## Sheet layout

| Tab | Required columns | Used for |
|-----|------------------|----------|
| any name (the first tab with `Ticker` and `Units`) | Ticker, Name, Account, Units, Cost (GBP), Price, Currency, Price (GBP) | Holdings. Rows `GBP/USD` and `XAU/GBP` give FX and gold. |
| `Categories` (optional) | Ticker, Type, Region, Sector | Allocation breakdowns |
| `Dividends` (optional) | Date, Ticker, Name, Amount | Dividends chart and total |
| `Realised` (optional) | Ticker, Name, Gain | Realised gains table and total |
| `History` (made automatically) | Date, Account, Value, Cost | Value-over-time chart. The Worker's daily cron saves one row per account. |
| `LISA` (optional) | Date, Paid in, Bonus | Exact Lifetime ISA bonus. Without it the bonus is estimated as a fifth of the account's cost. |

## Daily history

`wrangler.jsonc` sets a cron trigger (21:30 UTC daily). The Worker values each account
and calls the Apps Script with `action=snapshot`, which writes that day's rows to the
`History` tab (creating it the first time, and replacing the day's rows if run twice).
After changing `apps-script/Code.gs`, paste it into the sheet's Apps Script and publish a
new version of the existing deployment (Deploy → Manage deployments → Edit → New version),
so the web app URL stays the same.

## Cloudflare settings

The Worker is configured by `wrangler.jsonc` (its `name` must match the Worker's name
in the dashboard). Builds run `npx wrangler deploy` on each push to `main`.

Variables and secrets (Worker → Settings → Variables and secrets):

| Name | Type | Value |
|------|------|-------|
| `SHEET_API_URL` | Text | Apps Script web app URL ending in `/exec` |
| `SHEET_API_TOKEN` | Secret | Token printed by `setup()` in the Apps Script |
| `TEAM_DOMAIN` | Text | Only if not using Worker-level Access: `https://<team>.cloudflareaccess.com` |
| `POLICY_AUD` | Text | Only if not using Worker-level Access: Application Audience (AUD) tag(s) of the Access application(s), comma-separated |
| `ALLOWED_EMAILS` | Text | Your email (optional extra check) |

## Developing

`npm test` runs the unit tests. `npm run dev` serves the page at http://localhost:8788
with made-up sample data from `dev/sample-tabs.json`.
