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
`;

vm.runInNewContext(source + tests, { assert, console, Set, Map, Array, Object, Math, String });
console.log('Team populator tests passed.');
