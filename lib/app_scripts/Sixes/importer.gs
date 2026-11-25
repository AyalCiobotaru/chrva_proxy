const SIXES_CONFIG = Object.freeze({
  standingsIds: Object.freeze([
    '1CgQzQBIjicZdVdjrltIDzPcyOcgeBrykIN2NsTD5yd0',
    '1iIKGG1KeDrxTtVJyGanslJN8dKlQVaZf_75jxQjL6FI',
  ]),
  rosterDbId: '163KRvuAwLEnsrAMUmMGL0uBrfiDXzBNBwvv7MgWLbTs',
  rosterSheetName: 'Teams',
});

const SIXES_HEADERS = Object.freeze({
  Teams: ['team_id', 'name', 'club', 'division'],
  Tournaments: ['tournament_id', 'season', 'date', 'name', 'total_teams'],
  Results: ['tournament_id', 'season', 'team_id', 'bracket', 'finish', 'Notes'],
});

const SIXES_TEMPLATES = Object.freeze({
  '3 Teams': { totalTeams: 3, brackets: [threeSixes_('gold', 'C17','E17','C22','E22','G15','K15','G20','K20')] },
  '4 Teams': { totalTeams: 4, brackets: [threeSixes_('gold', 'C18','E18','C23','E23','G16','K16','G21','K21')] },
  '5 Teams': { totalTeams: 5, brackets: [threeSixes_('gold', 'C21','E21','C26','E26','G19','K19','G24','K24')] },
  '6 Teams': { totalTeams: 6, brackets: [
    threeSixes_('gold', 'C26','E26','C31','E31','G24','K24','G29','K29'),
    threeSixes_('silver', 'C39','E39','C44','E44','G37','K37','G42','K42'),
  ]},
  '7 Teams': { totalTeams: 7, brackets: [
    threeSixes_('gold', 'C32','E32','C37','E37','G30','K30','G35','K35'),
    threeSixes_('silver', 'C45','E45','C50','E50','G43','K43','G48','K48'),
  ]},
  '8 Teams': { totalTeams: 8, brackets: [
    fourSixes_('gold', matchSixes_('C23','E23','C28','E28'), matchSixes_('C31','E31','C36','E36'), matchSixes_('G26','K26','G34','K34')),
    twoSixes_('silver', 'C42','E42','C47','E47'),
  ]},
  '10 Teams': { totalTeams: 10, brackets: [
    fourSixes_('gold', matchSixes_('C31','E31','C36','E36'), matchSixes_('C39','E39','C44','E44'), matchSixes_('G34','K34','G42','K42')),
    twoSixes_('silver', 'C50','E50','C55','E55'),
  ]},
  '12 Teams': { totalTeams: 12, brackets: [
    sixSixes_('gold', matchSixes_('C36','E36','C41','E41'), matchSixes_('G33','L33','G39','L39'), matchSixes_('C44','E44','C49','E49'), matchSixes_('G47','L47','G53','L53'), matchSixes_('M36','O36','M50','O50')),
    threeSixes_('silver', 'C62','E62','C67','E67','G60','K60','G65','K65'),
  ]},
});

function onOpen() {
  SpreadsheetApp.getUi().createMenu('CHRVA')
    .addItem('Import 6s tournament...', 'showSixesImportDialog')
    .addToUi();
}

function matchSixes_(team1, score1, team2, score2) { return { team1, score1, team2, score2 }; }
function twoSixes_(bracket, t1, s1, t2, s2) { return { bracket, format: 'two', final: matchSixes_(t1,s1,t2,s2) }; }
function threeSixes_(bracket, t1,s1,t2,s2, f1,fs1,f2,fs2) { return { bracket, format: 'three', opening: matchSixes_(t1,s1,t2,s2), final: matchSixes_(f1,fs1,f2,fs2) }; }
function fourSixes_(bracket, semifinal1, semifinal2, final) { return { bracket, format: 'four', semifinal1, semifinal2, final }; }
function sixSixes_(bracket, quarterfinal1, semifinal1, quarterfinal2, semifinal2, final) { return { bracket, format: 'six', quarterfinal1, semifinal1, quarterfinal2, semifinal2, final }; }

