'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AccountStore, DEFAULT_LABEL } = require('../src/store');

// In-memory stand-ins for vscode's Memento and SecretStorage.
function fakeGlobalState(initial = {}) {
  const data = { ...initial };
  return {
    get: (key, fallback) => (key in data ? data[key] : fallback),
    update: async (key, value) => {
      data[key] = value;
    },
  };
}

function fakeSecrets() {
  const data = new Map();
  return {
    data,
    get: async (key) => data.get(key),
    store: async (key, value) => {
      data.set(key, value);
    },
    delete: async (key) => {
      data.delete(key);
    },
  };
}

test('add saves the email in globalState and the token only in secrets', async () => {
  const state = fakeGlobalState();
  const secrets = fakeSecrets();
  const store = new AccountStore(state, secrets);

  const account = await store.add('w@example.com', 'tok-work', 1000);

  assert.deepEqual(store.list(), [{ id: account.id, email: 'w@example.com', addedAt: 1000 }]);
  assert.equal(await store.token(account.id), 'tok-work');
  assert.ok(!JSON.stringify(store.list()).includes('tok-work'), 'token is not in globalState');
});

test('findByToken matches the saved account and nothing for unknown or empty tokens', async () => {
  const store = new AccountStore(fakeGlobalState(), fakeSecrets());
  const work = await store.add('w@example.com', 'tok-work');
  await store.add('p@example.com', 'tok-personal');

  assert.deepEqual(await store.findByToken('tok-work'), work);
  assert.equal(await store.findByToken('tok-other'), undefined);
  assert.equal(await store.findByToken(undefined), undefined);
});

test('remove deletes both the name and the token', async () => {
  const secrets = fakeSecrets();
  const store = new AccountStore(fakeGlobalState(), secrets);
  const work = await store.add('w@example.com', 'tok-work');

  await store.remove(work.id);

  assert.deepEqual(store.list(), []);
  assert.equal(secrets.data.size, 0);
});

test('the /login account is named by its email, else Default login, and named() lists its email', async () => {
  const store = new AccountStore(fakeGlobalState({ 'claudeAccounts.defaultLabel': 'Personal' }), fakeSecrets());
  const work = await store.add('w@example.com', 'tok-work');
  assert.equal(store.defaultLabel(), DEFAULT_LABEL, 'a name an older version saved is ignored');

  store.setLoginEmail('me@example.com');
  assert.equal(store.defaultLabel(), 'me@example.com');
  assert.deepEqual(store.named().map((a) => a.email), ['w@example.com', 'me@example.com']);

  store.setLoginEmail(undefined);
  assert.equal(store.defaultLabel(), DEFAULT_LABEL);
  assert.deepEqual(store.list(), [work], 'saved accounts are untouched');
});

test('an account an older version saved with a name of its own is still listed', () => {
  const old = { id: 'o', email: 'o@example.com', label: 'Office', addedAt: 1 };
  const store = new AccountStore(fakeGlobalState({ 'claudeAccounts.accounts': [old] }), fakeSecrets());
  assert.deepEqual(store.list(), [old]);
});

test('list ignores corrupted saved data', () => {
  const broken = new AccountStore(fakeGlobalState({ 'claudeAccounts.accounts': 'oops' }), fakeSecrets());
  assert.deepEqual(broken.list(), []);
  const mixed = new AccountStore(
    fakeGlobalState({
      'claudeAccounts.accounts': [
        null,
        { id: 1 },
        { id: 'b' },
        { id: 'd', label: 'D', email: 5 },
        { id: 'f', email: 'f@example.com', addedAt: 'yesterday' },
        { id: 'g', email: 'g@example.com', addedAt: NaN },
        { id: 'a', label: 'A' },
        { id: 'c', email: 'c@example.com' },
      ],
    }),
    fakeSecrets(),
  );
  assert.deepEqual(mixed.list(), [{ id: 'c', email: 'c@example.com' }], 'an account needs an email');
});

test('stampUndated gives only accounts without addedAt the time, and writes only on a change', async () => {
  const old = { id: 'old', email: 'o@example.com', label: 'Old' };
  const kept = { id: 'kept', email: 'k@example.com', addedAt: 5 };
  const writes = [];
  const state = fakeGlobalState({ 'claudeAccounts.accounts': [old, kept] });
  const update = state.update;
  state.update = async (key, value) => {
    writes.push(key);
    await update(key, value);
  };
  const store = new AccountStore(state, fakeSecrets());

  await store.stampUndated(777);
  assert.deepEqual(store.list(), [{ ...old, addedAt: 777 }, kept]);
  assert.equal(writes.length, 1);

  await store.stampUndated(999);
  assert.deepEqual(store.list(), [{ ...old, addedAt: 777 }, kept], 'a stamped account keeps its time');
  assert.equal(writes.length, 1, 'nothing changed, nothing written');
});

test('renew stores the new token and the new time and keeps the other fields', async () => {
  const store = new AccountStore(fakeGlobalState(), fakeSecrets());
  const work = await store.add('w@example.com', 'tok-old', 1000);
  const other = await store.add('p@example.com', 'tok-other', 1000);

  await store.renew(work.id, 'tok-new', 5000);

  assert.deepEqual(store.list(), [{ id: work.id, email: 'w@example.com', addedAt: 5000 }, other]);
  assert.equal(await store.token(work.id), 'tok-new');
  assert.equal(await store.token(other.id), 'tok-other');
});
