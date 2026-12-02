import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const central = path.join(currentDirectory, '..', 'lib', 'app_scripts', 'PoolTrackerLiveScoring', 'central');
const source = ['Config.gs', 'TemplatePlanner.gs', 'Runtime.gs']
  .map((file) => fs.readFileSync(path.join(central, file), 'utf8'))
  .join('\n');

const context = {
  console,
  Date,
  JSON,
  Math,
  Object,
  Array,
  Number,
  String,
  Set,
  Map,
  isNaN,
  Utilities: {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    computeDigest(_algorithm, value) {
      return Array.from(crypto.createHash('sha256').update(String(value)).digest());
    },
    base64EncodeWebSafe(value) {
      return Buffer.from(value).toString('base64url');
    },
  },
};
vm.createContext(context);
vm.runInContext(source, context);

test('extracts both enveloped and batched Ably messages', () => {
  const message = { id: 'm1', name: 'event-update', data: { kind: 'match-updated' } };
  const enveloped = context.ptsExtractAblyMessages_({
    source: 'channel.message', channel: 'cheabs:live-scoring:event:TEST', messages: [message],
  });
  assert.equal(enveloped.length, 1);
  assert.equal(enveloped[0].message.id, 'm1');

  const batched = context.ptsExtractAblyMessages_({ items: [{
    source: 'channel.message',
    data: { channelId: 'cheabs:live-scoring:event:TEST', messages: [message] },
  }] });
  assert.equal(batched.length, 1);
  assert.equal(batched[0].channel, 'cheabs:live-scoring:event:TEST');
});

test('uses updatedAt as the sole ordering comparison', () => {
  assert.equal(context.ptsCompareUpdatedAt_('2026-12-02T12:00:00.002Z', '2026-12-02T12:00:00.001Z'), 1);
  assert.equal(context.ptsCompareUpdatedAt_('2026-12-02T12:00:00.001Z', '2026-12-02T12:00:00.001Z'), 0);
  assert.equal(context.ptsCompareUpdatedAt_('2026-12-02T12:00:00.000Z', '2026-12-02T12:00:00.001Z'), -1);
});

test('builds contiguous score-cell A1 addresses without spreadsheet calls', () => {
  assert.equal(context.ptsA1Cell_(4, 7), 'G4');
  assert.equal(context.ptsA1Cell_(12, 12), 'L12');
  assert.equal(context.ptsA1Cell_(1, 27), 'AA1');
});

test('selects only approved exact combined templates', () => {
  assert.equal(context.ptsCombinedTemplate_([4, 4]), '8 Teams');
  assert.equal(context.ptsCombinedTemplate_([5, 5]), '10 Teams');
  assert.equal(context.ptsCombinedTemplate_([4, 4, 4]), '12 Teams');
  assert.equal(context.ptsCombinedTemplate_([3, 3]), '');
  assert.equal(context.ptsCombinedTemplate_([4, 5]), '');
});

test('blank template cells are not positive match numbers', () => {
  assert.equal(/^\d+$/.test(context.ptsClean_('')), false);
  assert.equal(/^\d+$/.test(context.ptsClean_('  ')), false);
  assert.equal(/^\d+$/.test(context.ptsClean_('10')), true);
});

test('combined template team rows come from A/B slot labels, not schedule headers', () => {
  const values = Array.from({ length: 20 }, () => Array(15).fill(''));
  ['A-1', 'A-2', 'A-3', 'A-4'].forEach((value, index) => { values[3 + index][13] = value; });
  ['B-1', 'B-2', 'B-3', 'B-4'].forEach((value, index) => { values[7 + index][13] = value; });
  assert.deepEqual(Array.from(context.ptsFindTemplateTeamRows_(values, 4, 0, 2)), [4, 5, 6, 7]);
  assert.deepEqual(Array.from(context.ptsFindTemplateTeamRows_(values, 4, 1, 2)), [8, 9, 10, 11]);
});

test('topology fingerprint changes when a stable mapping field changes', () => {
  const base = {
    pools: [{
      id: 'pool-1', category: 'Women', division: 'BB', teamCount: 4, gamesPerMatch: 2,
      teams: [{ id: 't1', seed: 1, name: 'One' }, { id: 't2', seed: 2, name: 'Two' }],
      matches: [{ id: 'm1', teamASeed: 1, teamBSeed: 2, refSeed: 1, courtNumber: 1 }],
    }],
  };
  const changed = JSON.parse(JSON.stringify(base));
  changed.pools[0].matches[0].teamBSeed = 1;
  assert.notEqual(context.ptsTopologyFingerprint_(base), context.ptsTopologyFingerprint_(changed));
});