function prepareSixesImport_(config) {
  const destination = activeSixesStandings_();
  validateSixesDestination_(destination);
  const source = SpreadsheetApp.openById(config.sourceFileId);
  const template = SIXES_TEMPLATES[config.template];
  if (!template) throw new Error('Unsupported tracker format: ' + config.template);

  const divisionSheet = requireSixesSheet_(source, config.divisionSheet);
  const roster = readSixesRoster_(source, config.divisionSheet);
  if (roster.length !== template.totalTeams) {
    throw new Error(config.template + ' requires ' + template.totalTeams + ' teams; the Teams tab has ' + roster.length + '.');
  }

  const division = divisionFromSheetName_(divisionSheet.getName());
  const defaultGender = genderForSixesStandings_(destination);
  const resolved = resolveSixesRoster_(source, roster, config.season, division, defaultGender);
  const placements = readSixesPlacements_(divisionSheet, template, resolved.teams);
  const standings = resolveStandingsTeams_(destination, resolved.teams, config.season, division);
  const standingsByName = new Map(standings.teams.map(function(team) { return [normalizeSixes_(team.name), team]; }));
  const playoffNames = new Set(placements.map(function(item) { return item.team.normalizedName; }));
  const dnmpFinish = playoffNames.size + 1;

  resolved.teams.forEach(function(team) {
    if (!playoffNames.has(team.normalizedName)) placements.push({ team, bracket: 'DNMP', finish: dnmpFinish });
  });

  const results = placements.map(function(item) {
    return {
      tournamentId: config.tournamentId,
      season: config.season,
      teamId: standingsByName.get(item.team.normalizedName).teamId,
      teamName: item.team.name,
      bracket: item.bracket,
      finish: item.finish,
      notes: '',
    };
  });

  if (results.length !== resolved.teams.length) throw new Error('Every roster team must have exactly one result.');
  return {
    config,
    destinationId: destination.getId(),
    division,
    rosterTeamsToAdd: resolved.teamsToAdd,
    playerAssignments: resolved.playerAssignments,
    standingsTeamsToAdd: standings.teamsToAdd,
    standingsIdUpdates: standings.idUpdates,
    results,
  };
}

function readSixesRoster_(source, divisionSheetName) {
  const sheet = requireSixesSheet_(source, SIXES_CONFIG.rosterSheetName);
  const lastColumn = sheet.getLastColumn();
  if (!lastColumn) throw new Error('No teams found on Teams.');
  const lastRow = sheet.getLastRow();
  if (lastRow < 3) throw new Error('Teams must contain team names in row 1, divisions in row 2, and player references below row 2.');
  const values = sheet.getRange(1, 1, lastRow, lastColumn).getDisplayValues();
  const teams = [];
  for (let column = 0; column < lastColumn; column += 1) {
    const name = cleanSixesTeamName_(values[0][column]);
    const teamDivision = String(values[1][column] || '').trim();
    const memberEntries = values.slice(2).map(function(row, index) {
      return {
        value: String(row[column] || '').trim(),
        row: index + 3,
      };
    }).filter(function(entry) { return entry.value; });
    if (!name) {
      if (memberEntries.length) throw new Error('Player references found below an empty team name.');
      continue;
    }
    if (!teamDivision) throw new Error(name + ' is missing its division in Teams row 2.');
    if (normalizeSixes_(teamDivision) !== normalizeSixes_(divisionSheetName)) continue;
    if (!memberEntries.length) throw new Error(name + ' has no player IDs.');
    teams.push({
      name,
      normalizedName: normalizeSixes_(name),
      divisionSheet: teamDivision,
      members: memberEntries.map(function(entry) { return entry.value; }),
      memberCells: memberEntries.map(function(entry) { return sheet.getRange(entry.row, column + 1).getA1Notation(); }),
    });
  }
  indexSixesTeams_(teams);
  return teams;
}

