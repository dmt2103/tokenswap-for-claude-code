'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  displayName,
  normalizeToken,
  validateEmail,
  validateLabel,
  validateToken,
  addAccount,
  removeAccount,
  renameAccount,
} = require('../src/accounts');

const GOOD_TOKEN = `sk-ant-oat01-${'a'.repeat(60)}`;
const WORK = { id: '1', email: 'w@example.com', label: 'Work' };
const PERSONAL = { id: '2', email: 'p@example.com', label: 'Personal' };

test('normalizeToken removes whitespace from a wrapped copy', () => {
  assert.equal(normalizeToken('  sk-ant-oat01-abc\r\n def \t'), 'sk-ant-oat01-abcdef');
  assert.equal(normalizeToken(undefined), '');
});

test('validateLabel accepts a new or empty name and rejects long or taken ones', () => {
  assert.equal(validateLabel('Personal', [WORK]), undefined);
  assert.equal(validateLabel('', [WORK]), undefined);
  assert.equal(validateLabel('   ', [WORK]), undefined);
  assert.equal(validateLabel(undefined, []), undefined);
  assert.match(validateLabel('x'.repeat(41), []), /40 characters/);
  assert.match(validateLabel(' work ', [WORK]), /already exists/);
});

test('validateLabel lets an account being renamed keep or recase its own name only', () => {
  assert.equal(validateLabel('WORK', [WORK, PERSONAL], '1'), undefined);
  assert.match(validateLabel('personal', [WORK, PERSONAL], '1'), /already exists/);
});

test('displayName shows "name (email)", else the email, else the name alone', () => {
  assert.equal(displayName(WORK), 'Work (w@example.com)');
  assert.equal(displayName({ id: '1', email: 'me@example.com' }), 'me@example.com');
  assert.equal(displayName({ id: 'default', label: 'Personal' }), 'Personal');
  assert.equal(displayName({ id: 'default' }), '');
  assert.equal(displayName({ id: '1', email: 'me@example.com', label: 'ME@example.com' }), 'me@example.com');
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

test('renameAccount changes only the matching account and returns a new list', () => {
  const before = [WORK, PERSONAL];
  const after = renameAccount(before, '1', 'Office');
  assert.deepEqual(after, [{ ...WORK, label: 'Office' }, PERSONAL]);
  assert.equal(before[0].label, 'Work', 'input is not mutated');
  assert.deepEqual(renameAccount(before, 'missing', 'X'), before);
});

test('renameAccount with an empty name drops the name and keeps the email', () => {
  const before = [{ id: '1', email: 'w@example.com', label: 'Work' }];
  assert.deepEqual(renameAccount(before, '1', ''), [{ id: '1', email: 'w@example.com' }]);
  assert.deepEqual(renameAccount([{ id: '1', email: 'w@example.com' }], '1', 'Office'), [
    { id: '1', email: 'w@example.com', label: 'Office' },
  ]);
});
