/* Emulator-only rules checks. The test refuses non-demo project IDs. */
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  connectFirestoreEmulator, collection, deleteDoc, doc, getDoc, getDocs, runTransaction,
  setDoc, terminate,
} = require('firebase/firestore');

const project = process.env.GCLOUD_PROJECT || 'demo-reta-replies';
if (!project.startsWith('demo-')) throw new Error('Refusing to run rules test outside a demo- project.');
const host = '127.0.0.1';
const port = Number(process.env.FIRESTORE_EMULATOR_PORT || 8787);
const base = `http://${host}:${port}/v1/projects/${project}/databases/(default)/documents`;
const apps = [];
let checks = 0;

function client(uid) {
  const app = initializeApp({ projectId: project, apiKey: 'demo-only' }, `reply-rules-${uid || 'anonymous'}`);
  apps.push(app);
  const db = require('firebase/firestore').getFirestore(app);
  connectFirestoreEmulator(db, host, port, uid ? { mockUserToken: { sub: uid, user_id: uid } } : undefined);
  return db;
}

function value(data) {
  if (typeof data === 'string') return { stringValue: data };
  if (typeof data === 'number') return { integerValue: String(data) };
  if (Array.isArray(data)) return { arrayValue: { values: data.map(value) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(data).map(([key, entry]) => [key, value(entry)])) } };
}