function resolveSixesRoster_(sourceSpreadsheet, teams, season, division, defaultGender) {
  const db = SpreadsheetApp.openById(SIXES_CONFIG.rosterDbId);
  const playersSheet = requireSixesSheet_(db, 'Players');
  const playerValues = playersSheet.getDataRange().getDisplayValues();
  const headers = playerValues[0] || [];
  const nameColumn = requireSixesHeader_(headers, 'Full Name');
  const genderColumn = requireSixesHeader_(headers, 'Gender');
  const idColumn = requireSixesHeader_(headers, 'Id');
  const teamHeader = seasonStartSixes_(season) + '-Team';
  const teamColumn = requireSixesHeader_(headers, teamHeader);
  const byId = new Map();
  const byName = new Map();

  playerValues.slice(1).forEach(function(row, index) {
    const id = String(row[idColumn] || '').trim();
    const key = normalizePersonSixes_(row[nameColumn]);
    if (id) {
      if (byId.has(id)) throw new Error('Duplicate ID in Roster DB Players: ' + id);
      byId.set(id, { row: index + 2, id, name: row[nameColumn], gender: row[genderColumn] });
    }
    if (key) {
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push({ row: index + 2, id, name: row[nameColumn], gender: row[genderColumn] });
    }
  });

  const missing = [];
  const assignments = [];
  const seenPlayerIds = new Map();
  const resolvedTeams = teams.map(function(team) {
    const playerIds = team.members.map(function(reference, index) {
      const parsed = parsePlayerReferenceSixes_(reference);
      let player = parsed.id ? byId.get(parsed.id) : null;
      if (!player && parsed.id && parsed.name) {
        const nameMatches = byName.get(normalizePersonSixes_(parsed.name)) || [];
        if (nameMatches.length > 1) throw new Error('Player name matches multiple Roster DB rows: ' + parsed.name);
        if (nameMatches.length === 1) {
          throw new Error(
            'Player identity conflict: ' + parsed.name + ' already has ID ' +
              nameMatches[0].id + ', not ' + parsed.id + '.'
          );
        }
      }
      if (!player && !parsed.id) {
        const matches = byName.get(normalizePersonSixes_(parsed.name)) || [];
        if (matches.length > 1) throw new Error('Player name matches multiple Roster DB rows: ' + reference);
        player = matches[0];
      }
      if (player && parsed.id && parsed.name && normalizePersonSixes_(player.name) !== normalizePersonSixes_(parsed.name)) {
        throw new Error('Player reference name does not match Roster DB ID ' + parsed.id + ': ' + parsed.name + ' / ' + player.name);
      }
      if (!player || !/^\d+$/.test(String(player.id || ''))) {
        missing.push({
          id: parsed.id,
          name: parsed.name,
          gender: defaultGender,
          teamName: team.name,
          sourceSpreadsheetId: sourceSpreadsheet.getId(),
          sourceSheetName: SIXES_CONFIG.rosterSheetName,
          sourceCell: team.memberCells[index],
        });
        return reference;
      }
      if (seenPlayerIds.has(player.id)) {
        throw new Error('USAV member ' + player.id + ' appears more than once (' + seenPlayerIds.get(player.id) + ' and ' + team.name + ').');
      }
      seenPlayerIds.set(player.id, team.name);
      assignments.push({ row: player.row, column: teamColumn + 1, teamName: team.name, playerId: player.id });
      return player.id;
    });
    return Object.assign({}, team, { playerIds });
  });

  if (missing.length) throw new Error('MISSING_SIXES_PLAYERS:' + JSON.stringify(missing));

  const teamSheet = requireSixesSheet_(db, 'Teams');
  const teamValues = teamSheet.getDataRange().getDisplayValues();
  const teamHeaders = teamValues[0] || [];
  ['Team Name','Division','Season','Club','Team Contact'].forEach(function(header) { requireSixesHeader_(teamHeaders, header); });
  const existingKeys = new Set();
  teamValues.slice(1).forEach(function(row) {
    const name = String(row[0] || '').trim();
    const rowSeason = String(row[2] || '').trim();
    if (name && rowSeason) existingKeys.add(seasonStartSixes_(rowSeason) + '::' + normalizeSixes_(name));
  });
  const teamsToAdd = resolvedTeams.filter(function(team) {
    return !existingKeys.has(seasonStartSixes_(season) + '::' + team.normalizedName);
  }).map(function(team) { return [team.name, division, seasonLabelSixes_(season), '', '']; });

  return { teams: resolvedTeams, teamsToAdd, playerAssignments: assignments, playersSheetId: playersSheet.getSheetId() };
}

