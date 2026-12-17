const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  module._compile(output, filename);
};
const modelSource = fs.readFileSync(path.join(__dirname, '../app/reaction-reply-model.ts'), 'utf8');
const modelJs = ts.transpileModule(modelSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const modelModule = { exports: {} };
new Function('exports', 'require', 'module', modelJs)(modelModule.exports, require, modelModule);
const { normalizeReactionReply, reactionReplyCollectionPath, reactionReplyEventDetails, reactionReplyEventDocumentId, sortReactionReplies, isReplyAllowedByReadingPosition } = modelModule.exports;
const visibilitySource = fs.readFileSync(path.join(__dirname, '../app/reaction-visibility.ts'), 'utf8');
const visibilityJs = ts.transpileModule(visibilitySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const visibilityModule = { exports: {} };
new Function('exports', 'require', 'module', visibilityJs)(visibilityModule.exports, require, visibilityModule);
const { isReactionVisibleInPanel } = visibilityModule.exports;
const { researchRows } = require('../app/experiment-logs/research-csv.ts');
const { normalizeReplyEventFields, replyFieldsFromSavedReply } = require('../app/experiment-logs/event-utils.ts');

const reply = (id, createdAt, overrides = {}) => ({
  id, userId: 'uid-a', userName: 'P01', comment: `reply-${id}`, createdAt, ...overrides,
});

assert.deepEqual(sortReactionReplies([reply('later', 20), reply('first', 10), reply('tie-b', 10), reply('tie-a', 10)]).map(item => item.id), ['first', 'tie-a', 'tie-b', 'later']);
assert.equal(normalizeReactionReply('missing', { comment: 'x' }).userName, '名前なし');
assert.equal(normalizeReactionReply('missing', { comment: 'x' }).userId, '');

const path1 = reactionReplyCollectionPath('g1', 'work1', 'reaction-a');
const path2 = reactionReplyCollectionPath('g1', 'work1', 'reaction-b');
assert.notEqual(path1, path2, 'same participant/unit reactions use separate reply threads by document ID');
assert.notEqual(reactionReplyCollectionPath('g1', 'work1', 'reaction-a'), reactionReplyCollectionPath('g2', 'work1', 'reaction-a'), 'reply paths are group scoped');
assert.notEqual(reactionReplyCollectionPath('g1', 'work1', 'reaction-a'), reactionReplyCollectionPath('g1', 'work2', 'reaction-a'), 'reply paths are work scoped');
assert.equal(reactionReplyEventDocumentId('reaction_reply_post', 'reply-1'), reactionReplyEventDocumentId('reaction_reply_post', 'reply-1'), 'logging retry uses the same event document');
assert.notEqual(reactionReplyEventDocumentId('reaction_reply_post', 'reply-1'), reactionReplyEventDocumentId('reaction_reply_delete', 'reply-1'), 'reply post and delete remain separate events');
const actualReplyText = '確認です, 「返信本文」🙂\n2行目も保存。';
const activity = { type: 'reaction_reply_post', replyId: 'reply-1', reactionId: 'reaction-a', paragraphIndex: 4, comment: actualReplyText, createdAt: 1234, workId: 'work1', scopeWorkId: 'work1', workTitle: '作品', groupId: 'g1', sessionId: 'session-1', readerMode: 'shared', replyAuthorName: 'P01', reactionAuthorName: 'P02', reactionEmoji: '❤️', reactionComment: '元コメント' };
assert.equal(reactionReplyEventDetails(activity).replyComment, actualReplyText, 'the exact submitted text is copied into the event payload');
assert.equal(normalizeReplyEventFields({ type: 'reaction_reply_post', replyComment: actualReplyText }).replyComment, actualReplyText, 'event retrieval preserves the exact stored reply text');
assert.equal(normalizeReplyEventFields({ type: 'reaction_reply_post', comment: actualReplyText }).replyComment, actualReplyText, 'legacy comment field is normalized for display');
assert.deepEqual(replyFieldsFromSavedReply({ comment: actualReplyText, userName: 'P01' }), { replyComment: actualReplyText, replyAuthorName: 'P01' }, 'a missing event body can be recovered read-only from its saved reply document');

assert.equal(isReactionVisibleInPanel({ senderId: 'other', currentUserId: 'me', readerMode: 'shared', targetReadingUnitIndex: 4, currentReadingUnitIndex: 4 }), true);
assert.equal(isReactionVisibleInPanel({ senderId: 'other', currentUserId: 'me', readerMode: 'shared', targetReadingUnitIndex: 5, currentReadingUnitIndex: 4 }), false);
assert.equal(isReactionVisibleInPanel({ senderId: 'other', currentUserId: 'me', readerMode: 'shared', targetReadingUnitIndex: 4, currentReadingUnitIndex: 3 }), false, 'backtracking hides the parent and therefore unmounts/unsubscribes its replies');
assert.equal(isReactionVisibleInPanel({ senderId: 'me', currentUserId: 'me', readerMode: 'reading', targetReadingUnitIndex: 99, currentReadingUnitIndex: 0 }), true, 'existing solo behavior retains own reactions');
assert.equal(isReplyAllowedByReadingPosition(4, 4, 'shared', 'other', 'me'), true);
assert.equal(isReplyAllowedByReadingPosition(5, 4, 'shared', 'other', 'me'), false);
assert.equal(isReplyAllowedByReadingPosition(4, 5, 'shared', 'other', 'me'), true);
assert.equal(isReplyAllowedByReadingPosition(4, 4, 'reading', 'other', 'me'), false);

const source = fs.readFileSync(path.join(__dirname, '../app/reaction-replies.tsx'), 'utf8');
assert.match(source, /if \(!comment \|\| !userId \|\| busyRef\.current\) return/);
assert.match(source, /busyRef\.current = true/);
assert.match(source, /if \(\(reply\.userId !== userId/);
assert.match(source, /subscribeToReplyThread\(db, itemsPath/);
assert.match(source, /return unsubscribe/);

const rows = researchRows('results', 'TEST-RUN', [{ id: 'session-1', userId: 'uid-a', username: 'P01', groupId: 'g1', workId: 'work1' }], [
  { id: 'event-post', sessionId: 'session-1', type: 'reaction_reply_post', createdAt: 1234, targetParagraphIndex: 4, reactionId: 'reaction-a', replyId: 'reply-1', replyAuthorName: 'P01', replyComment: actualReplyText, replyReactionAuthorName: 'P02', replyReactionEmoji: '❤️', replyReactionComment: '元コメント', featureVersion: 'reaction-replies-v1' },
  { id: 'event-delete', sessionId: 'session-1', type: 'reaction_reply_delete', createdAt: 2000, replyId: 'reply-old' },
]);
const resultHeaders = rows[0];
const resultRow = rows[1];
assert.equal(resultRow[resultHeaders.indexOf('返信投稿イベント数')], 1);
assert.equal(resultRow[resultHeaders.indexOf('返信削除イベント数')], 1);
assert.equal(resultRow[resultHeaders.indexOf('記録されたリアクション数')], 0, 'reply actions do not increment the original reaction count');
const detail = resultRow[resultHeaders.indexOf('返信内容（日時・操作・返信者・対象リアクション・対象コメント・返信本文）')];
assert.match(detail, /投稿.*返信者 P01.*区切り5.*リアクションID reaction-a.*返信先 P02 ❤️.*元コメント 元コメント/);
assert.ok(detail.includes(actualReplyText), 'CSV export contains the exact submitted multiline reply');
assert.match(detail, /削除.*reply-old/);
const { toCsv } = require('../app/experiment-logs/research-csv.ts');
assert.match(toCsv([['返信内容'], ['日本語, "引用"\n改行']]), /"日本語, ""引用""\n改行"/);
assert.match(toCsv([['返信本文'], [actualReplyText]]), /"確認です, 「返信本文」🙂\n2行目も保存。"/);
assert.ok(toCsv(rows).includes(actualReplyText), 'CSV serialization preserves the submitted reply inside the exported row');
const pageSource = fs.readFileSync(path.join(__dirname, '../app/page.tsx'), 'utf8');
assert.match(pageSource, /reactionReplyEventDocumentId\(activity\.type, activity\.replyId\)/, 'reply log uses stable document IDs to prevent duplicate events');
assert.match(pageSource, /await setDoc\(doc\(db, "readingEvents", context\.eventDocumentId\), event\)/);
assert.match(pageSource, /if \(!sessionId \|\| \(unitsLength <= 0 && context\?\.percent === undefined\)\) return false/);
const logPageSource = fs.readFileSync(path.join(__dirname, '../app/experiment-logs/page.tsx'), 'utf8');
assert.match(logPageSource, /where\("sessionId", "==", sessionId\)/, 'event log query includes all event types for the selected session');
assert.match(logPageSource, /case "reaction_reply_post"/);
assert.match(logPageSource, /case "reaction_reply_delete"/);
assert.match(logPageSource, /event\.replyComment \?\? "（本文記録なし）"/, 'full reply body is rendered without truncation');
assert.match(logPageSource, /fillMissingReplyBodies\(sortEventsByTimestamp/);
assert.match(logPageSource, /await fillMissingReplyBodies\(recordedEvents\)/, 'both CSV and Excel export hydrate stored historical reply bodies');
console.log('PASS reaction reply identity, group/work scope, reach gating, sort order, non-empty submission, double-submit guard, own-delete guard, and lazy subscription checks.');
