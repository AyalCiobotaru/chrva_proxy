function doPost(e) {
  if (!e || !ptsConstantTimeEquals_(e.parameter && e.parameter.secret, ptsWebhookSecret_())) {
    throw new Error('Unauthorized webhook request.');
  }
  const body = ptsParseJson_(e.postData && e.postData.contents, null);
  if (!body) throw new Error('Webhook body must be JSON.');
  const messages = ptsExtractAblyMessages_(body);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    messages.forEach(function(message) { ptsHandleAblyMessage_(message); });
    // ContentService always redirects to a one-time googleusercontent.com URL.
    // Ably treats that 302 as a failed webhook delivery, so acknowledge with
    // HtmlService instead. The response body is intentionally non-sensitive.
    return HtmlService.createHtmlOutput('ok');
  } finally {
    lock.releaseLock();
  }
}

function ptsExtractAblyMessages_(body) {
  const messages = [];
  if (Array.isArray(body.items)) {
    body.items.forEach(function(item) {
      if (item && item.source === 'channel.message' && item.data && Array.isArray(item.data.messages)) {
        item.data.messages.forEach(function(message) {
          messages.push({ channel: item.data.channelId, message: message });
        });
      }
    });
    return messages;
  }
  if (body.source === 'channel.message' && Array.isArray(body.messages)) {
    body.messages.forEach(function(message) { messages.push({ channel: body.channel, message: message }); });
    return messages;
  }
  if (body.kind || body.eventCode) {
    messages.push({ channel: '', message: { id: '', name: 'event-update', data: body } });
    return messages;
  }
  throw new Error('Unsupported Ably webhook envelope.');
}

function ptsDecodeAblyData_(message) {
  let data = message && message.data;
  const encoding = ptsClean_(message && message.encoding);
  if (encoding) {
    const steps = encoding.split('/');
    steps.forEach(function(step) {
      if (step === 'base64') data = Utilities.newBlob(Utilities.base64Decode(String(data))).getDataAsString();
      else if (step === 'json') data = typeof data === 'string' ? ptsParseJson_(data, null) : data;
      else if (step) throw new Error('Unsupported Ably message encoding: ' + step);
    });
  } else if (typeof data === 'string') {
    data = ptsParseJson_(data, null);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Ably message data must decode to an object.');
  }
  return data;
}

function ptsHandleAblyMessage_(wrapped) {
  const raw = wrapped.message || {};
  if (raw.name && raw.name !== 'event-update') return;
  const data = ptsDecodeAblyData_(raw);
  if (data.kind !== 'match-updated') return;
  const normalized = ptsValidateMatchMessage_(data, raw.id || '');
  const registration = ptsActiveRegistrationForEvent_(normalized.eventCode);
  if (!registration || registration.status === PTS_CONFIG.registrationStatuses.suspended) return;
  const mapping = ptsMatchMapping_(registration.connectionId, normalized.poolId, normalized.match.id);
  if (!mapping) {
    ptsSuspendRegistration_(registration, 'Unknown pool or match identity in webhook.', {
      poolId: normalized.poolId, matchId: normalized.match.id
    });
    return;
  }
  const poolMapping = ptsPoolMapping_(registration.connectionId, normalized.poolId);
  ptsValidateMappedIdentity_(registration, mapping, normalized.match, poolMapping);
  let archivedEvent = null;
  if (registration.status === PTS_CONFIG.registrationStatuses.archived) {
    archivedEvent = ptsFetchEvent_(registration.eventCode);
    if (ptsTopologyFingerprint_(archivedEvent) !== registration.topologyFingerprint) {
      ptsSuspendRegistration_(registration, 'Live Scoring topology changed after archival.', {});
      return;
    }
  }

  const lastFinal = String(mapping.lastAppliedFinal).toLowerCase() === 'true';
  if (!normalized.match.final && !lastFinal) return;
  const ordering = ptsCompareUpdatedAt_(normalized.match.updatedAt, mapping.lastAppliedUpdatedAt);
  if (ordering <= 0) return;

  const deliveryRow = ptsAppend_('Deliveries', {
    deliveryId: ptsUuid_(), connectionId: registration.connectionId,
    eventCode: normalized.eventCode, poolId: normalized.poolId, matchId: normalized.match.id,
    matchUpdatedAt: normalized.match.updatedAt, ablyMessageId: normalized.ablyMessageId,
    receivedAt: ptsNow_(), outcome: 'RECEIVED', error: '', payloadJson: ptsJson_(normalized.match)
  });

  try {
    ptsApplyMatchState_(registration.connectionId, normalized.eventCode, normalized.poolId,
      normalized.match, normalized.ablyMessageId, 'webhook', {
        registration: registration,
        mapping: mapping,
        poolMapping: poolMapping
      });
    ptsMarkDeliveryOutcome_(deliveryRow, 'APPLIED', '');
    if (registration.status === PTS_CONFIG.registrationStatuses.archived) {
      const allFinal = archivedEvent.pools.every(function(pool) {
        return pool.matches.length && pool.matches.every(function(match) { return match.final; });
      });
      const reactivatedStatus = allFinal
        ? PTS_CONFIG.registrationStatuses.completed
        : PTS_CONFIG.registrationStatuses.active;
      ptsUpdateRow_('Registrations', registration._row, {
        status: reactivatedStatus,
        completedAt: allFinal ? (registration.completedAt || ptsNow_()) : '',
        archivedAt: '', updatedAt: ptsNow_(), lastError: ''
      });
      ptsUpdateTrackerStatus_(SpreadsheetApp.openById(registration.spreadsheetId), registration.connectionId,
        { code: registration.eventCode, name: registration.eventName }, reactivatedStatus, '');
    }
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    ptsMarkDeliveryOutcome_(deliveryRow, 'WRITE_FAILED', message);
    ptsRecordTransientFailure_(registration, message);
  }
}

