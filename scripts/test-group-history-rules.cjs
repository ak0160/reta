/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { initializeApp, deleteApp } = require('firebase/app');
const {
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  collection,
  setDoc,
  updateDoc,
  terminate,
} = require('firebase/firestore');

const project = 'demo-reta-sharing';
const host = '127.0.0.1';
const port = 8787;
const base = `http://${host}:${port}/v1/projects/${project}/databases/(default)/documents`;
const apps = [];
let checks = 0;

function client(uid, appName = uid || 'anonymous') {
  const app = initializeApp({ projectId: project, apiKey: 'demo-only' }, `history-${appName}`);
  apps.push(app);
  const db = require('firebase/firestore').getFirestore(app);
  connectFirestoreEmulator(db, host, port, uid ? { mockUserToken: { sub: uid, user_id: uid } } : undefined);
  return db;
}

function firestoreValue(data) {
  if (data === null) return { nullValue: null };
  if (typeof data === 'string') return { stringValue: data };
  if (typeof data === 'number') return { integerValue: String(data) };
  if (typeof data === 'boolean') return { booleanValue: data };
  if (Array.isArray(data)) return { arrayValue: { values: data.map(firestoreValue) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, firestoreValue(value)])) } };
}

async function seed(path, data) {
  const response = await fetch(`${base}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify(firestoreValue(data).mapValue),
  });
  assert(response.ok, `emulator seed ${path} failed: ${await response.text()}`);
}

async function allow(label, operation) {
  const result = await operation();
  checks += 1;
  console.log(`PASS ${label}`);
  return result;
}

async function deny(label, operation) {
  await assert.rejects(operation, error => error.code === 'permission-denied', label);
  checks += 1;
  console.log(`PASS ${label}`);
}

const historyRef = (db, uid, groupId) => doc(db, 'groupMembershipHistory', uid, 'groups', groupId);
const groupRef = (db, groupId) => doc(db, 'groups', groupId);
const validHistory = (groupId, name, code, createdAt, lastJoinedAt = Date.now()) => ({
  groupId, name, code, createdAt, lastJoinedAt,
});

(async () => {
  const alice = client('alice');
  const bob = client('bob');
  const outsider = client('outsider');
  const anonymous = client(null);
  const now = Date.now();

  await seed('groupSharingAccess/config', { enabled: true });
  await seed('groups/empty-group', {
    name: '空グループ', code: 'EMPTY1', createdBy: 'alice', createdAt: now,
    memberIds: [], memberLastSeen: {},
  });
  await seed('groupInvites/EMPTY1', { groupId: 'empty-group' });
  await seed('groups/full-group', {
    name: '満員グループ', code: 'FULL23', createdBy: 'alice', createdAt: now,
    memberIds: ['alice', 'bob', 'charlie'],
    memberLastSeen: { alice: now, bob: now, charlie: now },
  });
  await seed('groupInvites/FULL23', { groupId: 'full-group' });

  await deny('unauthenticated history read denied', () => getDocFromServer(historyRef(anonymous, 'alice', 'empty-group')));
  await deny('unauthenticated history create denied', () => setDoc(historyRef(anonymous, 'alice', 'empty-group'), validHistory('empty-group', '空グループ', 'EMPTY1', now)));
  await deny('unauthenticated history update denied', () => updateDoc(historyRef(anonymous, 'alice', 'empty-group'), { lastJoinedAt: Date.now() }));
  await deny('unauthenticated history delete denied', () => deleteDoc(historyRef(anonymous, 'alice', 'empty-group')));
  await deny('another user cannot list Alice history', () => getDocs(collection(bob, 'groupMembershipHistory', 'alice', 'groups')));
  await deny('another user cannot read Alice history', () => getDocFromServer(historyRef(bob, 'alice', 'empty-group')));
  await deny('another user cannot delete Alice history', () => deleteDoc(historyRef(bob, 'alice', 'empty-group')));
  await deny('nonmember cannot create own history', () => setDoc(historyRef(outsider, 'outsider', 'empty-group'), validHistory('empty-group', '空グループ', 'EMPTY1', now)));

  // The invitation proof permits lookup; group membership is still changed through the rules.
  await allow('Alice creates own join proof for empty group', () => setDoc(doc(alice, 'groupJoinAccess', 'alice', 'groups', 'empty-group'), { code: 'EMPTY1' }));
  await allow('Alice rejoins a group with zero members', () => updateDoc(groupRef(alice, 'empty-group'), {
    memberIds: ['alice'], memberLastSeen: { alice: Date.now() },
  }));
  const initialHistory = validHistory('empty-group', '空グループ', 'EMPTY1', now);
  await allow('member creates matching history', () => setDoc(historyRef(alice, 'alice', 'empty-group'), initialHistory));
  assert.equal((await allow('owner fetches own history', () => getDocFromServer(historyRef(alice, 'alice', 'empty-group')))).data().code, 'EMPTY1');
  assert.equal((await allow('owner lists own history', () => getDocs(collection(alice, 'groupMembershipHistory', 'alice', 'groups')))).size, 1);
  await allow('member updates own last-joined time', () => updateDoc(historyRef(alice, 'alice', 'empty-group'), { lastJoinedAt: Date.now() }));
  await deny('other user cannot update Alice history', () => updateDoc(historyRef(bob, 'alice', 'empty-group'), { lastJoinedAt: Date.now() }));
  await deny('history must match the real group name', () => updateDoc(historyRef(alice, 'alice', 'empty-group'), { name: '偽の名前' }));
  await deny('history must match the real invite code', () => updateDoc(historyRef(alice, 'alice', 'empty-group'), { code: 'FAKE12' }));
  await deny('history must match the real creation time', () => updateDoc(historyRef(alice, 'alice', 'empty-group'), { createdAt: now + 1 }));

  await allow('Alice leaves without deleting the group', () => updateDoc(groupRef(alice, 'empty-group'), { memberIds: [], memberLastSeen: {} }));
  assert.equal((await allow('history remains readable after everyone leaves', () => getDocFromServer(historyRef(alice, 'alice', 'empty-group')))).exists(), true);
  await deny('former member cannot change history while outside group', () => updateDoc(historyRef(alice, 'alice', 'empty-group'), { lastJoinedAt: Date.now() }));
  await allow('owner can delete own history after leaving', () => deleteDoc(historyRef(alice, 'alice', 'empty-group')));
  assert.equal((await allow('group remains after history deletion', () => getDocFromServer(groupRef(alice, 'empty-group')))).exists(), true);

  await allow('Alice reuses invitation proof to rejoin after everyone left', () => updateDoc(groupRef(alice, 'empty-group'), {
    memberIds: ['alice'], memberLastSeen: { alice: Date.now() },
  }));
  await allow('history can be recreated after rejoin', () => setDoc(historyRef(alice, 'alice', 'empty-group'), validHistory('empty-group', '空グループ', 'EMPTY1', now)));

  // Seed an outsider-owned history record administratively to verify member gating on update.
  await seed('groupMembershipHistory/outsider/groups/empty-group', validHistory('empty-group', '空グループ', 'EMPTY1', now));
  await deny('nonmember cannot update an existing own history record', () => updateDoc(historyRef(outsider, 'outsider', 'empty-group'), { lastJoinedAt: Date.now() }));
  await allow('owner may delete own stale history despite not being a member', () => deleteDoc(historyRef(outsider, 'outsider', 'empty-group')));

  await allow('outsider creates own join proof for full group', () => setDoc(doc(outsider, 'groupJoinAccess', 'outsider', 'groups', 'full-group'), { code: 'FULL23' }));
  await deny('fourth active participant is rejected', () => updateDoc(groupRef(outsider, 'full-group'), {
    memberIds: ['alice', 'bob', 'charlie', 'outsider'],
    memberLastSeen: { alice: now, bob: now, charlie: now, outsider: Date.now() },
  }));
  await deny('nonmember cannot create history even with valid group metadata', () => setDoc(historyRef(outsider, 'outsider', 'full-group'), validHistory('full-group', '満員グループ', 'FULL23', now)));

  console.log(`ALL ${checks} group-history rule checks passed on ${project} Firestore emulator only.`);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  for (const app of apps) {
    try {
      await terminate(require('firebase/firestore').getFirestore(app));
      await deleteApp(app);
    } catch (error) {
      console.error('Emulator client cleanup failed', error);
    }
  }
});
