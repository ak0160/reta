/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpile(source, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  }), filename);
};

const { normalizeGroupHistoryEntry, sortGroupHistory } = require('../app/group-history.ts');

const newest = normalizeGroupHistoryEntry('g-new', {
  groupId: 'g-new', name: '新しいグループ', code: 'ABC234', createdAt: 100, lastJoinedAt: 300,
});
const older = normalizeGroupHistoryEntry('g-old', {
  groupId: 'g-old', name: '以前のグループ', code: 'XYZ789', createdAt: 50, lastJoinedAt: 200,
});
const unknownDate = normalizeGroupHistoryEntry('g-unknown', {
  groupId: 'g-unknown', name: '日時不明', code: 'QWE456', createdAt: 25,
});

assert(newest && older && unknownDate);
assert.deepEqual(sortGroupHistory([older, unknownDate, newest]).map(entry => entry.groupId), [
  'g-new', 'g-old', 'g-unknown',
], 'groups sort by latest membership, unknown dates last');
assert.equal(normalizeGroupHistoryEntry('path-id', {
  groupId: 'different-id', name: '不一致', code: 'ABC234', createdAt: 100, lastJoinedAt: 200,
}), null, 'a record cannot point to a different group ID');
assert.equal(normalizeGroupHistoryEntry('g-invalid', {
  groupId: 'g-invalid', name: '不正コード', code: '123', createdAt: 100, lastJoinedAt: 200,
}), null, 'invalid participant codes are excluded from display');

console.log('PASS group history validation, missing-date handling, and newest-first ordering (5 assertions).');
