function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Pool Tracker')
    .addItem('Populate Teams sheet', 'populateTeamsSheet')
    .addToUi();
}

function populateTeamsSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const teamsSheet = spreadsheet.getSheetByName('Teams');

  if (!teamsSheet) {
    throw new Error('Missing Teams sheet.');
  }

  const sourceSheets = spreadsheet.getSheets().filter(function(sheet) {
    return sheet.getName() !== 'Teams' && !sheet.isSheetHidden();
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
  const output = buildTeamsOutput_(collected, existing);
  const width = Math.max(output[0].length, existing.width);
  const height = Math.max(output.length, existing.height);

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
      ' division sheet(s). Existing IDs were preserved.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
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

function buildTeamsOutput_(collected, existing) {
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
    const old = existing.byName[normalizeTeamKey_(team.teamName)];
    return Math.max(maximum, old ? old.playerIds.length : 0);
  }, 0);

  const rows = Array.from(
    { length: Math.max(maxPlayers + 2, 2) },
    function() { return []; }
  );

  collected.forEach(function(team) {
    const key = normalizeTeamKey_(team.teamName);
    const old = existing.byName[key];

    rows[0].push(team.teamName);
    rows[1].push(team.sourceSheet);

    for (let player = 0; player < maxPlayers; player += 1) {
      rows[player + 2].push(
        old && old.playerIds[player]
          ? old.playerIds[player]
          : ''
      );
    }
  });

  return rows;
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