function resolveStandingsTeams_(destination, roster, season, division) {
  const sheet = requireSixesSheet_(destination, 'Teams');
  const values = sheet.getDataRange().getDisplayValues();
  const byName = new Map();
  const allIds = new Map();
  values.slice(1).forEach(function(row, index) {
    const name = String(row[1] || '').trim();
    const teamId = String(row[0] || '').trim();
    if (teamId) {
      if (allIds.has(teamId)) throw new Error('Duplicate team_id in standings Teams: ' + teamId);
      allIds.set(teamId, name || ('row ' + (index + 2)));
    }
    if (!name) return;
    const key = normalizeSixes_(name);
    if (byName.has(key)) throw new Error('Duplicate normalized team name in standings Teams: ' + name);
    byName.set(key, { row: index + 2, teamId: String(row[0] || '').trim(), name, club: row[2] || '', division: row[3] || '' });
  });
  const teamsToAdd = [];
  const idUpdates = [];
  const teams = roster.map(function(rosterTeam) {
    const existing = byName.get(rosterTeam.normalizedName);
    if (existing) {
      if (!existing.teamId) {
        existing.teamId = stableSixesTeamId_(season, existing.name);
        idUpdates.push({ row: existing.row, teamId: existing.teamId });
      }
      return existing;
    }
    const generatedId = stableSixesTeamId_(season, rosterTeam.name);
    if (allIds.has(generatedId)) throw new Error('Generated team_id ' + generatedId + ' is already used by ' + allIds.get(generatedId) + '.');
    allIds.set(generatedId, rosterTeam.name);
    const team = { teamId: generatedId, name: rosterTeam.name, club: '', division };
    teamsToAdd.push([team.teamId, team.name, team.club, team.division]);
    return team;
  });
  const ids = new Set();
  teams.forEach(function(team) {
    if (ids.has(team.teamId)) throw new Error('Duplicate team_id after normalization: ' + team.teamId);
    ids.add(team.teamId);
  });
  return { teams, teamsToAdd, idUpdates };
}

function readSixesPlacements_(sheet, template, roster) {
  const byName = indexSixesTeams_(roster);
  return template.brackets.flatMap(function(bracket) {
    const read = function(match) { return readSixesMatch_(sheet, match, byName); };
    if (bracket.format === 'two') return finalPlacementsSixes_(bracket.bracket, read(bracket.final));
    if (bracket.format === 'three') {
      const opening = read(bracket.opening), final = read(bracket.final);
      requireSixesAdvancers_(final, [opening.winner], 1, bracket.bracket + ' final');
      return finalPlacementsSixes_(bracket.bracket, final).concat([{ team: opening.loser, bracket: bracket.bracket, finish: 3 }]);
    }
    if (bracket.format === 'four') {
      const semi1 = read(bracket.semifinal1), semi2 = read(bracket.semifinal2), final = read(bracket.final);
      requireSixesAdvancers_(final, [semi1.winner, semi2.winner], 2, bracket.bracket + ' final');
      return finalPlacementsSixes_(bracket.bracket, final).concat([
        { team: semi1.loser, bracket: bracket.bracket, finish: 3 },
        { team: semi2.loser, bracket: bracket.bracket, finish: 3 },
      ]);
    }
    const quarter1 = read(bracket.quarterfinal1), semi1 = read(bracket.semifinal1);
    const quarter2 = read(bracket.quarterfinal2), semi2 = read(bracket.semifinal2), final = read(bracket.final);
    requireSixesAdvancers_(semi1, [quarter1.winner], 1, bracket.bracket + ' semifinal 1');
    requireSixesAdvancers_(semi2, [quarter2.winner], 1, bracket.bracket + ' semifinal 2');
    requireSixesAdvancers_(final, [semi1.winner, semi2.winner], 2, bracket.bracket + ' final');
    return finalPlacementsSixes_(bracket.bracket, final).concat([
      { team: semi1.loser, bracket: bracket.bracket, finish: 3 },
      { team: semi2.loser, bracket: bracket.bracket, finish: 3 },
      { team: quarter1.loser, bracket: bracket.bracket, finish: 5 },
      { team: quarter2.loser, bracket: bracket.bracket, finish: 5 },
    ]);
  });
}

