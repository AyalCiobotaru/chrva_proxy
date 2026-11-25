import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./teamPopulator.gs', import.meta.url), 'utf8');
const tests = `
  function equalJson(actual, expected) {
    assert.equal(JSON.stringify(actual), JSON.stringify(expected));
  }

  function fakeSheet(values) {
    return {
      getLastColumn() { return values[0].length; },
      getLastRow() { return values.length; },
      getRange() { return { getDisplayValues() { return values; } }; },
    };
  }

  function fakeDivisionSheet(values) {
    return {
      getLastRow() { return values.length; },
      getRange(row, column, rowCount, columnCount) {
        assert.equal(column, 14);
        assert.equal(columnCount, 2);
        return { getDisplayValues() { return values.slice(0, rowCount); } };
      },
    };
  }

  assert.equal(isEmptyDivisionSheet_(fakeDivisionSheet([
    ['Team', 'Name'],
    ['1', ''],
    ['2', ''],
  ])), true);
  assert.equal(isEmptyDivisionSheet_(fakeDivisionSheet([
    ['Team', 'Name'],
    ['1', 'Team One'],
    ['2', ''],
  ])), false);
  assert.equal(isEmptyDivisionSheet_(fakeDivisionSheet([
    ['Unrelated', 'Data'],
  ])), false);

  const collected = [
    { teamName: 'Team One', sourceSheet: 'Women AA' },
    { teamName: 'Team Two', sourceSheet: 'Women BB' },
  ];

  const legacy = readExistingTeams_(fakeSheet([
    ['Team One', 'Team Two'],
    ['101', '201'],
    ['102', '202'],
    ['103', '203'],
    ['104', '204'],
  ]), collected);
  equalJson(legacy.byName['team one'].playerIds, ['101','102','103','104']);

  const migrated = buildTeamsOutput_(collected, legacy);
  equalJson(migrated[0], ['Team One', 'Team Two']);
  equalJson(migrated[1], ['Women AA', 'Women BB']);
  equalJson(migrated.slice(2).map(row => row[0]), ['101','102','103','104']);

  const current = readExistingTeams_(fakeSheet([
    ['Team One', 'Team Two'],
    ['Women AA', 'Women BB'],
    ['101', '201'],
    ['', '202'],
    ['103', '203'],
    ['104', '204'],
    ['105', '205'],
  ]), collected);
  equalJson(current.byName['team one'].playerIds, ['101','103','104','105']);
  equalJson(current.byName['team two'].playerIds, ['201','202','203','204','205']);

  const matches = buildRosterDbMatchPlan_(
    collected,
    [
      ['Team Name', 'Division', 'Season', 'Club', 'Team Contact'],
      [' team   one ', 'AA', '2026-2027 CHRVA', '', ''],
      ['Old Team', 'AA', '2025-2026 CHRVA', '', ''],
    ],
    [
      ['Total Unique', 'Full Name', 'Gender', 'Id', 'Jersey', '2025-Team', '2026-Team'],
      ['', 'Doe, Jane', 'F', '111', '', '', 'Team One'],
      ['', 'Smith, Mary', 'F', '112', '', '', 'Team One'],
      ['', 'Old, Player', 'F', '999', '', 'Old Team', ''],
    ],
    2026
  );
  assert.equal(matches.length, 1);
  assert.equal(matches[0].trackerTeamName, 'Team One');
  equalJson(matches[0].playerReferences, ['111--Doe, Jane', '112--Smith, Mary']);

  const overridden = buildTeamsOutput_(collected, current, {
    'team one': matches[0],
  });
  equalJson(overridden.slice(2, 4).map(row => row[0]), ['111--Doe, Jane', '112--Smith, Mary']);
`;

vm.runInNewContext(source + tests, { assert, console, Set, Map, Array, Object, Math, String });
console.log('Team populator tests passed.');
