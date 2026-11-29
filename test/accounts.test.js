'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  displayName,
  normalizeToken,
  validateEmail,
  validateToken,
  addAccount,
  removeAccount,
  renewAccount,
  isExpired,
  TOKEN_LIFETIME_DAYS,
  TOKEN_LIFETIME_MS,
} = require('../src/accounts');

const GOOD_TOKEN = `sk-ant-oat01-${'a'.repeat(60)}`;
const WORK = { id: '1', email: 'w@example.com', label: 'Work' };
const PERSONAL = { id: '2', email: 'p@example.com', label: 'Personal' };

test('normalizeToken removes whitespace from a wrapped copy', () => {
  assert.equal(normalizeToken('  sk-ant-oat01-abc\r\n def \t'), 'sk-ant-oat01-abcdef');
  assert.equal(normalizeToken(undefined), '');
});

test('displayName is the email, ignoring a name an older version saved', () => {
  assert.equal(displayName({ id: '1', email: 'me@example.com' }), 'me@example.com');
  assert.equal(displayName(WORK), 'w@example.com');
});

test('validateEmail accepts a new address and rejects empty, malformed or saved ones', () => {
  const saved = [{ id: '1', email: 'me@example.com' }, WORK];
  assert.equal(validateEmail(' you@example.com ', saved), undefined);
  assert.match(validateEmail('  ', saved), /Enter the email/);
  assert.match(validateEmail(undefined, saved), /Enter the email/);
  for (const bad of ['me', 'me@', 'me@example', 'a b@example.com', `${'x'.repeat(250)}@example.com`]) {
    assert.match(validateEmail(bad, saved), /not an email address/, bad);
  }
  assert.match(validateEmail('ME@Example.com', saved), /already in the account list/);
});

test('validateToken accepts a login token', () => {
  assert.equal(validateToken(GOOD_TOKEN), undefined);
});

test('validateToken explains what is wrong with other input', () => {
  assert.match(validateToken(''), /Paste the token/);
  assert.match(validateToken(`sk-ant-api03-${'a'.repeat(60)}`), /API key/);
  assert.match(validateToken('hello-world'.repeat(5)), /starts with sk-ant-oat/);
  assert.match(validateToken('sk-ant-oat01-short'), /cut off/);
});

test('addAccount and removeAccount return new lists', () => {
  const before = [WORK];
  const added = addAccount(before, PERSONAL);
  assert.equal(added.length, 2);
  assert.equal(before.length, 1, 'input is not mutated');
  assert.deepEqual(removeAccount(added, '1'), [PERSONAL]);
  assert.deepEqual(removeAccount(added, 'missing'), added);
});

test('isExpired is true from exactly 30 days after addedAt, and never without addedAt', () => {
  const addedAt = 1_000_000;
  assert.equal(TOKEN_LIFETIME_DAYS, 30);
  assert.equal(TOKEN_LIFETIME_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(isExpired({ ...WORK, addedAt }, addedAt + TOKEN_LIFETIME_MS - 1), false);
  assert.equal(isExpired({ ...WORK, addedAt }, addedAt + TOKEN_LIFETIME_MS), true);
  assert.equal(isExpired({ ...WORK, addedAt }, addedAt + TOKEN_LIFETIME_MS + 1), true);
  assert.equal(isExpired(WORK, Number.MAX_SAFE_INTEGER), false);
});

test('renewAccount sets addedAt on the matching account only and returns a new list', () => {
  const before = [{ ...WORK, addedAt: 1 }, { ...PERSONAL, addedAt: 2 }];
  const after = renewAccount(before, '1', 99);
  assert.deepEqual(after, [{ ...WORK, addedAt: 99 }, { ...PERSONAL, addedAt: 2 }]);
  assert.equal(before[0].addedAt, 1, 'input is not mutated');
  assert.deepEqual(renewAccount(before, 'missing', 99), before);
});