function readSixesMatch_(sheet, config, byName) {
  const team1 = resolveSixesTeam_(sheet.getRange(config.team1).getDisplayValue(), byName);
  const team2 = resolveSixesTeam_(sheet.getRange(config.team2).getDisplayValue(), byName);
  const score1 = Number(sheet.getRange(config.score1).getValue());
  const score2 = Number(sheet.getRange(config.score2).getValue());
  if (![score1,score2].every(function(score) { return Number.isInteger(score) && score >= 0; }) || Math.max(score1,score2) !== 2 || Math.min(score1,score2) >= 2) {
    throw new Error(sheet.getName() + '!' + config.score1 + '/' + config.score2 + ' needs a completed best-of-three score.');
  }
  return score1 > score2 ? { winner: team1, loser: team2 } : { winner: team2, loser: team1 };
}

function requireSixesAdvancers_(match, required, exact, label) {
  const participants = new Set([match.winner.normalizedName, match.loser.normalizedName]);
  const count = required.filter(function(team) { return participants.has(team.normalizedName); }).length;
  if (count !== exact) throw new Error(label + ' participants disagree with earlier match scores.');
}

function finalPlacementsSixes_(bracket, match) { return [
  { team: match.winner, bracket, finish: 1 },
  { team: match.loser, bracket, finish: 2 },
]; }

function applySixesImport_(plan, replaceExisting) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const destination = activeSixesStandings_();
    if (destination.getId() !== plan.destinationId) throw new Error('The active standings workbook changed after Preview.');
    const resultsSheet = requireSixesSheet_(destination, 'Results');
    const existingResults = findSixesTournamentRows_(resultsSheet, plan.config.tournamentId, plan.config.season);
    if (existingResults.length && !replaceExisting) throw new Error('Results already exist for this tournament and season. Use Replace.');

    const rosterDb = SpreadsheetApp.openById(SIXES_CONFIG.rosterDbId);
    const rosterPlayers = requireSixesSheet_(rosterDb, 'Players');
    const rosterTeams = requireSixesSheet_(rosterDb, 'Teams');
    plan.playerAssignments.forEach(function(item) { rosterPlayers.getRange(item.row, item.column).setValue(item.teamName); });
    if (plan.rosterTeamsToAdd.length) rosterTeams.getRange(rosterTeams.getLastRow() + 1, 1, plan.rosterTeamsToAdd.length, 5).setValues(plan.rosterTeamsToAdd);

    const standingsTeams = requireSixesSheet_(destination, 'Teams');
    plan.standingsIdUpdates.forEach(function(item) { standingsTeams.getRange(item.row, 1).setValue(item.teamId); });
    if (plan.standingsTeamsToAdd.length) standingsTeams.getRange(standingsTeams.getLastRow() + 1, 1, plan.standingsTeamsToAdd.length, 4).setValues(plan.standingsTeamsToAdd);

    if (replaceExisting) existingResults.slice().sort(function(a,b) { return b-a; }).forEach(function(row) { resultsSheet.deleteRow(row); });
    const tournamentsSheet = requireSixesSheet_(destination, 'Tournaments');
    if (!findSixesTournamentRows_(tournamentsSheet, plan.config.tournamentId, plan.config.season).length) {
      tournamentsSheet.appendRow([plan.config.tournamentId, plan.config.season, plan.config.date, plan.config.name, plan.config.totalTeams]);
    }
    resultsSheet.getRange(resultsSheet.getLastRow() + 1, 1, plan.results.length, 6).setValues(plan.results.map(function(result) {
      return [result.tournamentId, result.season, result.teamId, result.bracket, result.finish, result.notes];
    }));
  } finally {
    lock.releaseLock();
  }
}

