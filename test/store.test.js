'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AccountStore, DEFAULT_ID, DEFAULT_LABEL } = require('../src/store');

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

  const account = await store.add('w@example.com', 'tok-work');

  assert.deepEqual(store.list(), [{ id: account.id, email: 'w@example.com' }]);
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

test('rename sets and clears the name and keeps the id, email and token', async () => {
  const store = new AccountStore(fakeGlobalState(), fakeSecrets());
  const work = await store.add('w@example.com', 'tok-work');

  await store.rename(work.id, 'Office');
  assert.deepEqual(store.list(), [{ id: work.id, email: 'w@example.com', label: 'Office' }]);

  await store.rename(work.id, '');
  assert.deepEqual(store.list(), [{ id: work.id, email: 'w@example.com' }]);
  assert.equal(await store.token(work.id), 'tok-work');
});

test('the default login has a name that can be renamed and is listed by named()', async () => {
  const store = new AccountStore(fakeGlobalState(), fakeSecrets());
  const work = await store.add('w@example.com', 'tok-work');
  assert.equal(store.defaultLabel(), DEFAULT_LABEL);

  await store.rename(DEFAULT_ID, 'Personal');

  assert.equal(store.defaultLabel(), 'Personal');
  assert.deepEqual(store.list(), [work], 'saved accounts are untouched');
  assert.deepEqual(store.named(), [work, { id: DEFAULT_ID, label: 'Personal' }]);
});

test('the default login is named by its email, with a name of its own in front', async () => {
  const store = new AccountStore(fakeGlobalState(), fakeSecrets());
  store.setLoginEmail('me@example.com');
  assert.equal(store.defaultLabel(), 'me@example.com');

  await store.rename(DEFAULT_ID, 'Personal');
  assert.equal(store.defaultLabel(), 'Personal (me@example.com)');
  assert.deepEqual(store.defaultAccount(), { id: DEFAULT_ID, email: 'me@example.com', label: 'Personal' });

  await store.rename(DEFAULT_ID, '');
  assert.equal(store.defaultLabel(), 'me@example.com');

  store.setLoginEmail(undefined);
  assert.equal(store.defaultLabel(), DEFAULT_LABEL);
});

test('defaultLabel falls back when the saved name is blank or corrupted', () => {
  for (const saved of ['', '   ', 42]) {
    const store = new AccountStore(fakeGlobalState({ 'claudeAccounts.defaultLabel': saved }), fakeSecrets());
    assert.equal(store.defaultLabel(), DEFAULT_LABEL);
  }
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
        { id: 'e', email: 'e@example.com', label: 7 },
        { id: 'a', label: 'A' },
        { id: 'c', email: 'c@example.com' },
      ],
    }),
    fakeSecrets(),
  );
  assert.deepEqual(mixed.list(), [{ id: 'c', email: 'c@example.com' }], 'an account needs an email');
});
