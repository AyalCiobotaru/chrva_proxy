function doGet(e) {
  const email = ptsActiveUserEmail_();
  const spreadsheetId = ptsClean_(e && e.parameter && e.parameter.spreadsheetId);
  if (!spreadsheetId) throw new Error('Missing Pool Tracker spreadsheet ID.');
  const template = HtmlService.createTemplateFromFile('Operator');
  template.spreadsheetId = spreadsheetId;
  template.userEmail = email;
  return template.evaluate()
    .setTitle('Connect Pool Tracker')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function getPoolTrackerOperatorState(spreadsheetId) {
  const email = ptsActiveUserEmail_();
  ptsValidateSharedDriveFile_(spreadsheetId);
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  const registration = ptsRows_('Registrations').find(function(row) {
    return row.spreadsheetId === spreadsheetId && row.status !== PTS_CONFIG.registrationStatuses.failed;
  }) || null;
  if (!registration) {
    ptsValidateFreshTracker_(spreadsheet);
    return { mode: 'connect', spreadsheetName: spreadsheet.getName(), userEmail: email };
  }
  return {
    mode: 'status', spreadsheetName: spreadsheet.getName(), userEmail: email,
    connection: {
      connectionId: registration.connectionId, eventCode: registration.eventCode,
      eventName: registration.eventName, status: registration.status,
      connectorEmail: registration.connectorEmail, lastSyncAt: registration.lastSyncAt,
      lastError: registration.lastError,
      canTerminate: registration.connectorEmail === email || ptsIsIntegrationAdmin_(email)
    }
  };
}

function installPoolTrackerTriggers() {
  ptsActiveUserEmail_();
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (['reconcilePoolTrackerConnections', 'purgePoolTrackerRegistryHistory'].indexOf(trigger.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  ScriptApp.newTrigger('reconcilePoolTrackerConnections').timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger('purgePoolTrackerRegistryHistory').timeBased().everyDays(1).atHour(3).create();
}
