/**
 * Portfolio sheet reader.
 *
 * Paste this into your "Portfolio prices" sheet (Extensions > Apps Script),
 * run setup() once, then deploy it as a web app. See README.md for the steps.
 *
 * It returns every tab of the sheet as JSON, but only to a caller that sends
 * the secret token that setup() creates. The website's server sends that token;
 * your browser never sees it.
 */

function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('API_TOKEN');
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('API_TOKEN', token);
  }
  Logger.log('Your secret token (copy it into Cloudflare as SHEET_API_TOKEN):');
  Logger.log(token);
}

/** Run this only if you think the token has leaked, then update it in Cloudflare. */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('API_TOKEN');
  setup();
}

function doGet(e) {
  const token = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  const given = e && e.parameter ? e.parameter.token : '';
  if (!token || !given || given !== token) {
    return json_({ error: 'unauthorised' });
  }
  if (e.parameter.action === 'snapshot') return json_(saveSnapshot_(e.parameter.date, e.parameter.rows));
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const tabs = {};
  ss.getSheets().forEach(function (sheet) {
    const range = sheet.getDataRange();
    const values = range.getValues();
    const shown = range.getDisplayValues();
    // Formula errors such as #N/A come back as their text, so the site can spot them.
    tabs[sheet.getName()] = values.map(function (row, r) {
      return row.map(function (v, c) {
        // Dates are written in the sheet's own time zone, so a date stays on the same day.
        if (v instanceof Date) return Utilities.formatDate(v, tz, "yyyy-MM-dd'T'HH:mm:ss");
        const s = shown[r][c];
        if (typeof s === 'string' && s.charAt(0) === '#') return s;
        return v;
      });
    });
  });
  return json_({ updatedAt: new Date().toISOString(), tabs: tabs });
}

/**
 * Saves one day's value per account in the History tab (made if missing).
 * The website's server calls this once a day. A second call for the same day
 * replaces that day's figures rather than adding a duplicate.
 */
function saveSnapshot_(date, rowsJson) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { error: 'bad date' };
  let rows;
  try { rows = JSON.parse(rowsJson); } catch (err) { return { error: 'bad rows' }; }
  if (!Array.isArray(rows) || !rows.length) return { error: 'no rows' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName('History');
    if (!sheet) {
      sheet = ss.insertSheet('History');
      sheet.appendRow(['Date', 'Account', 'Value', 'Cost']);
      sheet.getRange('A:A').setNumberFormat('@'); // keep dates as plain text
    }
    const values = sheet.getDataRange().getDisplayValues();
    let saved = 0;
    rows.forEach(function (r) {
      const account = String(r.account || '').trim();
      const value = Number(r.value), cost = Number(r.cost);
      if (!account || !isFinite(value)) return;
      const line = [date, account, value, isFinite(cost) ? cost : ''];
      let at = -1;
      for (let i = 1; i < values.length; i++) {
        if (values[i][0] === date && values[i][1] === account) { at = i; break; }
      }
      if (at >= 0) sheet.getRange(at + 1, 1, 1, 4).setValues([line]);
      else { sheet.appendRow(line); values.push(line.map(String)); }
      saved++;
    });
    return { saved: saved };
  } finally {
    lock.releaseLock();
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
