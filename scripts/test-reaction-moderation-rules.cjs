/* Emulator-only moderation rules checks. Refuses every non-demo project ID. */
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase/app');
const { connectFirestoreEmulator, collection, doc, getDoc, getDocs, query, where, runTransaction, setDoc, updateDoc, deleteDoc, terminate } = require('firebase/firestore');

const project = process.env.GCLOUD_PROJECT || 'demo-reta-moderation';
if (!project.startsWith('demo-')) throw new Error('Refusing to run moderation rules test outside a demo- project.');
const host = '127.0.0.1';
const port = Number(process.env.FIRESTORE_EMULATOR_PORT || 8787);
const base = `http://${host}:${port}/v1/projects/${project}/databases/(default)/documents`;
const apps = [];
let checks = 0;
function client(uid, retaAdminClaim) {
  const app = initializeApp({ projectId: project, apiKey: 'demo-only' }, `moderation-${uid || 'anonymous'}-${retaAdminClaim === true ? 'admin' : retaAdminClaim === false ? 'false-claim' : 'member'}`);
  apps.push(app);
  const db = require('firebase/firestore').getFirestore(app);
  const mockUserToken = uid ? { sub: uid, user_id: uid, ...(retaAdminClaim === undefined ? {} : { retaAdmin: retaAdminClaim }) } : undefined;
  connectFirestoreEmulator(db, host, port, mockUserToken ? { mockUserToken } : undefined);
  return db;
}
function value(data) {
  if (typeof data === 'string') return { stringValue: data };
  if (typeof data === 'number') return { integerValue: String(data) };
  if (typeof data === 'boolean') return { booleanValue: data };
  if (Array.isArray(data)) return { arrayValue: { values: data.map(value) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(data).map(([key, item]) => [key, value(item)])) } };
}
async function seed(path, data) {
  const response = await fetch(`${base}/${path}`, { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify(value(data).mapValue) });
  assert(response.ok, `seed ${path}: ${await response.text()}`);
}
async function allow(label, operation) { const result = await operation(); checks++; console.log(`PASS ${label}`); return result; }
async function deny(label, operation) { await assert.rejects(operation, error => error.code === 'permission-denied', label); checks++; console.log(`PASS ${label}`); }
function reaction(groupId, participantId, comment = 'test comment') { return { groupId, workId: 'book-1', storyKey: 'book-1', workTitle: 'Test', paragraphIndex: 7, participantId, userId: participantId, participantName: participantId, emoji: '❤️', comment, createdAt: Date.now(), sessionId: `session-${participantId}` }; }
function archiveBase(id, targetType, targetId, authorId, originalData, deletionKind, actorType, extra = {}) {
  return { archiveId: id, targetType, targetId, groupId: 'g1', workId: 'book-1', originalAuthorId: authorId, deletedBy: actorType === 'administrator' ? 'researcher' : authorId, deletedAt: Date.now(), deletionKind, actorType, originalData, ...extra };
}

