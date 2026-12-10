const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpile(source, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  });
  module._compile(output, filename);
};

const { filterReactionPanelItems, isReactionVisibleInPanel, resolveReactionTargetParagraphIndex } = require('../app/reaction-visibility.ts');
const { sortEventsByTimestamp, timestampToMillis } = require('../app/experiment-logs/event-utils.ts');
const { researchRows } = require('../app/experiment-logs/research-csv.ts');
const readingMapPath = path.resolve(__dirname, '../app/reading-map-reactions.tsx');
const readingMapModule = new Module(readingMapPath, module);
readingMapModule.filename = readingMapPath;
readingMapModule.paths = Module._nodeModulePaths(path.dirname(readingMapPath));
readingMapModule._compile(ts.transpile(fs.readFileSync(readingMapPath, 'utf8'), {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2020,
  jsx: ts.JsxEmit.ReactJSX,
}), readingMapPath);
const { getReadheadScrollCorrection, groupMapReactions, shouldUseReactionPortal } = readingMapModule.exports;

const reader = { senderId: 'participant-b', currentUserId: 'participant-a', readerMode: 'shared' };
assert.equal(isReactionVisibleInPanel({ ...reader, targetParagraphIndex: 8, furthestReachedParagraphIndex: 3 }), false, 'unreached shared reaction stays hidden');
assert.equal(isReactionVisibleInPanel({ ...reader, targetParagraphIndex: 3, furthestReachedParagraphIndex: 3 }), true, 'reaction appears on arrival');
assert.equal(isReactionVisibleInPanel({ ...reader, targetParagraphIndex: 3, furthestReachedParagraphIndex: 8 }), true, 'reached reaction remains visible after moving back');
assert.equal(isReactionVisibleInPanel({ ...reader, readerMode: 'reading', targetParagraphIndex: 0, furthestReachedParagraphIndex: 8 }), false, 'other participant remains hidden in solo mode');
assert.equal(isReactionVisibleInPanel({ ...reader, senderId: 'participant-a', targetParagraphIndex: 99, furthestReachedParagraphIndex: 0 }), true, 'own reaction remains visible');

const normalUnitMap = [0, 0, 1, 2, 2, 3];
const groupedUnitMap = [0, 1, 2, 3];
assert.equal(resolveReactionTargetParagraphIndex(4, normalUnitMap), 2, 'reaction unit index maps to its source paragraph');
assert.equal(resolveReactionTargetParagraphIndex(2, groupedUnitMap), 2, 'reading-unit mapping preserves the target paragraph');
assert.equal(resolveReactionTargetParagraphIndex(99, normalUnitMap), Number.MAX_SAFE_INTEGER, 'invalid old position fails closed');
const panelItems = filterReactionPanelItems([
  { id: 'self-unread', participantId: 'participant-a', paragraphIndex: 99 },
  { id: 'other-unread', participantId: 'participant-b', paragraphIndex: 5, emoji: '😮', comment: 'spoiler' },
  { id: 'other-reached', participantId: 'participant-b', paragraphIndex: 4, emoji: '💡', comment: 'reached' },
], {
  currentUserId: 'participant-a', readerMode: 'shared', furthestReachedParagraphIndex: 2,
  paragraphIndexByReadingUnit: normalUnitMap,
});
assert.deepEqual(panelItems.map(item => item.id), ['self-unread', 'other-reached'], 'unreached emoji/comment data is absent from the panel array and count');
const soloItems = filterReactionPanelItems([
  { id: 'self', participantId: 'participant-a', paragraphIndex: 0 },
  { id: 'other', participantId: 'participant-b', paragraphIndex: 0 },
], {
  currentUserId: 'participant-a', readerMode: 'reading', furthestReachedParagraphIndex: 10,
  paragraphIndexByReadingUnit: normalUnitMap,
});
assert.deepEqual(soloItems.map(item => item.id), ['self'], 'solo panel contains no other participant reaction');
const readheadGroups = groupMapReactions([
  { id: 'reached', paragraphIndex: 2, emoji: '💡', comment: 'reached', createdAt: 1 },
  { id: 'unreached', paragraphIndex: 8, emoji: '😮', comment: 'spoiler', createdAt: 2 },
], 3);
assert.deepEqual([...readheadGroups.keys()], [2], 'existing Readhead marker grouping continues to hide unreached items');
assert.equal(getReadheadScrollCorrection(220, 320, 100, 280), 40, 'a card below the tablet readhead viewport is scrolled into view');
assert.equal(getReadheadScrollCorrection(80, 180, 100, 280), -20, 'a card above the tablet readhead viewport is scrolled into view');
assert.equal(getReadheadScrollCorrection(120, 220, 100, 280), 0, 'an already visible card does not move the readhead');
assert.equal(shouldUseReactionPortal(false, false), false, 'desktop and tablet landscape retain inline reaction cards');
assert.equal(shouldUseReactionPortal(true, false), true, 'fullscreen keeps the shared portal card');
assert.equal(shouldUseReactionPortal(false, true), true, 'tablet portrait normal mode uses the shared portal card');
assert.equal(shouldUseReactionPortal(true, true), true, 'tablet portrait fullscreen keeps the shared portal card');

assert.equal(timestampToMillis(1_700_000_000), 1_700_000_000_000, 'seconds are normalized');
assert.equal(timestampToMillis('2026-12-10T00:00:00.000Z'), Date.parse('2026-12-10T00:00:00.000Z'), 'ISO dates are normalized');
assert.equal(timestampToMillis({ seconds: 1_700_000_000, nanoseconds: 500_000_000 }), 1_700_000_000_500, 'Firestore timestamp shape is normalized');
assert.equal(timestampToMillis(undefined), undefined, 'missing time remains missing');
assert.deepEqual(sortEventsByTimestamp([
  { id: 'later', createdAt: 2_000 },
  { id: 'missing' },
  { id: 'early', createdAt: 1_000 },
]).map(event => event.id), ['early', 'later', 'missing'], 'events sort chronologically with missing time last');

const resultRows = researchRows('results', 'TEST-ONLY', [{
  id: 'test-session', username: 'P-test', userId: 'uid-test', workId: 'work-test',
  groupId: 'group-test', groupName: 'G-test', startedAt: 1_000, mode: 'shared',
}], [
  { id: 'emoji-only', sessionId: 'test-session', type: 'reaction', createdAt: 1_000, reactionEmoji: '👍', reactionComment: '' },
  { id: 'with-comment', sessionId: 'test-session', type: 'reaction', createdAt: 2_000, paragraphIndex: 4, reactionEmoji: '💡', reactionComment: 'TEST-ONLY comment' },
]);
assert.equal(resultRows[1][17], 2, 'summary includes emoji-only and commented reactions');
assert.equal(resultRows[1][18], 1, 'only nonempty comment is counted as commented reaction');
assert.match(resultRows[1][19], /💡｜TEST-ONLY comment/, 'CSV results include comment body and emoji');

console.log('PASS panel gating, existing Readhead gating, mode-stable targets, own/solo behavior, comment-card reveal modes, timestamp normalization/order, and comment CSV export (26 assertions).');