function ptsValidateMatchMessage_(data, ablyMessageId) {
  if (Number(data.schemaVersion) !== PTS_CONFIG.schemaVersion) throw new Error('Unsupported match schema version.');
  if (data.clientId !== 'server') throw new Error('Match message is not server-authored.');
  const eventCode = ptsNormalizeEventCode_(data.eventCode);
  const poolId = ptsClean_(data.poolId);
  const match = data.match;
  if (!eventCode || !poolId || !match || !ptsClean_(match.id)) throw new Error('Match message is missing identity fields.');
  if (typeof match.final !== 'boolean') throw new Error('Match final state must be boolean.');
  if (!ptsValidTimestamp_(match.updatedAt)) throw new Error('Match updatedAt is invalid.');
  ['teamASeed', 'teamBSeed'].forEach(function(field) {
    if (!Number.isInteger(Number(match[field]))) throw new Error('Match ' + field + ' is invalid.');
  });
  if (!Array.isArray(match.games) || !match.games.length || match.games.length > 3) {
    throw new Error('Match games must contain one through three sets.');
  }
  match.games.forEach(function(game) {
    if (!game || typeof game.final !== 'boolean' ||
        !Number.isInteger(Number(game.scoreA)) || Number(game.scoreA) < 0 ||
        !Number.isInteger(Number(game.scoreB)) || Number(game.scoreB) < 0) {
      throw new Error('Match contains an invalid set score.');
    }
  });
  return { eventCode: eventCode, poolId: poolId, match: match, ablyMessageId: ptsClean_(ablyMessageId) };
}

function ptsValidTimestamp_(value) {
  return typeof value === 'string' && value && !isNaN(Date.parse(value));
}

function ptsCompareUpdatedAt_(incoming, existing) {
  const left = Date.parse(incoming || '');
  const right = existing ? Date.parse(existing) : -Infinity;
  if (left === right) return 0;
  return left > right ? 1 : -1;
}

function ptsMatchMapping_(connectionId, poolId, matchId) {
  return ptsRows_('MatchMappings').find(function(row) {
    return row.connectionId === connectionId && row.poolId === poolId && row.matchId === matchId;
  }) || null;
}

function ptsPoolMapping_(connectionId, poolId) {
  return ptsRows_('PoolMappings').find(function(row) {
    return row.connectionId === connectionId && row.poolId === poolId;
  }) || null;
}

