const PTS_CONFIG = Object.freeze({
  schemaVersion: 1,
  templateVersion: '1',
  sharedDriveId: '0AHWrAO_N7aMQUk9PVA',
  allowedDomain: 'chrvavb.org',
  statusSheetName: '_Live Scoring',
  templateMetadataKey: 'CHRVA_POOL_TRACKER_TEMPLATE_VERSION',
  fingerprintMetadataKey: 'CHRVA_POOL_TRACKER_TEMPLATE_FINGERPRINT',
  connectionMetadataKey: 'CHRVA_LIVE_SCORING_CONNECTION_ID',
  templateSheets: [
    '3 Teams', '4 Teams', '5 Teams', '6 Teams', '7 Teams',
    '8 Teams', '9 Teams (Beta)', '10 Teams', '12 Teams'
  ],
  supportedSinglePoolSizes: [3, 4, 5, 6, 7],
  registrySheets: {
    registrations: 'Registrations',
    pools: 'PoolMappings',
    matches: 'MatchMappings',
    deliveries: 'Deliveries',
    audit: 'Audit',
    admins: 'Admins'
  },
  registrationStatuses: {
    setup: 'SETUP', active: 'ACTIVE', suspended: 'SUSPENDED',
    completed: 'COMPLETED', archived: 'ARCHIVED', terminated: 'TERMINATED', failed: 'FAILED'
  }
});

function ptsProperties_() {
  return PropertiesService.getScriptProperties();
}

function ptsRequiredProperty_(name) {
  const value = String(ptsProperties_().getProperty(name) || '').trim();
  if (!value) throw new Error('Missing required Script Property: ' + name);
  return value;
}

function ptsSetting_(name, fallback) {
  return String(ptsProperties_().getProperty(name) || fallback || '').trim();
}

function ptsRegistryId_() {
  return ptsRequiredProperty_('REGISTRY_SPREADSHEET_ID');
}

function ptsLiveScoringBaseUrl_() {
  return ptsRequiredProperty_('LIVE_SCORING_BASE_URL').replace(/\/+$/, '');
}

function ptsWebhookSecret_() {
  return ptsRequiredProperty_('WEBHOOK_SECRET');
}

function ptsAllowedDomain_() {
  return ptsSetting_('ALLOWED_WORKSPACE_DOMAIN', PTS_CONFIG.allowedDomain).toLowerCase();
}

function ptsSharedDriveId_() {
  return ptsSetting_('TRACKER_SHARED_DRIVE_ID', PTS_CONFIG.sharedDriveId);
}

function ptsNow_() {
  return new Date().toISOString();
}

function ptsUuid_() {
  return Utilities.getUuid();
}

function ptsClean_(value) {
  return String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
}

function ptsNormalizeEventCode_(value) {
  return ptsClean_(value).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}

function ptsJson_(value) {
  return JSON.stringify(value == null ? null : value);
}

function ptsParseJson_(value, fallback) {
  if (value == null || value === '') return fallback;
  try { return JSON.parse(String(value)); } catch (error) { return fallback; }
}

function ptsConstantTimeEquals_(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  let mismatch = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    mismatch |= (a.charCodeAt(index % Math.max(a.length, 1)) || 0) ^
      (b.charCodeAt(index % Math.max(b.length, 1)) || 0);
  }
  return mismatch === 0;
}

function ptsActiveUserEmail_() {
  const email = ptsClean_(Session.getActiveUser().getEmail()).toLowerCase();
  const suffix = '@' + ptsAllowedDomain_();
  if (!email || !email.endsWith(suffix)) {
    throw new Error('A signed-in ' + ptsAllowedDomain_() + ' account is required.');
  }
  return email;
}

function ptsTextResponse_(status, body) {
  return ContentService.createTextOutput(ptsJson_({ status: status, ...body }))
    .setMimeType(ContentService.MimeType.JSON);
}
