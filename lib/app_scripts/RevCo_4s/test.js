import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('./playerImport.gs', import.meta.url), 'utf8');
const tests = `
  assert.deepEqual(parseRosterPlayerReference_('1234567'), { id: '1234567', name: '' });
  assert.deepEqual(parseRosterPlayerReference_('Jane Doe'), { id: '', name: 'Jane Doe' });
  assert.deepEqual(parseRosterPlayerReference_('1234567--Jane Doe'), { id: '1234567', name: 'Jane Doe' });
  assert.deepEqual(parseRosterPlayerReference_('Jane Doe -- 1234567'), { id: '1234567', name: 'Jane Doe' });
  assert.deepEqual(parseRosterPlayerReference_('Mary-Jane Doe'), { id: '', name: 'Mary-Jane Doe' });

  let invalidFailed = false;
  try { parseRosterPlayerReference_('Jane--Doe'); } catch (error) { invalidFailed = /Exactly one side/.test(error.message); }
  assert.equal(invalidFailed, true);
`;

vm.runInNewContext(source + tests, { assert, console, Set, Map });
console.log('RevCo 4s player reference tests passed.');
