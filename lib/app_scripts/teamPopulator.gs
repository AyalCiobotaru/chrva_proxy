const TEAM_POPULATOR_ROSTER_DB_ID =
  '163KRvuAwLEnsrAMUmMGL0uBrfiDXzBNBwvv7MgWLbTs';

function onOpen() {
  const menu = SpreadsheetApp.getUi()
    .createMenu('Pool Tracker')
    .addItem('Populate Teams sheet', 'populateTeamsSheet');

  if (typeof openPoolTrackerLiveScoring === 'function') {
    menu
      .addSeparator()
      .addItem('Connect / Live Scoring status', 'openPoolTrackerLiveScoring');
  }

  menu.addToUi();
}

function populateTeamsSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const teamsSheet = spreadsheet.getSheetByName('Teams');

  if (!teamsSheet) {
    throw new Error('Missing Teams sheet.');
  }

  const candidateSheets = spreadsheet.getSheets().filter(function(sheet) {
    return sheet.getName() !== 'Teams' && !sheet.isSheetHidden();
  });
  const deletedSheets = candidateSheets.filter(
    isEmptyDivisionSheet_
  );

  const sourceSheets = candidateSheets.filter(function(sheet) {
    return deletedSheets.indexOf(sheet) < 0;
  });

  const collected = [];

  sourceSheets.forEach(function(sheet) {
    const teams = readDivisionTeams_(sheet);

    teams.forEach(function(teamName) {
      collected.push({
        teamName: teamName,
        sourceSheet: sheet.getName(),
      });
    });
  });

  if (!collected.length) {
    throw new Error(
      'No team names were found on the remaining division sheets.'
    );
  }

  const duplicates = findDuplicateTeamNames_(collected);

  if (duplicates.length) {
    throw new Error(
      'Duplicate team names found: ' + duplicates.join(', ')
    );
  }

  const existing = readExistingTeams_(teamsSheet, collected);
  const seasonStart = currentSeasonStartYear_();
  const rosterMatches = findRosterDbMatches_(collected, seasonStart);
  const rosterOverrides = confirmRosterDbMatches_(
    rosterMatches,
    existing,
    seasonStart
  );
  const output = buildTeamsOutput_(
    collected,
    existing,
    rosterOverrides
  );
  const width = Math.max(output[0].length, existing.width);
  const height = Math.max(output.length, existing.height);

  deletedSheets.forEach(function(sheet) {
    spreadsheet.deleteSheet(sheet);
  });

  if (width && height) {
    teamsSheet.getRange(1, 1, height, width).clearContent();
  }

  teamsSheet
    .getRange(1, 1, output.length, output[0].length)
    .setValues(output);

  teamsSheet.autoResizeColumns(1, output[0].length);
  teamsSheet.activate();

  SpreadsheetApp.getUi().alert(
    'Teams sheet updated',
    collected.length +
      ' teams were collected from ' +
      countUsedSheets_(collected) +
      ' division sheet(s). ' +
      Object.keys(rosterOverrides).length +
      ' confirmed Roster DB roster(s) were populated; other existing entries were preserved. ' +
      deletedSheets.length +
      ' empty division tab(s) were deleted.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function isEmptyDivisionSheet_(sheet) {
  const rowCount = Math.min(
    Math.max(sheet.getLastRow(), 1),
    60
  );
  const values = sheet
    .getRange(1, 14, rowCount, 2)
    .getDisplayValues();
  let headerRow = -1;

  for (let row = 0; row < values.length; row += 1) {
    if (
      normalizeCell_(values[row][0]) === 'team' &&
      normalizeCell_(values[row][1]) === 'name'
    ) {
      headerRow = row;
      break;
    }
  }

  if (headerRow < 0) return false;

  for (
    let row = headerRow + 1;
    row < values.length;
    row += 1
  ) {
    const slot = cleanCell_(values[row][0]);
    if (!slot) break;
    if (cleanCell_(values[row][1])) return false;
  }

  return true;
}

function readDivisionTeams_(sheet) {
  const rowCount = Math.min(
    Math.max(sheet.getLastRow(), 1),
    60
  );

  const columnCount = Math.min(
    Math.max(sheet.getLastColumn(), 1),
    32
  );

  const values = sheet
    .getRange(1, 1, rowCount, columnCount)
    .getDisplayValues();

  let header = null;

  for (let row = 0; row < values.length && !header; row += 1) {
    for (
      let column = 0;
      column < values[row].length - 1;
      column += 1
    ) {
      const first = normalizeCell_(values[row][column]);
      const second = normalizeCell_(values[row][column + 1]);

      if (first === 'team' && second === 'name') {
        header = {
          row: row,
          slotColumn: column,
          nameColumn: column + 1,
        };

        break;
      }
    }
  }

  // This lets unrelated tabs remain in the workbook.
  if (!header) {
    return [];
  }

  const teams = [];
  const missing = [];

  for (
    let row = header.row + 1;
    row < values.length;
    row += 1
  ) {
    const slot = cleanCell_(
      values[row][header.slotColumn]
    );

    if (!slot) {
      break;
    }

    const teamName = cleanCell_(
      values[row][header.nameColumn]
    );

    if (teamName) {
      teams.push(teamName);
    } else {
      missing.push(slot);
    }
  }

  if (missing.length) {
    throw new Error(
      sheet.getName() +
        ' is missing team names for: ' +
        missing.join(', ')
    );
  }

  return teams;
}

