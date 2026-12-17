const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

require.extensions['.ts'] = (loadedModule, filename) => {
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  loadedModule._compile(compiled, filename);
};

function loadTypeScript(file) {
  const absolute = path.resolve(file);
  const compiled = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const loaded = new Module(absolute, module);
  loaded.filename = absolute;
  loaded.paths = Module._nodeModulePaths(path.dirname(absolute));
  loaded._compile(compiled, absolute);
  return loaded.exports;
}

const { normalizeReplyEventFields, suppressDeletedEventContent } = loadTypeScript('app/experiment-logs/event-utils.ts');
const { reactionReplyEventDetails, normalizeReactionReply } = loadTypeScript('app/reaction-reply-model.ts');
const { researchRows, toCsv } = require('../app/experiment-logs/research-csv.ts');
const body = '「ここまで読んだら、話そう」\n引用, カンマと "引用符"';
const restored = normalizeReplyEventFields({ type: 'reaction_reply_post', comment: body, userName: 'P06' });
assert.equal(restored.replyComment, body);
assert.equal(restored.replyAuthorName, 'P06');
const replyDetails = reactionReplyEventDetails({
  type: 'reaction_reply_post', replyId: 'reply-1', reactionId: 'reaction-1', paragraphIndex: 4,
  comment: body, createdAt: Date.now(), workId: 'book-1', scopeWorkId: 'book-1', workTitle: '作品',
  groupId: 'g1', sessionId: 'session-1', readerMode: 'shared', replyAuthorName: 'P06',
  reactionAuthorName: 'P02', reactionEmoji: '❤️', reactionComment: '元コメント',
});
assert.equal(replyDetails.replyComment, body);
assert.equal(normalizeReactionReply('reply-1', { userId: 'uid-6', userName: 'P06', comment: body, createdAt: 1 }).comment, body);
const rows = researchRows('results', 'G01-P06', [{ id: 'session-1', userId: 'uid-6', username: 'P06', title: '作品' }], [{
  ...replyDetails, id: 'event-1', type: 'reaction_reply_post', sessionId: 'session-1', userId: 'uid-6', createdAt: Date.now(),
}]);
assert.equal(rows[1][22].includes(body), true);
const csv = toCsv(rows);
assert.equal(csv.includes(body.replaceAll('"', '""')), true);
assert.equal(csv.includes('返信内容'), true);

const events = [
  { id: 'reply-post', type: 'reaction_reply_post', reactionId: 'reaction-1', replyId: 'reply-1', replyComment: body, replyReactionComment: '元コメント' },
  { id: 'reaction-post', type: 'reaction', reactionId: 'reaction-1', reactionEmoji: '❤️', reactionComment: '不適切な本文' },
  { id: 'other-reaction', type: 'reaction', reactionId: 'reaction-2', reactionEmoji: '👍', reactionComment: '残る本文' },
  { id: 'delete-log', type: 'moderation_delete', deletionTargetType: 'reaction_comment', deletionTargetId: 'reaction-2' },
];
const hidden = suppressDeletedEventContent(events, [
  { deletionTargetType: 'reaction_comment', deletionTargetId: 'reaction-1' },
]);
assert.equal(hidden.find(item => item.id === 'reply-post').replyComment, body);
assert.equal(hidden.find(item => item.id === 'reply-post').replyReactionComment, '');
assert.equal(hidden.find(item => item.id === 'reaction-post').reactionComment, '');
assert.equal(hidden.find(item => item.id === 'reaction-post').reactionEmoji, '❤️');
assert.equal(hidden.find(item => item.id === 'other-reaction').reactionComment, '');
assert.equal(hidden.find(item => item.id === 'delete-log').deletionTargetId, 'reaction-2');
const fullyDeleted = suppressDeletedEventContent(events, [
  { deletionTargetType: 'reaction', deletionTargetId: 'reaction-1' },
]);
assert.equal(fullyDeleted.find(item => item.id === 'reaction-post').reactionEmoji, '');
assert.equal(fullyDeleted.find(item => item.id === 'reply-post').replyComment, '');
assert.equal(fullyDeleted.find(item => item.id === 'other-reaction').reactionComment, '');

const source = fs.readFileSync('app/reaction-replies.tsx', 'utf8');
assert.match(source, /transaction\.update\(replyRef,\s*\{[\s\S]*?comment:\s*""[\s\S]*?isDeleted:\s*true/);
assert.match(source, /!item\.isDeleted/);
assert.match(source, /busyRef\.current/);
const homeSource = fs.readFileSync('app/page.tsx', 'utf8');
assert.match(homeSource, /\.filter\(\(reaction\) => !reaction\.isDeleted\)/, 'fully deleted reactions are removed before panel and map projections');
assert.match(homeSource, /filterReactionPanelItems\(visibleReactions/, 'reaction list and count use the non-deleted reaction set');
assert.match(homeSource, /reactions=\{readerMode === "shared" \? visibleReactions : \[\]\}/, 'Readhead/map markers and cluster counts use the non-deleted reaction set');
assert.match(homeSource, /selectedPortalReactions = useMemo\([\s\S]*?visibleReactions\.filter/, 'fullscreen reaction cards use the same non-deleted reaction set');
assert.match(fs.readFileSync('app/experiment-logs/page.tsx', 'utf8'), /event\.replyComment/);
console.log('PASS moderation log-body restoration and redaction checks');