function findSixesTournamentRows_(sheet, tournamentId, season) {
  if (sheet.getLastRow() < 2) return [];
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues();
  const matches = [];
  rows.forEach(function(row, index) {
    if (String(row[0]) === String(tournamentId) && String(row[1]) === String(season)) matches.push(index + 2);
  });
  return matches;
}

function validateSixesDestination_(spreadsheet) {
  if (!SIXES_CONFIG.standingsIds.includes(spreadsheet.getId())) throw new Error('Install this script in the Mens Standings or Womens Standings workbook.');
  Object.keys(SIXES_HEADERS).forEach(function(name) {
    const sheet = requireSixesSheet_(spreadsheet, name);
    const headers = sheet.getRange(1, 1, 1, SIXES_HEADERS[name].length).getDisplayValues()[0];
    if (headers.join('|') !== SIXES_HEADERS[name].join('|')) throw new Error(name + ' headers must be: ' + SIXES_HEADERS[name].join(', '));
  });
}

function activeSixesStandings_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function genderForSixesStandings_(spreadsheet) {
  const id = spreadsheet.getId();
  if (id === SIXES_CONFIG.standingsIds[0]) return 'M';
  if (id === SIXES_CONFIG.standingsIds[1]) return 'F';
  throw new Error('Cannot determine player gender outside the configured standings workbooks.');
}
function requireSixesSheet_(spreadsheet, name) { const sheet = spreadsheet.getSheetByName(name); if (!sheet) throw new Error('Missing sheet: ' + name); return sheet; }
function requireSixesHeader_(headers, name) { const index = headers.indexOf(name); if (index < 0) throw new Error('Missing required column: ' + name); return index; }
function seasonStartSixes_(season) { const match = String(season || '').trim().match(/^(20\d{2})/); if (!match) throw new Error('Season must start with a four-digit year.'); return match[1]; }
function seasonLabelSixes_(season) { const start = Number(seasonStartSixes_(season)); return start + '-' + (start + 1) + ' CHRVA'; }
function stableSixesTeamId_(season, name) { return seasonStartSixes_(season) + '-' + slugSixes_(name); }
function slugSixes_(value) { const slug = String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); if (!slug) throw new Error('Cannot create team ID from: ' + value); return slug; }
function normalizeSixes_(value) { return String(value || '').trim().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').toLowerCase(); }
function normalizePersonSixes_(value) { return normalizeSixes_(value).replace(/,/g, ' ').split(/\s+/).filter(Boolean).sort().join(' '); }
function parsePlayerReferenceSixes_(value) {
  const text = String(value || '').trim();
  if (!text) return { id: '', name: '' };
  const parts = text.split(/\s*--\s*/);
  if (parts.length === 1) return /^\d+$/.test(text) ? { id: text, name: '' } : { id: '', name: text };
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('Invalid player reference: ' + text + '. Use ID--Name or Name--ID.');
  const firstIsId = /^\d+$/.test(parts[0]);
  const secondIsId = /^\d+$/.test(parts[1]);
  if (firstIsId === secondIsId) throw new Error('Invalid player reference: ' + text + '. Exactly one side of -- must be a numeric ID.');
  return firstIsId ? { id: parts[0], name: parts[1] } : { id: parts[1], name: parts[0] };
}
function cleanSixesTeamName_(value) { return String(value || '').replace(/\s*\(Captain\)\s*$/i, '').trim(); }
function divisionFromSheetName_(name) { return String(name || '').trim().replace(/^(women|men|womens|mens)\s+/i, '').trim(); }
function indexSixesTeams_(teams) { const index = new Map(); teams.forEach(function(team) { if (!team.normalizedName || index.has(team.normalizedName)) throw new Error('Duplicate roster team: ' + team.name); index.set(team.normalizedName, team); }); return index; }
function resolveSixesTeam_(value, index) { const name = cleanSixesTeamName_(value); const team = index.get(normalizeSixes_(name)); if (!team) throw new Error('Bracket team not found on Teams roster: ' + name); return team; }