function ptsValidateMappedIdentity_(registration, mapping, match, poolMapping) {
  poolMapping = poolMapping || ptsPoolMapping_(registration.connectionId, mapping.poolId);
  if (!poolMapping) throw new Error('Pool mapping is missing.');
  if (Number(mapping.teamASeed) !== Number(match.teamASeed) ||
      Number(mapping.teamBSeed) !== Number(match.teamBSeed) ||
      Number(poolMapping.gamesPerMatch) !== match.games.length) {
    ptsSuspendRegistration_(registration, 'Mapped match identity changed.', {
      poolId: mapping.poolId, matchId: mapping.matchId
    });
    throw new Error('Mapped match identity changed; synchronization suspended.');
  }
}

function ptsApplyMatchState_(connectionId, eventCode, poolId, match, deliveryId, actor, loaded) {
  loaded = loaded || {};
  const registration = loaded.registration || ptsRegistrationByConnection_(connectionId);
  const mapping = loaded.mapping || ptsMatchMapping_(connectionId, poolId, match.id);
  if (!registration || !mapping) throw new Error('Active match mapping was not found.');
  ptsValidateMappedIdentity_(registration, mapping, match, loaded.poolMapping);
  if (ptsCompareUpdatedAt_(match.updatedAt, mapping.lastAppliedUpdatedAt) <= 0) return false;
  if (!match.final && String(mapping.lastAppliedFinal).toLowerCase() !== 'true') return false;

  const spreadsheet = SpreadsheetApp.openById(registration.spreadsheetId);
  const sheet = spreadsheet.getSheetByName(mapping.sheetName);
  if (!sheet || Number(sheet.getSheetId()) !== Number(mapping.sheetId)) {
    ptsSuspendRegistration_(registration, 'Mapped tracker tab is missing or was replaced.', {
      poolId: poolId, matchId: match.id
    });
    throw new Error('Mapped tracker tab is missing or was replaced.');
  }
  const cells = ptsParseJson_(mapping.scoreCellsJson, []);
  if (cells.length !== match.games.length * 2) throw new Error('Score-cell mapping does not match the configured set count.');
  const firstCell = sheet.getRange(cells[0]);
  const scoreRange = sheet.getRange(firstCell.getRow(), firstCell.getColumn(), 1, cells.length);
  const expectedCells = [];
  for (let offset = 0; offset < cells.length; offset += 1) {
    expectedCells.push(ptsA1Cell_(firstCell.getRow(), firstCell.getColumn() + offset));
  }
  if (expectedCells.join('|') !== cells.join('|')) {
    throw new Error('Score-cell mapping is not a contiguous row range.');
  }
  const before = scoreRange.getValues()[0];
  const after = [];
  if (match.final) {
    match.games.forEach(function(game) { after.push(Number(game.scoreA), Number(game.scoreB)); });
  } else {
    cells.forEach(function() { after.push(''); });
  }
  scoreRange.setValues([after]);
  SpreadsheetApp.flush();
  const verified = scoreRange.getValues()[0];
  const correct = verified.every(function(value, index) {
    return after[index] === '' ? value === '' : Number(value) === Number(after[index]);
  });
  if (!correct) throw new Error('Tracker score write could not be verified.');

  ptsUpdateRow_('MatchMappings', mapping._row, {
    lastAppliedUpdatedAt: match.updatedAt,
    lastAppliedFinal: Boolean(match.final),
    lastDeliveryMessageId: deliveryId || '',
    lastWriteAt: ptsNow_()
  });
  ptsUpdateRow_('Registrations', registration._row, {
    updatedAt: ptsNow_(), lastSyncAt: ptsNow_(), lastError: '', failureCount: 0
  });
  const changedManualValues = before.some(function(value, index) {
    return value !== '' && String(value) !== String(after[index]);
  });
  ptsAudit_(connectionId, eventCode, match.final ? 'MATCH_FINAL_APPLIED' : 'MATCH_REOPENED', actor, {
    spreadsheetId: registration.spreadsheetId, poolId: poolId, matchId: match.id,
    matchUpdatedAt: match.updatedAt, cells: cells, before: before, after: after,
    manualConflictOverwritten: changedManualValues
  });
  ptsUpdateTrackerStatus_(spreadsheet, connectionId,
    { code: registration.eventCode, name: registration.eventName }, registration.status, '');
  return true;
}

function ptsA1Cell_(row, column) {
  let letters = '';
  let value = column;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters + row;
}

function ptsMarkDeliveryOutcome_(rowNumber, outcome, error) {
  ptsUpdateRow_('Deliveries', rowNumber, { outcome: outcome, error: error || '' });
}

