const PTS_REGISTRY_HEADERS = Object.freeze({
  Registrations: [
    'connectionId', 'eventCode', 'eventName', 'spreadsheetId', 'spreadsheetName',
    'connectorEmail', 'status', 'topologyFingerprint', 'templateVersion',
    'createdAt', 'updatedAt', 'completedAt', 'archivedAt', 'terminatedAt',
    'lastSyncAt', 'lastError', 'failureCount', 'alertKey', 'alertedAt', 'recoveredAt'
  ],
  PoolMappings: [
    'connectionId', 'eventCode', 'poolId', 'poolOrder', 'category', 'division',
    'poolTitle', 'sheetId', 'sheetName', 'internalPoolKey', 'teamCount',
    'gamesPerMatch', 'poolUpdatedAt', 'teamIdentityJson'
  ],
  MatchMappings: [
    'connectionId', 'eventCode', 'poolId', 'matchId', 'matchOrder',
    'teamASeed', 'teamBSeed', 'refSeed', 'sheetId', 'sheetName', 'scoreCellsJson',
    'lastAppliedUpdatedAt', 'lastAppliedFinal', 'lastDeliveryMessageId', 'lastWriteAt'
  ],
  Deliveries: [
    'deliveryId', 'connectionId', 'eventCode', 'poolId', 'matchId', 'matchUpdatedAt',
    'ablyMessageId', 'receivedAt', 'outcome', 'error', 'payloadJson'
  ],
  Audit: [
    'auditId', 'connectionId', 'eventCode', 'action', 'actor', 'createdAt',
    'spreadsheetId', 'poolId', 'matchId', 'detailsJson'
  ],
  Admins: ['email', 'active', 'addedAt', 'addedBy']
});

let PTS_REGISTRY_SPREADSHEET_CACHE = null;

function ptsRegistry_() {
  if (!PTS_REGISTRY_SPREADSHEET_CACHE) {
    PTS_REGISTRY_SPREADSHEET_CACHE = SpreadsheetApp.openById(ptsRegistryId_());
  }
  return PTS_REGISTRY_SPREADSHEET_CACHE;
}

function installPoolTrackerRegistry() {
  ptsActiveUserEmail_();
  const spreadsheet = ptsRegistry_();
  Object.keys(PTS_REGISTRY_HEADERS).forEach(function(name) {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) sheet = spreadsheet.insertSheet(name);
    const headers = PTS_REGISTRY_HEADERS[name];
    const current = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
    if (current.some(Boolean) && current.join('\u001f') !== headers.join('\u001f')) {
      throw new Error('Registry sheet ' + name + ' has an incompatible header row.');
    }
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  });
  ptsProperties_().setProperty('REGISTRY_SCHEMA_VERSION', String(PTS_CONFIG.schemaVersion));
}

function ptsRequireRegistrySchema_() {
  if (ptsSetting_('REGISTRY_SCHEMA_VERSION', '') !== String(PTS_CONFIG.schemaVersion)) {
    throw new Error('Central registry is not installed at schema version ' + PTS_CONFIG.schemaVersion + '.');
  }
}

function ptsRegistryTable_(name) {
  ptsRequireRegistrySchema_();
  const sheet = ptsRegistry_().getSheetByName(name);
  const headers = PTS_REGISTRY_HEADERS[name];
  if (!sheet || !headers) throw new Error('Missing registry sheet: ' + name);
  const actual = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  if (actual.join('\u001f') !== headers.join('\u001f')) throw new Error('Registry schema mismatch: ' + name);
  return { sheet: sheet, headers: headers };
}

function ptsRows_(name) {
  const table = ptsRegistryTable_(name);
  if (table.sheet.getLastRow() < 2) return [];
  const values = table.sheet.getRange(2, 1, table.sheet.getLastRow() - 1, table.headers.length).getValues();
  return values.map(function(row, index) {
    const record = { _row: index + 2 };
    table.headers.forEach(function(header, column) { record[header] = row[column]; });
    return record;
  });
}

function ptsAppend_(name, record) {
  const table = ptsRegistryTable_(name);
  const rowNumber = table.sheet.getLastRow() + 1;
  table.sheet.getRange(rowNumber, 1, 1, table.headers.length).setValues([table.headers.map(function(header) {
    const value = record[header];
    return value == null ? '' : value;
  })]);
  return rowNumber;
}

function ptsAppendMany_(name, records) {
  if (!records.length) return [];
  const table = ptsRegistryTable_(name);
  const firstRow = table.sheet.getLastRow() + 1;
  const values = records.map(function(record) {
    return table.headers.map(function(header) {
      const value = record[header];
      return value == null ? '' : value;
    });
  });
  table.sheet.getRange(firstRow, 1, values.length, table.headers.length).setValues(values);
  return records.map(function(_record, index) { return firstRow + index; });
}

function ptsUpdateRow_(name, rowNumber, updates) {
  const table = ptsRegistryTable_(name);
  const range = table.sheet.getRange(rowNumber, 1, 1, table.headers.length);
  const row = range.getValues()[0];
  table.headers.forEach(function(header, column) {
    if (Object.prototype.hasOwnProperty.call(updates, header)) row[column] = updates[header];
  });
  range.setValues([row]);
}

function ptsActiveRegistrationForEvent_(eventCode) {
  const owning = [PTS_CONFIG.registrationStatuses.setup, PTS_CONFIG.registrationStatuses.active,
    PTS_CONFIG.registrationStatuses.completed, PTS_CONFIG.registrationStatuses.archived,
    PTS_CONFIG.registrationStatuses.suspended];
  return ptsRows_('Registrations').find(function(row) {
    return row.eventCode === eventCode && owning.indexOf(String(row.status)) >= 0;
  }) || null;
}

function ptsRegistrationByConnection_(connectionId) {
  return ptsRows_('Registrations').find(function(row) { return row.connectionId === connectionId; }) || null;
}

function ptsIsIntegrationAdmin_(email) {
  return ptsRows_('Admins').some(function(row) {
    return ptsClean_(row.email).toLowerCase() === email && String(row.active).toLowerCase() !== 'false';
  });
}

function ptsAudit_(connectionId, eventCode, action, actor, details) {
  details = details || {};
  ptsAppend_('Audit', {
    auditId: ptsUuid_(), connectionId: connectionId || '', eventCode: eventCode || '',
    action: action, actor: actor || 'system', createdAt: ptsNow_(),
    spreadsheetId: details.spreadsheetId || '', poolId: details.poolId || '',
    matchId: details.matchId || '', detailsJson: ptsJson_(details)
  });
}