(async () => {
  const alice = client('alice');
  const bob = client('bob');
  const outsider = client('outsider');
  const admin = client('researcher', true);
  const falseClaim = client('bob', false);
  const anon = client(null);
  const now = Date.now();
  await seed('groups/g1', { name: 'Test', code: 'ABC123', createdBy: 'alice', createdAt: now, memberIds: ['alice', 'bob'], memberLastSeen: { alice: now, bob: now } });
  await seed('usernames/Alice', { username: 'Alice', uid: 'alice' });
  await seed('reactions/alice-comment', reaction('g1', 'alice', 'comment text'));
  await seed('reactions/alice-full', reaction('g1', 'alice', 'own reaction text'));
  await seed('reactions/bob-reaction', reaction('g1', 'bob', 'remove with reaction'));
  await seed('reactions/bob-reply-target', reaction('g1', 'bob', 'reply parent'));
  await seed('reactions/alice-archive-forgery', reaction('g1', 'alice', 'archive integrity test'));
  // Legacy experimental reactions may have userId but no participantId/workId.
  await seed('reactions/legacy-bob', { groupId: 'g1', storyKey: 'legacy-story', paragraphIndex: 3, userId: 'bob', username: 'Bob', emoji: '💡', comment: 'legacy comment', createdAt: now });
  await seed('readingSessions/session-alice', { userId: 'alice', username: 'Alice', groupId: 'g1', startedAt: now });
  await seed('readingEvents/event-alice', { userId: 'alice', sessionId: 'session-alice', type: 'reaction', reactionId: 'alice-comment', reactionComment: 'comment text', groupId: 'g1' });
  const parentReplies = collection(alice, 'reactionReplies/g1/works/book-1/reactions/bob-reaction/items');
  await setDoc(doc(parentReplies, 'parent-reply'), {
    replyId: 'parent-reply', reactionId: 'bob-reaction', groupId: 'g1', workId: 'book-1',
    scopeWorkId: 'book-1', userId: 'alice', userName: 'Alice', comment: 'reply to target',
    createdAt: now, sessionId: 'session-alice', featureVersion: 'reaction-replies-v1',
  });

  await allow('group member queries visible reactions', () => getDocs(query(collection(alice, 'reactions'), where('groupId', '==', 'g1'))));
  await deny('anonymous cannot read reactions', () => getDocs(query(collection(anon, 'reactions'), where('groupId', '==', 'g1'))));
  await deny('nonmember cannot read group reactions', () => getDocs(query(collection(outsider, 'reactions'), where('groupId', '==', 'g1'))));

  await allow('author logically deletes comment while preserving emoji', async () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactions/alice-comment');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, archiveBase(archive.id, 'reaction_comment', target.id, 'alice', original, 'comment', 'author'));
    tx.update(target, { comment: '', commentDeleted: true, commentDeletedAt: deletedAt, commentDeletedBy: 'alice', commentDeletionArchiveId: archive.id, commentDeletionActorType: 'author' });
  }));
  const preserved = (await getDoc(doc(alice, 'reactions/alice-comment'))).data();
  assert.equal(preserved.emoji, '❤️');
  assert.equal(preserved.comment, '');
  assert.equal(preserved.commentDeleted, true);
  await allow('author removes own reaction while retaining a research tombstone', async () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactions/alice-full');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, archiveBase(archive.id, 'reaction', target.id, 'alice', original, 'reaction', 'author'));
    tx.update(target, { emoji: '', comment: '', commentDeleted: true, isDeleted: true, deletedAt, deletedBy: 'alice', deletionKind: 'reaction', deletionActorType: 'author', moderationArchiveId: archive.id });
  }));
  assert.equal((await getDoc(doc(alice, 'reactions/alice-full'))).data().isDeleted, true);
  const commentArchiveId = await allow('admin reads isolated original archive', async () => {
    const snap = await getDocs(collection(admin, 'moderationArchives'));
    // Two successful logical deletions above each create one isolated archive:
    // comment-only deletion and full reaction deletion.
    assert.equal(snap.size, 2);
    const archivesByTarget = new Map(snap.docs.map(item => [item.data().targetId, item.data()]));
    assert.equal(archivesByTarget.get('alice-comment').deletionKind, 'comment');
    assert.equal(archivesByTarget.get('alice-comment').originalData.comment, 'comment text');
    assert.equal(archivesByTarget.get('alice-full').deletionKind, 'reaction');
    assert.equal(archivesByTarget.get('alice-full').originalData.comment, 'own reaction text');
    return archivesByTarget.get('alice-comment').archiveId;
  });
  await deny('participant cannot read isolated archive', () => getDocs(collection(alice, 'moderationArchives')));
  await deny('false retaAdmin claim cannot read isolated archive', () => getDocs(collection(falseClaim, 'moderationArchives')));
  await deny('anonymous user cannot read isolated archive', () => getDocs(collection(anon, 'moderationArchives')));
  await deny('participant cannot directly get deleted original comment', () => getDoc(doc(alice, `moderationArchives/${commentArchiveId}`)));
  await deny('author cannot forge originalAuthorId in an archive', () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactions/alice-archive-forgery');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, {
      ...archiveBase(archive.id, 'reaction_comment', target.id, 'alice', original, 'comment', 'author'),
      originalAuthorId: 'forged-author',
    });
    tx.update(target, {
      comment: '', commentDeleted: true, commentDeletedAt: deletedAt, commentDeletedBy: 'alice',
      commentDeletionArchiveId: archive.id, commentDeletionActorType: 'author',
    });
  }));
  await deny('author cannot forge archive targetId', () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactions/alice-archive-forgery');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, archiveBase(archive.id, 'reaction_comment', 'forged-target', 'alice', original, 'comment', 'author'));
    tx.update(target, {
      comment: '', commentDeleted: true, commentDeletedAt: deletedAt, commentDeletedBy: 'alice',
      commentDeletionArchiveId: archive.id, commentDeletionActorType: 'author',
    });
  }));
  await allow('legacy userId-only reaction owner can delete own comment', async () => runTransaction(bob, async tx => {
    const target = doc(bob, 'reactions/legacy-bob');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(bob, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, {
      ...archiveBase(archive.id, 'reaction_comment', target.id, 'bob', original, 'comment', 'author'),
      workId: 'preset_legacy-story',
    });
    tx.update(target, {
      comment: '', commentDeleted: true, commentDeletedAt: deletedAt, commentDeletedBy: 'bob',
      commentDeletionArchiveId: archive.id, commentDeletionActorType: 'author',
    });
  }));
  const legacyReactionAfterDeletion = (await getDoc(doc(bob, 'reactions/legacy-bob'))).data();
  assert.equal(legacyReactionAfterDeletion.comment, '');
  assert.equal(legacyReactionAfterDeletion.emoji, '💡');
  await deny('group member cannot self-assert administrator in an archive', () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactions/bob-reaction');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, { ...archiveBase(archive.id, 'reaction', target.id, 'bob', original, 'reaction', 'administrator'), deletedBy: 'alice' });
    tx.update(target, { emoji: '', comment: '', commentDeleted: true, isDeleted: true, deletedAt, deletedBy: 'alice', deletionKind: 'reaction', deletionActorType: 'administrator', moderationArchiveId: archive.id });
  }));
  await allow('group query returns scrubbed tombstones for client-side display filtering', async () => {
    const participantReactionDocs = await getDocs(query(collection(alice, 'reactions'), where('groupId', '==', 'g1')));
    const participantReactionData = new Map(participantReactionDocs.docs.map(item => [item.id, item.data()]));
    assert.equal(participantReactionData.get('alice-comment').comment, '');
    assert.equal(participantReactionData.get('alice-comment').emoji, '❤️', 'comment-only deletion preserves the reaction');
    assert.equal(participantReactionData.get('alice-full').comment, '');
    assert.equal(participantReactionData.get('alice-full').emoji, '');
    assert.equal(participantReactionData.get('alice-full').isDeleted, true, 'full deletion leaves only a content-free tombstone');
    return participantReactionDocs;
  });
  await deny('nonmember cannot create archive or delete another reaction', () => runTransaction(outsider, async tx => {
    const target = doc(outsider, 'reactions/bob-reaction');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(outsider, 'moderationArchives'));
    tx.set(archive, archiveBase(archive.id, 'reaction', target.id, 'bob', original, 'reaction', 'administrator'));
    tx.update(target, { emoji: '', comment: '', commentDeleted: true, isDeleted: true, deletedAt: Date.now(), deletedBy: 'outsider', deletionKind: 'reaction', deletionActorType: 'administrator', moderationArchiveId: archive.id });
  }));

  await allow('admin logically removes another participant reaction', async () => runTransaction(admin, async tx => {
    const target = doc(admin, 'reactions/bob-reaction');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(admin, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, archiveBase(archive.id, 'reaction', target.id, 'bob', original, 'reaction', 'administrator'));
    tx.update(target, { emoji: '', comment: '', commentDeleted: true, isDeleted: true, deletedAt, deletedBy: 'researcher', deletionKind: 'reaction', deletionActorType: 'administrator', moderationArchiveId: archive.id });
  }));
  assert.equal((await getDoc(doc(bob, 'reactions/bob-reaction'))).data().isDeleted, true);
  await deny('thread under deleted parent is inaccessible to group members', () => getDocs(collection(bob, 'reactionReplies/g1/works/book-1/reactions/bob-reaction/items')));
  await allow('researcher can inspect the preserved thread under a deleted parent', async () => {
    const hiddenParentReplies = await getDocs(collection(admin, 'reactionReplies/g1/works/book-1/reactions/bob-reaction/items'));
    assert.equal(hiddenParentReplies.docs[0].data().comment, 'reply to target');
  });
  await deny('ordinary user cannot physically delete a reaction', () => deleteDoc(doc(alice, 'reactions/alice-comment')));

  const replies = collection(alice, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items');
  const reply = { replyId: 'reply-a', reactionId: 'bob-reply-target', groupId: 'g1', workId: 'book-1', scopeWorkId: 'book-1', userId: 'alice', userName: 'Alice', comment: 'reply text', createdAt: now, sessionId: 'session-alice', featureVersion: 'reaction-replies-v1' };
  await allow('member creates reply with session association', () => setDoc(doc(replies, 'reply-a'), reply));
  await allow('member gets own reply with no retaAdmin claim', async () => {
    const snapshot = await getDoc(doc(alice, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items/reply-a'));
    assert.equal(snapshot.data().comment, 'reply text');
  });
  await allow('another group member lists reply thread with false retaAdmin claim', async () => {
    const snapshot = await getDocs(collection(falseClaim, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items'));
    assert.equal(snapshot.size, 1);
    assert.equal(snapshot.docs[0].data().replyId, 'reply-a');
  });
  await allow('author logically deletes own reply with private archive', async () => runTransaction(alice, async tx => {
    const target = doc(alice, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items/reply-a');
    const snap = await tx.get(target);
    const original = snap.data();
    const archive = doc(collection(alice, 'moderationArchives'));
    const deletedAt = Date.now();
    tx.set(archive, archiveBase(archive.id, 'reply', 'reply-a', 'alice', original, 'reply', 'author', { scopeWorkId: 'book-1', reactionId: 'bob-reply-target', replyId: 'reply-a' }));
    tx.update(target, { comment: '', isDeleted: true, deletedAt, deletedBy: 'alice', deletionKind: 'reply', deletionActorType: 'author', moderationArchiveId: archive.id });
  }));
  const replySnap = await getDoc(doc(bob, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items/reply-a'));
  assert.equal(replySnap.data().comment, '');
  assert.equal(replySnap.data().isDeleted, true);
  const visibleReplies = (await getDocs(collection(bob, 'reactionReplies/g1/works/book-1/reactions/bob-reply-target/items'))).docs.filter(item => item.data().isDeleted !== true);
  assert.equal(visibleReplies.length, 0);
  await deny('anonymous cannot write reading events', () => setDoc(doc(anon, 'readingEvents/anon'), { userId: 'anon' }));
  await deny('participant cannot read researcher event log collection', () => getDocs(collection(alice, 'readingEvents')));
  await deny('participant cannot directly get event logs', () => getDoc(doc(alice, 'readingEvents/event-alice')));
  await allow('participant records own reading event', () => setDoc(doc(alice, 'readingEvents/participant-created'), { userId: 'alice', sessionId: 'session-alice', type: 'position', paragraphIndex: 2 }));
  await allow('participant updates own deterministic reading event', () => setDoc(doc(alice, 'readingEvents/participant-created'), { userId: 'alice', sessionId: 'session-alice', type: 'position', paragraphIndex: 3 }, { merge: true }));
  await allow('researcher can read event log collection', () => getDocs(collection(admin, 'readingEvents')));
  await allow('participant can read own session', () => getDoc(doc(alice, 'readingSessions/session-alice')));
  await allow('participant creates own reading session', () => setDoc(doc(alice, 'readingSessions/session-owned'), { id: 'session-owned', userId: 'alice', startedAt: now, lastSeenAt: now }));
  await allow('participant transaction-reads and updates own session', () => runTransaction(alice, async tx => {
    const target = doc(alice, 'readingSessions/session-owned');
    const snapshot = await tx.get(target);
    assert.equal(snapshot.data().userId, 'alice');
    tx.update(target, { lastSeenAt: now + 1 });
  }));
  await deny('participant cannot list research sessions', () => getDocs(collection(alice, 'readingSessions')));

  console.log(`ALL ${checks} moderation rule checks passed on ${project} Firestore emulator only.`);
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  for (const app of apps) { await terminate(require('firebase/firestore').getFirestore(app)); await deleteApp(app); }
});