function reconcilePoolTrackerConnections() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const statuses = [PTS_CONFIG.registrationStatuses.active, PTS_CONFIG.registrationStatuses.completed,
      PTS_CONFIG.registrationStatuses.archived];
    const registrations = ptsRows_('Registrations').filter(function(row) {
      return statuses.indexOf(String(row.status)) >= 0 && ptsReconciliationDue_(row);
    }).slice(0, 10);
    registrations.forEach(function(registration) {
      try { ptsReconcileRegistration_(registration); }
      catch (error) { ptsRecordTransientFailure_(registration, String(error && error.message ? error.message : error)); }
    });
  } finally {
    lock.releaseLock();
  }
}

function ptsReconciliationDue_(registration) {
  if (registration.status === PTS_CONFIG.registrationStatuses.active) return true;
  if (registration.status === PTS_CONFIG.registrationStatuses.archived) return false;
  if (!registration.lastSyncAt) return true;
  if (registration.status === PTS_CONFIG.registrationStatuses.completed && registration.completedAt) {
    const completedAge = Date.now() - Date.parse(registration.completedAt);
    if (completedAge <= 24 * 60 * 60 * 1000) return true;
  }
  return Date.now() - Date.parse(registration.lastSyncAt) >= 24 * 60 * 60 * 1000;
}

function ptsReconcileRegistration_(registration) {
  const event = ptsFetchEvent_(registration.eventCode);
  const topology = ptsTopologyFingerprint_(event);
  if (topology !== registration.topologyFingerprint) {
    ptsSuspendRegistration_(registration, 'Live Scoring topology changed after Connect.', {});
    return;
  }
  event.pools.forEach(function(pool) {
    pool.matches.forEach(function(match) {
      ptsApplyMatchState_(registration.connectionId, event.code, pool.id, match, 'reconciliation', 'system');
    });
  });
  const allFinal = event.pools.every(function(pool) {
    return pool.matches.length && pool.matches.every(function(match) { return match.final; });
  });
  const now = Date.now();
  let status = PTS_CONFIG.registrationStatuses.active;
  const updates = { updatedAt: ptsNow_(), lastSyncAt: ptsNow_(), lastError: '', failureCount: 0 };
  if (allFinal) {
    const completedAt = registration.completedAt || ptsNow_();
    updates.completedAt = completedAt;
    const age = now - Date.parse(completedAt);
    status = age > 4 * 24 * 60 * 60 * 1000
      ? PTS_CONFIG.registrationStatuses.archived
      : PTS_CONFIG.registrationStatuses.completed;
    if (status === PTS_CONFIG.registrationStatuses.archived && !registration.archivedAt) updates.archivedAt = ptsNow_();
  } else {
    updates.completedAt = '';
    updates.archivedAt = '';
  }
  updates.status = status;
  ptsUpdateRow_('Registrations', registration._row, updates);
  ptsUpdateTrackerStatus_(SpreadsheetApp.openById(registration.spreadsheetId), registration.connectionId,
    { code: registration.eventCode, name: registration.eventName }, status, '');
  ptsSendRecoveryIfNeeded_(registration);
}

function ptsSuspendRegistration_(registration, reason, details) {
  ptsUpdateRow_('Registrations', registration._row, {
    status: PTS_CONFIG.registrationStatuses.suspended,
    updatedAt: ptsNow_(), lastError: reason
  });
  ptsAudit_(registration.connectionId, registration.eventCode, 'SUSPENDED', 'system', {
    spreadsheetId: registration.spreadsheetId, reason: reason, ...(details || {})
  });
  try {
    ptsUpdateTrackerStatus_(SpreadsheetApp.openById(registration.spreadsheetId), registration.connectionId,
      { code: registration.eventCode, name: registration.eventName }, 'SUSPENDED', reason);
  } catch (statusError) {
    console.error('Unable to update tracker suspension status', statusError);
  }
  ptsSendFailureAlert_(registration, 'suspended:' + reason, reason, true);
}

