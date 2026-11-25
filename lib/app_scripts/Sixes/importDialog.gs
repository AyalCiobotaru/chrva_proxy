function showSixesImportDialog() {
  validateSixesDestination_(activeSixesStandings_());
  const template = HtmlService.createTemplateFromFile('import-dialog');
  template.defaults = {
    season: 2026,
    date: Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd'),
  };
  SpreadsheetApp.getUi().showModalDialog(
    template.evaluate().setWidth(540).setHeight(720),
    'Import 6s tournament'
  );
}

function previewSixesFromDialog(form) {
  try {
    return sixesDialogResult_(prepareSixesImport_(buildSixesConfig_(form)), true);
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    const marker = 'MISSING_SIXES_PLAYERS:';
    const index = message.indexOf(marker);
    if (index >= 0) return { needsPlayers: true, missingPlayers: JSON.parse(message.slice(index + marker.length)) };
    throw error;
  }
}

function importSixesFromDialog(form, replaceExisting) {
  const plan = prepareSixesImport_(buildSixesConfig_(form));
  applySixesImport_(plan, Boolean(replaceExisting));
  return sixesDialogResult_(plan, false);
}

function buildSixesConfig_(form) {
  form = form || {};
  const templateName = String(form.template || '').trim();
  const template = SIXES_TEMPLATES[templateName];
  if (!template) throw new Error('Select a supported tracker format.');
  const tournamentId = String(form.tournamentId || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(tournamentId)) throw new Error('Tournament ID may contain letters, numbers, hyphens, and underscores only.');
  const season = Number(form.season);
  if (!Number.isInteger(season) || season < 2000 || season > 2100) throw new Error('Enter the season start year.');
  const name = String(form.name || '').trim();
  const divisionSheet = String(form.divisionSheet || '').trim();
  const dateText = String(form.date || '').trim();
  if (!name || !divisionSheet || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) throw new Error('Tracker tab, tournament name, and date are required.');
  return {
    sourceFileId: parseSixesSpreadsheetId_(form.trackerUrl),
    template: templateName,
    divisionSheet,
    tournamentId,
    season,
    date: new Date(dateText + 'T12:00:00-04:00'),
    name,
    totalTeams: template.totalTeams,
  };
}

function parseSixesSpreadsheetId_(value) {
  const text = String(value || '').trim();
  const match = text.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  const id = match ? match[1] : text;
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) throw new Error('Paste a valid Google Sheets tracker URL or spreadsheet ID.');
  return id;
}

function sixesDialogResult_(plan, preview) {
  const resultLines = plan.results
    .slice()
    .sort(function(a, b) {
      const bracketOrder = { gold: 0, silver: 1, DNMP: 2 };
      return (
        (bracketOrder[a.bracket] || 0) - (bracketOrder[b.bracket] || 0) ||
        a.finish - b.finish ||
        a.teamName.localeCompare(b.teamName)
      );
    })
    .map(function(result) {
      return (
        '  ' + result.bracket.toUpperCase() +
        ' ' + result.finish + ': ' + result.teamName +
        ' [' + result.teamId + ']'
      );
    });

  return {
    summary: [
      preview ? 'Preview only — nothing was changed.' : 'Import completed.',
      'Division: ' + plan.division,
      'Teams/results: ' + plan.results.length,
      '',
      'Results:',
    ].concat(resultLines).concat([
      '',
      'New standings teams: ' + plan.standingsTeamsToAdd.length,
      'Standings IDs to fill: ' + plan.standingsIdUpdates.length,
      'New Roster DB teams: ' + plan.rosterTeamsToAdd.length,
      'Player team assignments: ' + plan.playerAssignments.length,
    ]).join('\n'),
  };
}

function addMissingSixesPlayers(players) {
  if (!Array.isArray(players) || !players.length) throw new Error('No missing players were submitted.');
  const cleaned = players.map(function(player) {
    const id = String(player.id || '').trim();
    const name = toRosterNameSixes_(player.name);
    const gender = String(player.gender || '').trim().toUpperCase();
    if (!/^\d+$/.test(id)) throw new Error('Enter a numeric CHRVA ID for ' + (name || 'each player') + '.');
    if (!name) throw new Error('Enter a full name for ID ' + id + '.');
    if (!['M','F'].includes(gender)) throw new Error('Select a gender for ' + name + '.');
    return {
      id,
      name,
      gender,
      sourceSpreadsheetId: String(player.sourceSpreadsheetId || '').trim(),
      sourceSheetName: String(player.sourceSheetName || '').trim(),
      sourceCell: String(player.sourceCell || '').trim(),
    };
  });
  const ids = new Set();
  cleaned.forEach(function(player) { if (ids.has(player.id)) throw new Error('Duplicate submitted ID: ' + player.id); ids.add(player.id); });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const db = SpreadsheetApp.openById(SIXES_CONFIG.rosterDbId);
    const sheet = requireSixesSheet_(db, 'Players');
    const values = sheet.getDataRange().getDisplayValues();
    const headers = values[0] || [];
    const nameColumn = requireSixesHeader_(headers, 'Full Name');
    const genderColumn = requireSixesHeader_(headers, 'Gender');
    const idColumn = requireSixesHeader_(headers, 'Id');
    const existingIds = new Set(values.slice(1).map(function(row) { return String(row[idColumn] || '').trim(); }).filter(Boolean));
    const existingByName = new Map();
    values.slice(1).forEach(function(row) {
      const key = normalizePersonSixes_(row[nameColumn]);
      const id = String(row[idColumn] || '').trim();
      if (!key || !id) return;
      if (!existingByName.has(key)) existingByName.set(key, new Set());
      existingByName.get(key).add(id);
    });
    cleaned.forEach(function(player) { if (existingIds.has(player.id)) throw new Error('ID already exists in Roster DB: ' + player.id + '. Preview again.'); });
    cleaned.forEach(function(player) {
      const matches = existingByName.get(normalizePersonSixes_(player.name));
      if (!matches || !matches.size) return;
      throw new Error(
        'Player identity conflict: ' + player.name + ' already has ID ' +
          Array.from(matches).join(', ') + ', not ' + player.id + '. Preview again.'
      );
    });

    const width = headers.length;
    const rows = cleaned.map(function(player) {
      const row = new Array(width).fill('');
      row[nameColumn] = player.name;
      row[genderColumn] = player.gender;
      row[idColumn] = player.id;
      return row;
    });
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, width).setValues(rows);

    cleaned.forEach(function(player) {
      if (!player.sourceSpreadsheetId || player.sourceSheetName !== SIXES_CONFIG.rosterSheetName || !/^[A-Z]+(?:[3-9]|[1-9][0-9]+)$/.test(player.sourceCell)) return;
      requireSixesSheet_(SpreadsheetApp.openById(player.sourceSpreadsheetId), player.sourceSheetName).getRange(player.sourceCell).setValue(player.id);
    });
    return { added: rows.length };
  } finally {
    lock.releaseLock();
  }
}

function toRosterNameSixes_(value) {
  const name = String(value || '').trim().replace(/\s+/g, ' ');
  if (!name || name.includes(',')) return name;
  const parts = name.split(' ');
  if (parts.length < 2) return name;
  const last = parts.pop();
  return last + ', ' + parts.join(' ');
}
