function ptsMetadataValue_(spreadsheet, key) {
  const matches = spreadsheet.createDeveloperMetadataFinder().withKey(key).find();
  return matches.length ? String(matches[0].getValue() || '') : '';
}

function ptsSetMetadata_(spreadsheet, key, value) {
  spreadsheet.createDeveloperMetadataFinder().withKey(key).find().forEach(function(item) { item.remove(); });
  spreadsheet.addDeveloperMetadata(
    key,
    String(value),
    SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT
  );
}

function installPoolTrackerTemplateMarker(spreadsheetId) {
  ptsActiveUserEmail_();
  spreadsheetId = ptsClean_(spreadsheetId) || ptsRequiredProperty_('MASTER_TEMPLATE_SPREADSHEET_ID');
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  ptsValidateSharedDriveFile_(spreadsheetId);
  const fingerprint = ptsTemplateFingerprint_(spreadsheet);
  ptsSetMetadata_(spreadsheet, PTS_CONFIG.templateMetadataKey, PTS_CONFIG.templateVersion);
  ptsSetMetadata_(spreadsheet, PTS_CONFIG.fingerprintMetadataKey, fingerprint);
  return { templateVersion: PTS_CONFIG.templateVersion, fingerprint: fingerprint };
}

function ptsTemplateFingerprint_(spreadsheet) {
  const pieces = [];
  ['Teams'].concat(PTS_CONFIG.templateSheets).forEach(function(name) {
    const sheet = spreadsheet.getSheetByName(name);
    if (!sheet) { pieces.push(name + ':MISSING'); return; }
    const rows = Math.min(Math.max(sheet.getLastRow(), 1), 120);
    const columns = Math.min(Math.max(sheet.getLastColumn(), 1), 32);
    const formulas = sheet.getRange(1, 1, rows, columns).getFormulas();
    const display = sheet.getRange(1, 1, rows, columns).getDisplayValues();
    // Sheet IDs can change when Google copies a workbook; they are not structural.
    pieces.push(name + ':' + rows + ':' + columns);
    for (let row = 0; row < rows; row += 1) {
      const cells = [];
      for (let column = 0; column < columns; column += 1) {
        cells.push(formulas[row][column] || display[row][column] || '');
      }
      pieces.push(cells.join('\u001f'));
    }
  });
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, pieces.join('\u001e'));
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

function ptsValidateFreshTracker_(spreadsheet) {
  const version = ptsMetadataValue_(spreadsheet, PTS_CONFIG.templateMetadataKey);
  if (version !== PTS_CONFIG.templateVersion) {
    throw new Error('This is not an approved Pool Tracker template version ' + PTS_CONFIG.templateVersion + '.');
  }
  if (ptsMetadataValue_(spreadsheet, PTS_CONFIG.connectionMetadataKey)) {
    throw new Error('This Pool Tracker has already been connected. Use a structurally fresh copy.');
  }
  if (spreadsheet.getSheetByName(PTS_CONFIG.statusSheetName)) {
    throw new Error('This Pool Tracker contains integration state. Use a structurally fresh copy.');
  }
  const expected = ptsMetadataValue_(spreadsheet, PTS_CONFIG.fingerprintMetadataKey);
  const actual = ptsTemplateFingerprint_(spreadsheet);
  if (!expected || expected !== actual) {
    throw new Error('The Pool Tracker template structure does not match its approved fingerprint.');
  }
  const missing = ['Teams'].concat(PTS_CONFIG.templateSheets).filter(function(name) {
    return !spreadsheet.getSheetByName(name);
  });
  if (missing.length) throw new Error('Fresh tracker is missing template tabs: ' + missing.join(', '));
  return actual;
}

function ptsValidateSharedDriveFile_(spreadsheetId) {
  const file = Drive.Files.get(spreadsheetId, {
    supportsAllDrives: true,
    fields: 'id,name,driveId,capabilities/canEdit,trashed'
  });
  if (file.trashed) throw new Error('The Pool Tracker is in Trash.');
  if (String(file.driveId || '') !== ptsSharedDriveId_()) {
    throw new Error('The Pool Tracker must be stored in the required CHRVA Shared Drive.');
  }
  if (!file.capabilities || file.capabilities.canEdit !== true) {
    throw new Error('The central deployment account cannot edit this Pool Tracker.');
  }
  return file;
}

function ptsFetchEvent_(eventCode) {
  const code = ptsNormalizeEventCode_(eventCode);
  if (!code) throw new Error('Enter a Live Scoring event code.');
  const response = UrlFetchApp.fetch(
    ptsLiveScoringBaseUrl_() + '/api/scoring/events/' + encodeURIComponent(code),
    { method: 'get', muteHttpExceptions: true, headers: { Accept: 'application/json' } }
  );
  if (response.getResponseCode() !== 200) {
    throw new Error('Live Scoring event could not be loaded (HTTP ' + response.getResponseCode() + ').');
  }
  const body = ptsParseJson_(response.getContentText(), null);
  const event = body && body.event;
  if (!event || ptsNormalizeEventCode_(event.code) !== code || !Array.isArray(event.pools)) {
    throw new Error('Live Scoring returned an invalid event payload.');
  }
  return ptsValidateEventForTracker_(event);
}

