# Portfolio dashboard

A private, single-user portfolio dashboard. It runs on Cloudflare Pages (free plan)
behind Cloudflare Access, and reads live figures from a Google Sheet. It uses no AI
or paid APIs when it runs, and **this repository contains no portfolio figures**:
they live only in the Google Sheet.

## How it fits together

```
Browser ──(Cloudflare Access login)──► Cloudflare Pages
                                         ├─ public/            static page, charts (d3)
                                         └─ functions/api/portfolio.js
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

## Cloudflare settings

Build: framework preset **None**, build command empty, output directory `public`.

Variables and secrets (Settings → Variables and secrets, Production):

| Name | Type | Value |
|------|------|-------|
| `SHEET_API_URL` | Text | Apps Script web app URL ending in `/exec` |
| `SHEET_API_TOKEN` | Secret | Token printed by `setup()` in the Apps Script |
| `ACCESS_TEAM_DOMAIN` | Text | `<team>.cloudflareaccess.com` |
| `ACCESS_AUD` | Text | Application Audience (AUD) tag(s) of the Access application(s), comma-separated |
| `ALLOWED_EMAILS` | Text | Your email (optional extra check) |

## Developing

`npm test` runs the unit tests. `npm run dev` serves the page at http://localhost:8788
with made-up sample data from `dev/sample-tabs.json`.