function ptsRecordTransientFailure_(registration, message) {
  const current = ptsRegistrationByConnection_(registration.connectionId) || registration;
  const count = Number(current.failureCount || 0) + 1;
  ptsUpdateRow_('Registrations', current._row, {
    updatedAt: ptsNow_(), lastError: message, failureCount: count
  });
  ptsAudit_(current.connectionId, current.eventCode, 'SYNC_FAILED', 'system', {
    spreadsheetId: current.spreadsheetId, failureCount: count, error: message
  });
  try {
    ptsUpdateTrackerStatus_(SpreadsheetApp.openById(current.spreadsheetId), current.connectionId,
      { code: current.eventCode, name: current.eventName }, current.status, message);
  } catch (statusError) {
    console.error('Unable to update tracker failure status', statusError);
  }
  if (count >= 3) ptsSendFailureAlert_(current, 'transient:' + message, message, false);
}

function ptsAlertRecipients_(registration) {
  const recipients = [String(registration.connectorEmail || '').toLowerCase()];
  ptsRows_('Admins').forEach(function(row) {
    const email = ptsClean_(row.email).toLowerCase();
    if (email && String(row.active).toLowerCase() !== 'false') recipients.push(email);
  });
  return Array.from(new Set(recipients.filter(Boolean)));
}

function ptsSendFailureAlert_(registration, key, message, immediate) {
  const current = ptsRegistrationByConnection_(registration.connectionId) || registration;
  if (current.alertKey === key && current.alertedAt) return;
  const recipients = ptsAlertRecipients_(current);
  if (!recipients.length) return;
  MailApp.sendEmail({
    to: recipients.join(','),
    subject: 'Pool Tracker synchronization ' + (immediate ? 'suspended' : 'failing') + ': ' + current.eventCode,
    body: ['Event: ' + current.eventName + ' (' + current.eventCode + ')',
      'Tracker: ' + current.spreadsheetName, 'Connection: ' + current.connectionId, '', message].join('\n')
  });
  ptsUpdateRow_('Registrations', current._row, { alertKey: key, alertedAt: ptsNow_(), recoveredAt: '' });
}

function ptsSendRecoveryIfNeeded_(registration) {
  const current = ptsRegistrationByConnection_(registration.connectionId) || registration;
  if (!current.alertedAt || current.recoveredAt) return;
  const recipients = ptsAlertRecipients_(current);
  if (recipients.length) MailApp.sendEmail({
    to: recipients.join(','),
    subject: 'Pool Tracker synchronization recovered: ' + current.eventCode,
    body: 'Synchronization recovered for ' + current.eventName + ' (' + current.eventCode + ').'
  });
  ptsUpdateRow_('Registrations', current._row, { recoveredAt: ptsNow_(), alertKey: '', alertedAt: '' });
}

function purgePoolTrackerRegistryHistory() {
  const now = Date.now();
  const ended = {};
  ptsRows_('Registrations').forEach(function(row) {
    const endAt = row.terminatedAt || row.archivedAt;
    if (endAt && [PTS_CONFIG.registrationStatuses.terminated, PTS_CONFIG.registrationStatuses.archived]
      .indexOf(String(row.status)) >= 0) ended[row.connectionId] = { row: row, endAt: Date.parse(endAt) };
  });
  ptsDeleteExpiredRows_('Deliveries', function(row) {
    return ended[row.connectionId] && now - ended[row.connectionId].endAt > 90 * 24 * 60 * 60 * 1000;
  }, 500);

  const expiredConnections = Object.keys(ended).filter(function(connectionId) {
    return now - ended[connectionId].endAt > 365 * 24 * 60 * 60 * 1000;
  }).slice(0, 25);
  if (!expiredConnections.length) return;
  const expired = {};
  expiredConnections.forEach(function(connectionId) { expired[connectionId] = true; });
  ['Audit', 'Deliveries', 'MatchMappings', 'PoolMappings'].forEach(function(name) {
    ptsDeleteExpiredRows_(name, function(row) { return Boolean(expired[row.connectionId]); }, 1000);
  });
  ptsDeleteExpiredRows_('Registrations', function(row) { return Boolean(expired[row.connectionId]); }, 25);
}

function ptsDeleteExpiredRows_(name, predicate, limit) {
  const table = ptsRegistryTable_(name);
  ptsRows_(name).filter(predicate).slice(0, limit).map(function(row) { return row._row; })
    .sort(function(a, b) { return b - a; })
    .forEach(function(row) { table.sheet.deleteRow(row); });
}