function ptsValidateEventForTracker_(event) {
  if (!event.pools.length) throw new Error('The event has no published pool-play pools.');
  const poolIds = {};
  const matchIds = {};
  const teamNames = {};
  event.pools.forEach(function(pool) {
    if (!pool || !ptsClean_(pool.id)) throw new Error('A pool is missing its stable ID.');
    if (poolIds[pool.id]) throw new Error('Duplicate pool ID: ' + pool.id);
    poolIds[pool.id] = true;
    const teamCount = Number(pool.teamCount);
    const gamesPerMatch = Number(pool.gamesPerMatch);
    if (PTS_CONFIG.supportedSinglePoolSizes.indexOf(teamCount) < 0) {
      throw new Error(pool.title + ' has unsupported team count ' + teamCount + '.');
    }
    if (!Number.isInteger(gamesPerMatch) || gamesPerMatch < 1 || gamesPerMatch > 3) {
      throw new Error(pool.title + ' must use one through three sets per match.');
    }
    if (!Array.isArray(pool.teams) || pool.teams.length !== teamCount) {
      throw new Error(pool.title + ' has an invalid team list.');
    }
    pool.teams.forEach(function(team) {
      const key = ptsClean_(team.name).toLowerCase();
      if (!key) throw new Error(pool.title + ' has a blank team name.');
      if (teamNames[key]) throw new Error('Duplicate team name across published pools: ' + team.name + '.');
      teamNames[key] = true;
    });
    const seeds = pool.teams.map(function(team) { return Number(team.seed); }).sort(function(a, b) { return a - b; });
    if (seeds.some(function(seed, index) { return seed !== index + 1; })) {
      throw new Error(pool.title + ' must have unique consecutive seeds starting at 1.');
    }
    if (!Array.isArray(pool.matches) || !pool.matches.length) {
      throw new Error(pool.title + ' has no published match schedule.');
    }
    pool.matches.forEach(function(match) {
      if (!match || !ptsClean_(match.id)) throw new Error(pool.title + ' has a match without an ID.');
      if (matchIds[match.id]) throw new Error('Duplicate match ID: ' + match.id);
      matchIds[match.id] = true;
      ['teamASeed', 'teamBSeed'].forEach(function(field) {
        const seed = Number(match[field]);
        if (!Number.isInteger(seed) || seed < 1 || seed > teamCount) {
          throw new Error(pool.title + ' has a match with an invalid ' + field + '.');
        }
      });
      if (!Array.isArray(match.games) || match.games.length !== gamesPerMatch) {
        throw new Error(pool.title + ' has a match with the wrong set count.');
      }
    });
  });
  return event;
}

function ptsCategoryLabel_(category) {
  const value = ptsClean_(category);
  if (value === 'Men') return 'Mens';
  if (value === 'Women') return 'Womens';
  return value || 'Open';
}

function ptsDivisionLabel_(pool) {
  return (ptsCategoryLabel_(pool.category) + ' ' + ptsClean_(pool.division)).trim();
}

function ptsCombinedTemplate_(sizes) {
  const key = sizes.join(',');
  return { '4,4': '8 Teams', '5,5': '10 Teams', '4,4,4': '12 Teams' }[key] || '';
}