async function seed(path, data) {
  const response = await fetch(`${base}/${path}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify(value(data).mapValue) });
  assert(response.ok, `seed ${path}: ${await response.text()}`);
}

async function allow(label, operation) { const result = await operation(); checks++; console.log(`PASS ${label}`); return result; }
async function deny(label, operation) { await assert.rejects(operation, error => error.code === 'permission-denied', label); checks++; console.log(`PASS ${label}`); }

(async () => {
  const alice = client('alice');
  const bob = client('bob');
  const outsider = client('outsider');
  const anon = client(null);
  const now = Date.now();
  await seed('groups/g1', { name: 'Test', code: 'ABC123', createdBy: 'alice', createdAt: now, memberIds: ['alice', 'bob'], memberLastSeen: { alice: now, bob: now } });
  await seed('usernames/Alice', { username: 'Alice', uid: 'alice' });
  await seed('usernames/Bob', { username: 'Bob', uid: 'bob' });
  await seed('reactions/reaction-a', { groupId: 'g1', workId: 'work1', storyKey: 'story', paragraphIndex: 5, participantId: 'bob', emoji: '❤️', createdAt: now });
  await seed('reactions/reaction-b', { groupId: 'g1', workId: 'work1', storyKey: 'story', paragraphIndex: 5, participantId: 'bob', emoji: '❤️', createdAt: now + 1 });
  await seed('reactions/legacy-reaction', { groupId: 'g1', storyKey: 'legacyStory', paragraphIndex: 3, participantId: 'bob', emoji: '👍', createdAt: now - 1 });

  // Keep this path form identical to the production component's collection(db, path) list query.
  const items = (db, groupId = 'g1', workId = 'work1', reactionId = 'reaction-a') => collection(db, `reactionReplies/${groupId}/works/${workId}/reactions/${reactionId}/items`);
  const makeReply = (replyId, overrides = {}) => ({ replyId, reactionId: 'reaction-a', groupId: 'g1', workId: 'work1', scopeWorkId: 'work1', userId: 'alice', userName: 'Alice', comment: 'hello', createdAt: now, featureVersion: 'reaction-replies-v1', ...overrides });
  const reply = doc(items(alice), 'reply-1');

  await allow('member creates reply to existing reaction', () => setDoc(reply, makeReply('reply-1')));
  const visibleReplies = await allow('group member lists thread using the production collection path', () => getDocs(items(bob)));
  assert.equal(visibleReplies.size, 1);
  const listedReply = visibleReplies.docs[0];
  const listedReplyData = listedReply.data();
  assert.equal(listedReply.id, 'reply-1');
  assert.equal(listedReplyData.replyId, listedReply.id);
  assert.equal(listedReplyData.reactionId, 'reaction-a');
  assert.equal(listedReplyData.comment, 'hello');
  assert.equal(listedReplyData.groupId, 'g1');
  assert.equal(listedReplyData.workId, 'work1');
  assert.equal(listedReplyData.scopeWorkId, 'work1');
  await allow('group member gets a reply document', () => getDoc(doc(items(bob), 'reply-1')));
  await deny('anonymous cannot read thread', () => getDocs(items(anon)));
  await deny('anonymous cannot get reply document', () => getDoc(doc(items(anon), 'reply-1')));
  await deny('nonmember cannot read thread', () => getDocs(items(outsider)));
  await deny('nonmember cannot create reply', () => setDoc(doc(items(outsider), 'outsider-reply'), makeReply('outsider-reply', { userId: 'outsider' })));
  await deny('user cannot spoof another user ID', () => setDoc(doc(items(alice), 'spoofed'), makeReply('spoofed', { userId: 'bob' })));
  await deny('reply cannot spoof another work scope', () => setDoc(doc(items(alice), 'wrong-work'), makeReply('wrong-work', { workId: 'work2' })));
  await deny('reply cannot target missing reaction', () => setDoc(doc(items(alice, 'g1', 'work1', 'missing'), 'missing-target'), makeReply('missing-target', { reactionId: 'missing' })));
  await deny('reply cannot be whitespace only', () => setDoc(doc(items(alice), 'blank'), makeReply('blank', { comment: '   ' })));
  await deny('reply cannot be changed after creation', () => setDoc(reply, { ...makeReply('reply-1'), comment: 'changed' }));
  await deny('another participant cannot delete reply', () => deleteDoc(doc(items(bob), 'reply-1')));
  await allow('reply thread is unique per reaction ID', () => setDoc(doc(items(alice, 'g1', 'work1', 'reaction-b'), 'reply-2'), { ...makeReply('reply-2'), reactionId: 'reaction-b' }));
  const legacyItems = items(alice, 'g1', 'legacyStory', 'legacy-reaction');
  await allow('legacy reaction without workId can receive reply in its story scope', () => setDoc(doc(legacyItems, 'legacy-reply'), {
    ...makeReply('legacy-reply', { reactionId: 'legacy-reaction', workId: 'preset_legacyStory', scopeWorkId: 'legacyStory' }),
  }));
  await deny('legacy reaction cannot be labeled as another work', () => setDoc(doc(legacyItems, 'legacy-spoof'), {
    ...makeReply('legacy-spoof', { reactionId: 'legacy-reaction', workId: 'work2', scopeWorkId: 'legacyStory' }),
  }));
  await deny('author cannot physically delete own reply', () => deleteDoc(reply));
  await allow('author can logically delete own reply with private archive', () => runTransaction(alice, async transaction => {
    const target = doc(items(alice), 'reply-1');
    const snapshot = await transaction.get(target);
    const originalData = snapshot.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    transaction.set(archive, {
      archiveId: archive.id, targetType: 'reply', targetId: 'reply-1', replyId: 'reply-1',
      reactionId: 'reaction-a', groupId: 'g1', scopeWorkId: 'work1', workId: 'work1',
      originalAuthorId: 'alice', deletedBy: 'alice', deletedAt, deletionKind: 'reply',
      actorType: 'author', originalData,
    });
    transaction.update(target, {
      comment: '', isDeleted: true, deletedAt, deletedBy: 'alice', deletionKind: 'reply',
      deletionActorType: 'author', moderationArchiveId: archive.id,
    });
  }));
  const tombstone = await getDoc(reply);
  assert.equal(tombstone.data().comment, '');
  assert.equal(tombstone.data().isDeleted, true);
  await deny('anonymous cannot create reply', () => setDoc(doc(items(anon), 'anonymous'), makeReply('anonymous')));

  console.log(`ALL ${checks} reply-rule checks passed on ${project} Firestore emulator only.`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const app of apps) { await terminate(require('firebase/firestore').getFirestore(app)); await deleteApp(app); }
});
