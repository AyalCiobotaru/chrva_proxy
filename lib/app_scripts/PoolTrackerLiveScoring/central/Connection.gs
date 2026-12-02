function previewPoolTrackerConnection(spreadsheetId, eventCode) {
  const email = ptsActiveUserEmail_();
  ptsValidateSharedDriveFile_(spreadsheetId);
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  ptsValidateFreshTracker_(spreadsheet);
  const event = ptsFetchEvent_(eventCode);
  const existing = ptsActiveRegistrationForEvent_(event.code);
  if (existing) throw new Error('This Live Scoring event already has a connected tracker. Terminate it before connecting another.');
  const plan = ptsBuildPlan_(spreadsheet, event);
  const token = ptsUuid_();
  CacheService.getScriptCache().put('preview:' + token, ptsJson_({
    email: email,
    spreadsheetId: spreadsheetId,
    eventCode: event.code,
    templateFingerprint: plan.templateFingerprint,
    topologyFingerprint: plan.topologyFingerprint,
    expiresAt: Date.now() + 30 * 60 * 1000
  }), 1800);
  return { token: token, plan: ptsPublicPlan_(plan) };
}

function ptsPublicPlan_(plan) {
  return {
    eventCode: plan.eventCode,
    eventName: plan.eventName,
    spreadsheetName: plan.spreadsheetName,
    discoveredPools: plan.discoveredPools,
    generatedTabs: plan.units.map(function(unit) {
      return {
        sheetName: unit.sheetName,
        templateName: unit.templateName,
        pools: unit.pools.map(function(item, index) {
          const pool = item.pool;
          const teamBySeed = {};
          pool.teams.forEach(function(team) { teamBySeed[team.seed] = team.name; });
          return {
            title: pool.title,
            internalPoolKey: unit.layout[index].internalPoolKey,
            matches: pool.matches.map(function(match, matchIndex) {
              return {
                order: matchIndex + 1,
                trackerRow: unit.layout[index].matchRows[matchIndex],
                teamA: teamBySeed[match.teamASeed] || '',
                teamB: teamBySeed[match.teamBSeed] || '',
                workTeam: match.refSeed == null ? '' : (teamBySeed[match.refSeed] || ''),
                courtNumber: match.courtNumber == null ? '' : match.courtNumber
              };
            })
          };
        })
      };
    }),
    deleteSheets: plan.deleteSheets,
    warnings: plan.warnings,
    totalMatches: plan.discoveredPools.reduce(function(sum, pool) { return sum + pool.matchCount; }, 0),
    finalizedMatches: plan.discoveredPools.reduce(function(sum, pool) { return sum + pool.finalizedCount; }, 0)
  };
}