function ptsBuildPlan_(spreadsheet, event) {
  const groups = [];
  const byKey = {};
  event.pools.forEach(function(pool, poolOrder) {
    const key = ptsClean_(pool.category) + '\u001f' + ptsClean_(pool.division);
    if (!byKey[key]) {
      byKey[key] = { key: key, label: ptsDivisionLabel_(pool), pools: [] };
      groups.push(byKey[key]);
    }
    byKey[key].pools.push({ pool: pool, poolOrder: poolOrder });
  });

  const units = [];
  groups.forEach(function(group) {
    const sizes = group.pools.map(function(item) { return Number(item.pool.teamCount); });
    const combined = ptsCombinedTemplate_(sizes);
    if (group.pools.length === 1 || combined) {
      units.push({
        templateName: combined || sizes[0] + ' Teams',
        sheetName: group.label,
        pools: group.pools,
        combined: Boolean(combined)
      });
      return;
    }
    group.pools.forEach(function(item, index) {
      units.push({
        templateName: item.pool.teamCount + ' Teams',
        sheetName: group.label + ' - Pool ' + String.fromCharCode(65 + index),
        pools: [item],
        combined: false
      });
    });
  });

  const names = {};
  units.forEach(function(unit) {
    if (names[unit.sheetName]) throw new Error('Generated duplicate tab name: ' + unit.sheetName);
    names[unit.sheetName] = true;
    const template = spreadsheet.getSheetByName(unit.templateName);
    if (!template) throw new Error('Missing required template tab: ' + unit.templateName);
    unit.layout = ptsInspectTemplate_(template, unit.pools);
  });

  const templateFingerprint = ptsTemplateFingerprint_(spreadsheet);
  const topologyFingerprint = ptsTopologyFingerprint_(event);
  return {
    eventCode: event.code,
    eventName: event.name,
    spreadsheetId: spreadsheet.getId(),
    spreadsheetName: spreadsheet.getName(),
    templateVersion: PTS_CONFIG.templateVersion,
    templateFingerprint: templateFingerprint,
    topologyFingerprint: topologyFingerprint,
    units: units,
    discoveredPools: event.pools.map(function(pool) {
      return {
        id: pool.id, title: pool.title, category: pool.category, division: pool.division,
        teamCount: pool.teamCount, gamesPerMatch: pool.gamesPerMatch,
        teams: pool.teams.slice().sort(function(a, b) { return a.seed - b.seed; }),
        matchCount: pool.matches.length,
        finalizedCount: pool.matches.filter(function(match) { return match.final; }).length
      };
    }),
    deleteSheets: PTS_CONFIG.templateSheets.slice(),
    warnings: [
      'Only published pools are visible. If a pool is missing, publish it and connect a fresh tracker copy.',
      'Regional standings import does not yet support multiple tabs for the same division.'
    ]
  };
}

function ptsInspectTemplate_(sheet, poolItems) {
  const rows = Math.min(Math.max(sheet.getLastRow(), 1), 120);
  const values = sheet.getRange(1, 1, rows, 15).getDisplayValues();
  const headerRows = [];
  values.forEach(function(row, index) {
    if (ptsClean_(row[1]).toLowerCase() === 'match no.' && ptsClean_(row[6]).toLowerCase() === 'set 1') {
      headerRows.push(index + 1);
    }
  });
  if (headerRows.length !== poolItems.length) {
    throw new Error(sheet.getName() + ' contains ' + headerRows.length + ' pool sections; expected ' + poolItems.length + '.');
  }
  return poolItems.map(function(item, sectionIndex) {
    const headerRow = headerRows[sectionIndex];
    const pool = item.pool;
    const matchRows = [];
    for (let row = headerRow + 1; row <= values.length; row += 1) {
      const matchNumberText = ptsClean_(values[row - 1][1]);
      if (!/^\d+$/.test(matchNumberText)) break;
      const matchNumber = Number(matchNumberText);
      if (!Number.isInteger(matchNumber) || matchNumber < 1) break;
      matchRows.push(row);
    }
    if (matchRows.length !== pool.matches.length) {
      throw new Error(sheet.getName() + ' section ' + (sectionIndex + 1) + ' has ' + matchRows.length +
        ' match rows but ' + pool.title + ' has ' + pool.matches.length + ' matches.');
    }
    const teamRows = ptsFindTemplateTeamRows_(values, Number(pool.teamCount), sectionIndex, poolItems.length);
    return {
      internalPoolKey: poolItems.length === 1 ? 'Pool A' : 'Pool ' + String.fromCharCode(65 + sectionIndex),
      headerRow: headerRow,
      teamRows: teamRows,
      matchRows: matchRows
    };
  });
}

function ptsFindTemplateTeamRows_(values, teamCount, sectionIndex, sectionCount) {
  const rows = [];
  for (let seed = 1; seed <= teamCount; seed += 1) {
    const expected = sectionCount === 1
      ? String(seed)
      : String.fromCharCode(65 + sectionIndex) + '-' + seed;
    let found = -1;
    for (let row = 0; row < values.length; row += 1) {
      if (ptsClean_(values[row][13]).toUpperCase() === expected.toUpperCase()) {
        found = row + 1;
        break;
      }
    }
    if (found < 0) {
      throw new Error('Template is missing team slot ' + expected + '.');
    }
    rows.push(found);
  }
  return rows;
}

function ptsTopologyFingerprint_(event) {
  const topology = event.pools.map(function(pool, poolOrder) {
    return {
      poolOrder: poolOrder, id: pool.id, category: pool.category, division: pool.division,
      teamCount: pool.teamCount, gamesPerMatch: pool.gamesPerMatch,
      teams: pool.teams.map(function(team) { return { id: team.id, seed: team.seed, name: team.name }; }),
      matches: pool.matches.map(function(match, matchOrder) {
        return { order: matchOrder, id: match.id, teamASeed: match.teamASeed,
          teamBSeed: match.teamBSeed, refSeed: match.refSeed, courtNumber: match.courtNumber };
      })
    };
  });
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, ptsJson_(topology));
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}
