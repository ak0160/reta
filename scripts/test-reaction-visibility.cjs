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

const { filterReactionPanelItems, isReactionVisibleInPanel } = require('../app/reaction-visibility.ts');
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
const {
  clusterMapReactionGroups,
  getReadheadScrollCorrection,
  getSafeMarkerPercent,
  groupMapReactions,
  shouldUseReactionPortal,
} = readingMapModule.exports;

const reader = { senderId: 'participant-b', currentUserId: 'participant-a', readerMode: 'shared' };
assert.equal(isReactionVisibleInPanel({ ...reader, targetReadingUnitIndex: 8, currentReadingUnitIndex: 3 }), false, 'unreached shared reaction stays hidden');
assert.equal(isReactionVisibleInPanel({ ...reader, targetReadingUnitIndex: 3, currentReadingUnitIndex: 3 }), true, 'reaction appears on arrival');
assert.equal(isReactionVisibleInPanel({ ...reader, targetReadingUnitIndex: 3, currentReadingUnitIndex: 2 }), false, 'reaction hides again after moving back');
assert.equal(isReactionVisibleInPanel({ ...reader, readerMode: 'reading', targetReadingUnitIndex: 0, currentReadingUnitIndex: 8 }), false, 'other participant remains hidden in solo mode');
assert.equal(isReactionVisibleInPanel({ ...reader, senderId: 'participant-a', targetReadingUnitIndex: 99, currentReadingUnitIndex: 0 }), true, 'own reaction remains visible');

const normalReadingUnitIndex = 3;
const groupedReadingUnitIndex = 2;
assert.equal(isReactionVisibleInPanel({ ...reader, targetReadingUnitIndex: 4, currentReadingUnitIndex: normalReadingUnitIndex }), false, 'later unit in the same paragraph remains hidden');
assert.equal(isReactionVisibleInPanel({ ...reader, targetReadingUnitIndex: groupedReadingUnitIndex, currentReadingUnitIndex: groupedReadingUnitIndex }), true, 'two-sentence mode reveals reaction at its exact unit');
const panelItems = filterReactionPanelItems([
  { id: 'self-unread', participantId: 'participant-a', paragraphIndex: 99 },
  { id: 'other-unread', participantId: 'participant-b', paragraphIndex: 5, emoji: '😮', comment: 'spoiler' },
  { id: 'other-reached', participantId: 'participant-b', paragraphIndex: 3, emoji: '💡', comment: 'reached' },
], {
  currentUserId: 'participant-a', readerMode: 'shared', currentReadingUnitIndex: 3,
});
assert.deepEqual(panelItems.map(item => item.id), ['self-unread', 'other-reached'], 'unreached emoji/comment data is absent from the panel array and count');
const soloItems = filterReactionPanelItems([
  { id: 'self', participantId: 'participant-a', paragraphIndex: 0 },
  { id: 'other', participantId: 'participant-b', paragraphIndex: 0 },
], {
  currentUserId: 'participant-a', readerMode: 'reading', currentReadingUnitIndex: 10,
});
assert.deepEqual(soloItems.map(item => item.id), ['self'], 'solo panel contains no other participant reaction');
const readheadGroups = groupMapReactions([
  { id: 'reached', paragraphIndex: 2, emoji: '💡', comment: 'reached', createdAt: 1 },
  { id: 'unreached', paragraphIndex: 8, emoji: '😮', comment: 'spoiler', createdAt: 2 },
], 3);
assert.deepEqual([...readheadGroups.keys()], [2], 'existing Readhead marker grouping continues to hide unreached items');
const reactionClusters = clusterMapReactionGroups(groupMapReactions([
  { id: 'duplicate-post-1', participantId: 'same-reader', paragraphIndex: 1, emoji: '❤️', comment: 'first', createdAt: 100 },
  { id: 'duplicate-post-2', participantId: 'same-reader', paragraphIndex: 1, emoji: '❤️', comment: 'second', createdAt: 101 },
  { id: 'nearby-post', participantId: 'other-reader', paragraphIndex: 2, emoji: '❤️', comment: '', createdAt: 102 },
  { id: 'far-post', participantId: 'other-reader', paragraphIndex: 8, emoji: '❤️', comment: '', createdAt: 103 },
  { id: 'unreached-post', participantId: 'other-reader', paragraphIndex: 9, emoji: '❤️', comment: '', createdAt: 104 },
], 8), index => index * 2, 1000, true);
assert.equal(reactionClusters.length, 2, 'nearby reached positions collapse to one marker while far positions remain separate');
assert.deepEqual(reactionClusters[0].paragraphIndexes, [1, 2], 'cluster keeps the source reading-unit indexes');
assert.deepEqual(reactionClusters[0].items.map(item => item.id).sort(), [
  'duplicate-post-1', 'duplicate-post-2', 'nearby-post',
], 'render aggregation preserves every actual reaction document, including repeated same-user posts');
assert.equal(reactionClusters[1].items[0].id, 'far-post', 'unreached reaction is never included in a cluster');
const horizontalClusters = clusterMapReactionGroups(groupMapReactions([
  { id: 'h1', paragraphIndex: 1, emoji: '💗', comment: '', createdAt: 1 },
  { id: 'h2', paragraphIndex: 2, emoji: '💗', comment: '', createdAt: 2 },
], 2), index => index * 2, 1000, false);
assert.equal(horizontalClusters.length, 1, 'horizontal-track proximity uses physical screen distance as well');
assert.equal(getSafeMarkerPercent(0, 400), 4.5, 'start markers stay fully inside the track');
assert.equal(getSafeMarkerPercent(100, 400), 95.5, 'end markers stay fully inside the track');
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

console.log('PASS reaction reach gating, on-screen marker clustering, preserved individual posts, safe edge positions, existing Readhead behavior, comment display modes, timestamp ordering, and CSV export.');