function readExistingTeams_(sheet, collected) {
  const width = sheet.getLastColumn();
  const height = sheet.getLastRow();

  if (!width) {
    return {
      width: 0,
      height: 0,
      byName: {},
    };
  }

  const values = sheet
    .getRange(1, 1, Math.max(height, 1), width)
    .getDisplayValues();

  const byName = {};
  const knownDivisions = {};
  collected.forEach(function(team) {
    knownDivisions[normalizeCell_(team.sourceSheet)] = true;
  });

  values[0].forEach(function(name, column) {
    const teamName = cleanCell_(name);

    if (!teamName) {
      return;
    }

    const key = normalizeTeamKey_(teamName);

    if (byName[key]) {
      throw new Error(
        'Duplicate team on Teams sheet: ' + teamName
      );
    }

    const rowTwo = cleanCell_(values[1] && values[1][column]);
    const hasDivisionRow = Boolean(
      rowTwo && knownDivisions[normalizeCell_(rowTwo)]
    );

    byName[key] = {
      teamName: teamName,
      division: hasDivisionRow ? rowTwo : '',
      playerIds: values
        .slice(hasDivisionRow ? 2 : 1)
        .map(function(row) {
          return cleanCell_(row[column]);
        })
        .filter(Boolean),
    };
  });

  return {
    width: width,
    height: height,
    byName: byName,
  };
}

function buildTeamsOutput_(collected, existing, rosterOverrides) {
  rosterOverrides = rosterOverrides || {};
  const incomingKeys = {};

  collected.forEach(function(team) {
    incomingKeys[normalizeTeamKey_(team.teamName)] = true;
  });

  const removedWithIds = Object.keys(existing.byName)
    .filter(function(key) {
      return (
        !incomingKeys[key] &&
        existing.byName[key].playerIds.some(Boolean)
      );
    });

  if (removedWithIds.length) {
    const teamNames = removedWithIds.map(function(key) {
      return existing.byName[key].teamName;
    });

    throw new Error(
      'These existing teams have IDs but were not found ' +
        'on a division sheet: ' +
        teamNames.join(', ') +
        '. Fix the division sheets before running the update.'
    );
  }

  const maxPlayers = collected.reduce(function(maximum, team) {
    const key = normalizeTeamKey_(team.teamName);
    const old = existing.byName[key];
    const override = rosterOverrides[key];
    const playerCount = override
      ? override.playerReferences.length
      : old
        ? old.playerIds.length
        : 0;
    return Math.max(maximum, playerCount);
  }, 0);

  const rows = Array.from(
    { length: Math.max(maxPlayers + 2, 2) },
    function() { return []; }
  );

  collected.forEach(function(team) {
    const key = normalizeTeamKey_(team.teamName);
    const old = existing.byName[key];
    const override = rosterOverrides[key];
    const playerIds = override
      ? override.playerReferences
      : old
        ? old.playerIds
        : [];

    rows[0].push(team.teamName);
    rows[1].push(team.sourceSheet);

    for (let player = 0; player < maxPlayers; player += 1) {
      rows[player + 2].push(
        playerIds[player]
          ? playerIds[player]
          : ''
      );
    }
  });

  return rows;
}

function currentSeasonStartYear_() {
  const now = new Date();
  const month = Number(
    Utilities.formatDate(
      now,
      SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
      'M'
    )
  );
  const year = Number(
    Utilities.formatDate(
      now,
      SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
      'yyyy'
    )
  );
  return month >= 7 ? year : year - 1;
}

function findRosterDbMatches_(collected, seasonStart) {
  const db = SpreadsheetApp.openById(
    TEAM_POPULATOR_ROSTER_DB_ID
  );
  const teamsSheet = db.getSheetByName('Teams');
  const playersSheet = db.getSheetByName('Players');
  if (!teamsSheet || !playersSheet) {
    throw new Error(
      'Roster DB must contain Teams and Players sheets.'
    );
  }
  return buildRosterDbMatchPlan_(
    collected,
    teamsSheet.getDataRange().getDisplayValues(),
    playersSheet.getDataRange().getDisplayValues(),
    seasonStart
  );
}

