import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const importer = fs.readFileSync(new URL('./importer.gs', import.meta.url), 'utf8');
const dialog = fs.readFileSync(new URL('./importDialog.gs', import.meta.url), 'utf8');
const tests = `
  assert.equal(divisionFromSheetName_('Women AA'), 'AA');
  assert.equal(divisionFromSheetName_('Men BB'), 'BB');
  assert.equal(seasonLabelSixes_(2026), '2026-2027 CHRVA');
  assert.equal(stableSixesTeamId_(2026, 'Big Mac Sauce Blue'), '2026-big-mac-sauce-blue');
  assert.equal(SIXES_TEMPLATES['12 Teams'].totalTeams, 12);
  assert.equal(SIXES_TEMPLATES['8 Teams'].brackets.length, 2);
  assert.equal(genderForSixesStandings_({ getId() { return SIXES_CONFIG.standingsIds[0]; } }), 'M');
  assert.equal(genderForSixesStandings_({ getId() { return SIXES_CONFIG.standingsIds[1]; } }), 'F');
  assert.deepEqual(parsePlayerReferenceSixes_('123--Jane Doe'), { id: '123', name: 'Jane Doe' });
  assert.deepEqual(parsePlayerReferenceSixes_('Jane Doe -- 123'), { id: '123', name: 'Jane Doe' });
  assert.deepEqual(parsePlayerReferenceSixes_('Mary-Jane Doe'), { id: '', name: 'Mary-Jane Doe' });

  const indexed = indexSixesTeams_([
    { name: 'Team One', normalizedName: normalizeSixes_('Team One') },
    { name: 'Team Two', normalizedName: normalizeSixes_('Team Two') },
  ]);
  assert.equal(resolveSixesTeam_('Team One (Captain)', indexed).name, 'Team One');

  const fakeDestination = {
    getSheetByName(name) {
      assert.equal(name, 'Teams');
      return {
        getDataRange() {
          return { getDisplayValues() { return [
            ['team_id', 'name', 'club', 'division'],
            ['', 'Existing Men', '', 'AA'],
            ['LEGACY-W', 'Existing Women', 'Club', 'AA'],
          ]; } };
        },
      };
    },
  };
  const standings = resolveStandingsTeams_(fakeDestination, [
    { name: 'Existing Men', normalizedName: normalizeSixes_('Existing Men') },
    { name: 'Existing Women', normalizedName: normalizeSixes_('Existing Women') },
    { name: 'New Team', normalizedName: normalizeSixes_('New Team') },
  ], 2026, 'AA');
  assert.equal(standings.teams[0].teamId, '2026-existing-men');
  assert.equal(standings.teams[1].teamId, 'LEGACY-W');
  assert.equal(standings.teams[2].teamId, '2026-new-team');
  assert.equal(standings.idUpdates.length, 1);
  assert.equal(standings.teamsToAdd.length, 1);

  const rosterValues = [
    ['Team One', 'Team Two'],
    ['Women AA', 'Women BB'],
    ['101', '201'],
    ['102', '202'],
    ['', '203'],
    ['103', '204'],
    ['104', '205'],
    ['105', '206'],
    ['106', '207'],
    ['107', '208'],
  ];
  const rosterSource = {
    getSheetByName(name) {
      assert.equal(name, 'Teams');
      return {
        getLastColumn() { return 2; },
        getLastRow() { return rosterValues.length; },
        getRange(row, column, rowCount, columnCount) {
          if (row === 1 && column === 1) {
            return { getDisplayValues() { return rosterValues; } };
          }
          return { getA1Notation() { return String.fromCharCode(64 + column) + row; } };
        },
      };
    },
  };
  const variableRoster = readSixesRoster_(rosterSource, 'Women AA');
  assert.deepEqual(variableRoster[0].members, ['101','102','103','104','105','106','107']);
  assert.deepEqual(variableRoster[0].memberCells, ['A3','A4','A6','A7','A8','A9','A10']);
  assert.equal(variableRoster.length, 1);

  const summary = sixesDialogResult_({
    division: 'AA',
    results: [
      { bracket: 'silver', finish: 2, teamName: 'Team Two', teamId: '2026-team-two' },
      { bracket: 'gold', finish: 1, teamName: 'Team One', teamId: '2026-team-one' },
    ],
    standingsTeamsToAdd: [],
    standingsIdUpdates: [],
    rosterTeamsToAdd: [],
    playerAssignments: [],
  }, true).summary;
  assert.equal(summary.includes('GOLD 1: Team One [2026-team-one]'), true);
  assert.equal(summary.includes('SILVER 2: Team Two [2026-team-two]'), true);

  let duplicateFailed = false;
  try {
    indexSixesTeams_([
      { name: 'Team One', normalizedName: normalizeSixes_('Team One') },
      { name: ' team   one ', normalizedName: normalizeSixes_(' team   one ') },
    ]);
  } catch (error) {
    duplicateFailed = /Duplicate roster team/.test(error.message);
  }
  assert.equal(duplicateFailed, true);
`;

vm.runInNewContext(importer + dialog + tests, { assert, console, Set, Map });
console.log('Sixes Apps Script tests passed.');
