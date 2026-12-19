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

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