function buildRosterDbMatchPlan_(
  collected,
  teamValues,
  playerValues,
  seasonStart
) {
  const teamHeaders = teamValues[0] || [];
  const playerHeaders = playerValues[0] || [];
  const teamNameColumn = requirePopulatorHeader_(
    teamHeaders,
    'Team Name'
  );
  const seasonColumn = requirePopulatorHeader_(
    teamHeaders,
    'Season'
  );
  const playerNameColumn = requirePopulatorHeader_(
    playerHeaders,
    'Full Name'
  );
  const playerIdColumn = requirePopulatorHeader_(
    playerHeaders,
    'Id'
  );
  const playerTeamColumn = requirePopulatorHeader_(
    playerHeaders,
    seasonStart + '-Team'
  );
  const seasonPattern = new RegExp(
    '^' + seasonStart + '(?:\\s*-|$)'
  );
  const teamsByName = {};

  teamValues.slice(1).forEach(function(row) {
    const teamName = cleanCell_(row[teamNameColumn]);
    const season = cleanCell_(row[seasonColumn]);
    if (!teamName || !seasonPattern.test(season)) return;
    const key = normalizeTeamKey_(teamName);
    if (teamsByName[key]) {
      throw new Error(
        'Roster DB has duplicate normalized team names for ' +
          seasonStart + ': ' + teamName
      );
    }
    teamsByName[key] = {
      rosterTeamName: teamName,
      playerReferences: [],
    };
  });

  playerValues.slice(1).forEach(function(row) {
    const rosterTeamName = cleanCell_(
      row[playerTeamColumn]
    );
    if (!rosterTeamName) return;
    const match = teamsByName[
      normalizeTeamKey_(rosterTeamName)
    ];
    if (!match) return;
    const id = cleanCell_(row[playerIdColumn]);
    const name = cleanCell_(row[playerNameColumn]);
    if (!/^\d+$/.test(id) || !name) {
      throw new Error(
        'Roster DB player on ' + rosterTeamName +
          ' is missing a numeric ID or full name.'
      );
    }
    match.playerReferences.push(id + '--' + name);
  });

  return collected.map(function(team) {
    const match = teamsByName[
      normalizeTeamKey_(team.teamName)
    ];
    if (!match || !match.playerReferences.length) {
      return null;
    }
    return {
      key: normalizeTeamKey_(team.teamName),
      trackerTeamName: team.teamName,
      division: team.sourceSheet,
      rosterTeamName: match.rosterTeamName,
      playerReferences: match.playerReferences.slice(),
    };
  }).filter(Boolean);
}

function confirmRosterDbMatches_(matches, existing, seasonStart) {
  const ui = SpreadsheetApp.getUi();
  const confirmed = {};

  matches.forEach(function(match) {
    const old = existing.byName[match.key];
    const existingCount = old ? old.playerIds.length : 0;
    const message = [
      'Pool Tracker: ' + match.trackerTeamName,
      'Division: ' + match.division,
      'Roster DB: ' + match.rosterTeamName,
      'Season: ' + seasonStart + '-' + (seasonStart + 1),
      'Roster DB players: ' + match.playerReferences.length,
      'Current tracker entries: ' + existingCount,
      '',
      existingCount
        ? 'Yes will replace the current tracker entries with this Roster DB roster.'
        : 'Yes will populate this Roster DB roster.',
      'No will preserve the current tracker entries.',
      'Cancel will abort the entire update.',
    ].join('\n');
    const response = ui.alert(
      'Confirm matching team',
      message,
      ui.ButtonSet.YES_NO_CANCEL
    );
    if (response === ui.Button.CANCEL) {
      throw new Error(
        'Teams sheet update cancelled before any changes were made.'
      );
    }
    if (response === ui.Button.YES) {
      confirmed[match.key] = match;
    }
  });

  return confirmed;
}

function requirePopulatorHeader_(headers, name) {
  const index = headers.indexOf(name);
  if (index < 0) {
    throw new Error(
      'Roster DB is missing required column: ' + name
    );
  }
  return index;
}

function findDuplicateTeamNames_(collected) {
  const seen = {};
  const duplicates = {};

  collected.forEach(function(team) {
    const key = normalizeTeamKey_(team.teamName);

    if (seen[key]) {
      duplicates[cleanCell_(team.teamName)] = true;
    } else {
      seen[key] = team.sourceSheet;
    }
  });

  return Object.keys(duplicates);
}

function countUsedSheets_(collected) {
  const sheets = {};

  collected.forEach(function(team) {
    sheets[team.sourceSheet] = true;
  });

  return Object.keys(sheets).length;
}

function cleanCell_(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeCell_(value) {
  return cleanCell_(value).toLowerCase();
}

function normalizeTeamKey_(value) {
  return normalizeCell_(value)
    .replace(/[\u2018\u2019]/g, "'");
}