function connectPoolTracker(previewToken) {
  const email = ptsActiveUserEmail_();
  const cached = ptsParseJson_(CacheService.getScriptCache().get('preview:' + previewToken), null);
  if (!cached || cached.expiresAt < Date.now() || cached.email !== email) {
    throw new Error('The Connect preview expired. Preview the connection again.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let registration = null;
  try {
    ptsValidateSharedDriveFile_(cached.spreadsheetId);
    const spreadsheet = SpreadsheetApp.openById(cached.spreadsheetId);
    ptsValidateFreshTracker_(spreadsheet);
    const event = ptsFetchEvent_(cached.eventCode);
    if (ptsActiveRegistrationForEvent_(event.code)) {
      throw new Error('This Live Scoring event already has a connected tracker.');
    }
    const plan = ptsBuildPlan_(spreadsheet, event);
    if (plan.templateFingerprint !== cached.templateFingerprint ||
        plan.topologyFingerprint !== cached.topologyFingerprint) {
      throw new Error('The event or tracker changed after Preview. Preview the connection again.');
    }

    registration = ptsCreateSetupRegistration_(spreadsheet, event, plan, email);
    const applied = ptsApplyPlan_(spreadsheet, event, plan, registration.connectionId);
    ptsWriteMappings_(registration.connectionId, event, applied);
    ptsBackfillFinalMatches_(registration.connectionId, event);
    ptsVerifyGeneratedTracker_(registration.connectionId);
    ptsUpdateRow_('Registrations', registration._row, {
      status: PTS_CONFIG.registrationStatuses.active,
      updatedAt: ptsNow_(),
      lastSyncAt: ptsNow_(),
      lastError: '',
      failureCount: 0
    });
    ptsSetMetadata_(spreadsheet, PTS_CONFIG.connectionMetadataKey, registration.connectionId);
    ptsUpdateTrackerStatus_(spreadsheet, registration.connectionId, event, 'ACTIVE', '');
    ptsAudit_(registration.connectionId, event.code, 'CONNECTED', email, {
      spreadsheetId: spreadsheet.getId(), pools: event.pools.length,
      matches: event.pools.reduce(function(sum, pool) { return sum + pool.matches.length; }, 0)
    });
    CacheService.getScriptCache().remove('preview:' + previewToken);
    return { connectionId: registration.connectionId, eventCode: event.code, status: 'ACTIVE' };
  } catch (error) {
    if (registration) {
      ptsUpdateRow_('Registrations', registration._row, {
        status: PTS_CONFIG.registrationStatuses.failed,
        updatedAt: ptsNow_(),
        lastError: String(error && error.message ? error.message : error)
      });
      ptsAudit_(registration.connectionId, registration.eventCode, 'CONNECT_FAILED', email, {
        spreadsheetId: registration.spreadsheetId,
        error: String(error && error.message ? error.message : error)
      });
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function ptsCreateSetupRegistration_(spreadsheet, event, plan, email) {
  const record = {
    connectionId: ptsUuid_(), eventCode: event.code, eventName: event.name,
    spreadsheetId: spreadsheet.getId(), spreadsheetName: spreadsheet.getName(),
    connectorEmail: email, status: PTS_CONFIG.registrationStatuses.setup,
    topologyFingerprint: plan.topologyFingerprint, templateVersion: PTS_CONFIG.templateVersion,
    createdAt: ptsNow_(), updatedAt: ptsNow_(), completedAt: '', archivedAt: '', terminatedAt: '',
    lastSyncAt: '', lastError: '', failureCount: 0, alertKey: '', alertedAt: '', recoveredAt: ''
  };
  ptsAppend_('Registrations', record);
  return ptsRegistrationByConnection_(record.connectionId);
}

function ptsApplyPlan_(spreadsheet, event, plan, connectionId) {
  const generated = [];
  plan.units.forEach(function(unit) {
    const source = spreadsheet.getSheetByName(unit.templateName);
    if (!source) throw new Error('Template disappeared during Connect: ' + unit.templateName);
    const target = source.copyTo(spreadsheet).setName('_PTS_TMP_' + ptsUuid_().slice(0, 8));
    const poolResults = [];
    unit.pools.forEach(function(item, sectionIndex) {
      const pool = item.pool;
      const layout = unit.layout[sectionIndex];
      const teams = pool.teams.slice().sort(function(a, b) { return a.seed - b.seed; });
      layout.teamRows.forEach(function(row, teamIndex) {
        target.getRange(row, 15).setValue(teams[teamIndex].name);
      });
      const matches = [];
      layout.matchRows.forEach(function(row, matchIndex) {
        const match = pool.matches[matchIndex];
        const teamBySeed = {};
        teams.forEach(function(team) { teamBySeed[team.seed] = team.name; });
        target.getRange(row, 2).setValue(matchIndex + 1);
        target.getRange(row, 3).setValue(match.refSeed == null ? '' : (teamBySeed[match.refSeed] || ''));
        target.getRange(row, 4).setValue(teamBySeed[match.teamASeed] || '');
        target.getRange(row, 5).setValue('vs');
        target.getRange(row, 6).setValue(teamBySeed[match.teamBSeed] || '');
        target.getRange(row, 7, 1, 6).clearContent();
        matches.push({
          match: match,
          matchOrder: matchIndex,
          row: row,
          scoreCells: [
            target.getRange(row, 7).getA1Notation(), target.getRange(row, 8).getA1Notation(),
            target.getRange(row, 9).getA1Notation(), target.getRange(row, 10).getA1Notation(),
            target.getRange(row, 11).getA1Notation(), target.getRange(row, 12).getA1Notation()
          ].slice(0, pool.gamesPerMatch * 2)
        });
      });
      poolResults.push({ item: item, layout: layout, teams: teams, matches: matches });
    });
    generated.push({ unit: unit, desiredSheetName: unit.sheetName, sheet: target, pools: poolResults });
  });

  PTS_CONFIG.templateSheets.forEach(function(name) {
    const sheet = spreadsheet.getSheetByName(name);
    if (sheet) spreadsheet.deleteSheet(sheet);
  });
  generated.forEach(function(result) { result.sheet.setName(result.desiredSheetName); });
  generated.forEach(function(result) {
    result.sheet.addDeveloperMetadata(
      'CHRVA_LIVE_SCORING_POOLS',
      ptsJson_(result.pools.map(function(poolResult) {
        return {
          poolId: poolResult.item.pool.id,
          category: poolResult.item.pool.category,
          division: poolResult.item.pool.division,
          internalPoolKey: poolResult.layout.internalPoolKey
        };
      })),
      SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT
    );
  });
  ptsPopulateTeamsSheet_(spreadsheet, generated);
  ptsCreateTrackerStatusSheet_(spreadsheet, connectionId, event);
  SpreadsheetApp.flush();
  return generated;
}

function ptsPopulateTeamsSheet_(spreadsheet, generated) {
  const teamsSheet = spreadsheet.getSheetByName('Teams');
  if (!teamsSheet) throw new Error('Missing Teams sheet during generation.');
  const columns = [];
  generated.forEach(function(result) {
    result.pools.forEach(function(poolResult) {
      poolResult.teams.forEach(function(team) {
        columns.push([team.name, result.sheet.getName()]);
      });
    });
  });
  if (teamsSheet.getMaxColumns() < columns.length) {
    teamsSheet.insertColumnsAfter(teamsSheet.getMaxColumns(), columns.length - teamsSheet.getMaxColumns());
  }
  teamsSheet.clearContents();
  if (!columns.length) return;
  teamsSheet.getRange(1, 1, 2, columns.length).setValues([
    columns.map(function(column) { return column[0]; }),
    columns.map(function(column) { return column[1]; })
  ]);
}

function ptsCreateTrackerStatusSheet_(spreadsheet, connectionId, event) {
  const sheet = spreadsheet.insertSheet(PTS_CONFIG.statusSheetName);
  sheet.getRange(1, 1, 8, 2).setValues([
    ['Connection ID', connectionId], ['Event Code', event.code], ['Event Name', event.name],
    ['Status', 'SETUP'], ['Last Successful Sync', ''], ['Last Error', ''],
    ['Connected At', ptsNow_()], ['Managed By', 'CHRVA Pool Tracker Live Scoring']
  ]);
  sheet.hideSheet();
}

function ptsUpdateTrackerStatus_(spreadsheet, connectionId, event, status, error) {
  const sheet = spreadsheet.getSheetByName(PTS_CONFIG.statusSheetName);
  if (!sheet) return;
  const values = sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 8), 2).getValues();
  const updates = { 'Connection ID': connectionId, 'Event Code': event.code, 'Event Name': event.name,
    'Status': status, 'Last Error': error || '' };
  if (['ACTIVE', 'COMPLETED', 'ARCHIVED'].indexOf(String(status)) >= 0 && !error) {
    updates['Last Successful Sync'] = ptsNow_();
  }
  values.forEach(function(row, index) {
    if (Object.prototype.hasOwnProperty.call(updates, row[0])) sheet.getRange(index + 1, 2).setValue(updates[row[0]]);
  });
}

function ptsWriteMappings_(connectionId, event, generated) {
  const poolRows = [];
  const matchRows = [];
  generated.forEach(function(result) {
    result.pools.forEach(function(poolResult) {
      const pool = poolResult.item.pool;
      poolRows.push({
        connectionId: connectionId, eventCode: event.code, poolId: pool.id,
        poolOrder: poolResult.item.poolOrder, category: pool.category, division: pool.division,
        poolTitle: pool.title, sheetId: result.sheet.getSheetId(), sheetName: result.sheet.getName(),
        internalPoolKey: poolResult.layout.internalPoolKey, teamCount: pool.teamCount,
        gamesPerMatch: pool.gamesPerMatch, poolUpdatedAt: pool.updatedAt || '',
        teamIdentityJson: ptsJson_(poolResult.teams.map(function(team) {
          return { id: team.id, seed: team.seed, name: team.name };
        }))
      });
      poolResult.matches.forEach(function(mapped) {
        matchRows.push({
          connectionId: connectionId, eventCode: event.code, poolId: pool.id,
          matchId: mapped.match.id, matchOrder: mapped.matchOrder,
          teamASeed: mapped.match.teamASeed, teamBSeed: mapped.match.teamBSeed,
          refSeed: mapped.match.refSeed == null ? '' : mapped.match.refSeed,
          sheetId: result.sheet.getSheetId(), sheetName: result.sheet.getName(),
          scoreCellsJson: ptsJson_(mapped.scoreCells), lastAppliedUpdatedAt: '',
          lastAppliedFinal: false, lastDeliveryMessageId: '', lastWriteAt: ''
        });
      });
    });
  });
  ptsAppendMany_('PoolMappings', poolRows);
  ptsAppendMany_('MatchMappings', matchRows);
}

function ptsBackfillFinalMatches_(connectionId, event) {
  event.pools.forEach(function(pool) {
    pool.matches.forEach(function(match) {
      if (match.final) ptsApplyMatchState_(connectionId, event.code, pool.id, match, 'initial-backfill', 'system');
    });
  });
}

function ptsVerifyGeneratedTracker_(connectionId) {
  const registration = ptsRegistrationByConnection_(connectionId);
  if (!registration) throw new Error('Registration disappeared during verification.');
  const spreadsheet = SpreadsheetApp.openById(registration.spreadsheetId);
  const mappings = ptsRows_('MatchMappings').filter(function(row) { return row.connectionId === connectionId; });
  if (!mappings.length) throw new Error('No match mappings were generated.');
  mappings.forEach(function(mapping) {
    const sheet = spreadsheet.getSheetByName(mapping.sheetName);
    if (!sheet || Number(sheet.getSheetId()) !== Number(mapping.sheetId)) {
      throw new Error('Generated mapping verification failed for ' + mapping.matchId + '.');
    }
    const cells = ptsParseJson_(mapping.scoreCellsJson, []);
    if (!cells.length) throw new Error('Generated score mapping is empty for ' + mapping.matchId + '.');
  });
}

function terminatePoolTrackerConnection(connectionId) {
  const email = ptsActiveUserEmail_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const registration = ptsRegistrationByConnection_(connectionId);
    if (!registration) throw new Error('Connection not found.');
    if (registration.connectorEmail !== email && !ptsIsIntegrationAdmin_(email)) {
      throw new Error('Only the original connector or a designated integration administrator may terminate this connection.');
    }
    if (registration.status === PTS_CONFIG.registrationStatuses.terminated) return { status: 'TERMINATED' };
    ptsUpdateRow_('Registrations', registration._row, {
      status: PTS_CONFIG.registrationStatuses.terminated,
      updatedAt: ptsNow_(), terminatedAt: ptsNow_()
    });
    const spreadsheet = SpreadsheetApp.openById(registration.spreadsheetId);
    ptsUpdateTrackerStatus_(spreadsheet, registration.connectionId,
      { code: registration.eventCode, name: registration.eventName }, 'TERMINATED', '');
    ptsAudit_(connectionId, registration.eventCode, 'TERMINATED', email, { spreadsheetId: registration.spreadsheetId });
    return { status: 'TERMINATED' };
  } finally {
    lock.releaseLock();
  }
}
