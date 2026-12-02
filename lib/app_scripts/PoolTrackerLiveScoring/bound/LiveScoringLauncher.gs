// Replace this once when the central domain-restricted operator deployment is created.
// Tracker copies inherit the configured URL; no per-tournament code change is required.
const POOL_TRACKER_OPERATOR_DEPLOYMENT_URL = 'CONFIGURE_OPERATOR_DEPLOYMENT_URL';

function openPoolTrackerLiveScoring() {
  if (!/^https:\/\/script\.google\.com\//.test(POOL_TRACKER_OPERATOR_DEPLOYMENT_URL)) {
    throw new Error('Configure POOL_TRACKER_OPERATOR_DEPLOYMENT_URL in the master Pool Tracker script.');
  }
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const url = POOL_TRACKER_OPERATOR_DEPLOYMENT_URL +
    (POOL_TRACKER_OPERATOR_DEPLOYMENT_URL.indexOf('?') >= 0 ? '&' : '?') +
    'spreadsheetId=' + encodeURIComponent(spreadsheet.getId());
  const escapedUrl = String(url)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
  const output = HtmlService.createHtmlOutput(
    '<!doctype html><html><head><base target="_blank"></head><body style="font:14px Arial;padding:16px">' +
    '<p>Open the central CHRVA connection manager to connect this tracker or view its status.</p>' +
    '<p><a href="' + escapedUrl + '" target="_blank" rel="noopener" ' +
    'style="display:inline-block;background:#174a7e;color:white;padding:9px 14px;text-decoration:none;border-radius:4px">' +
    'Open Live Scoring connection manager</a></p>' +
    '<p style="color:#596579">You may close this dialog after the new tab opens.</p></body></html>'
  ).setWidth(430).setHeight(210);
  SpreadsheetApp.getUi().showModalDialog(output, 'Pool Tracker Live Scoring');
}
