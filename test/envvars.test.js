'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TOKEN_VAR, readToken, withToken, withoutToken, overridingAuthVars } = require('../src/envvars');

const OTHER = { name: 'HTTPS_PROXY', value: 'http://proxy:8080' };

test('readToken returns undefined for a missing, empty or malformed setting', () => {
  assert.equal(readToken(undefined), undefined);
  assert.equal(readToken('not an array'), undefined);
  assert.equal(readToken([OTHER]), undefined);
  assert.equal(readToken([{ name: TOKEN_VAR, value: '' }]), undefined);
  assert.equal(readToken([null, { value: 'x' }]), undefined);
});

test('readToken finds the token whatever the case of its name', () => {
  assert.equal(readToken([OTHER, { name: TOKEN_VAR, value: 'tok' }]), 'tok');
  assert.equal(readToken([{ name: TOKEN_VAR.toLowerCase(), value: 'tok' }]), 'tok');
});

test('withToken keeps other variables and replaces an existing token', () => {
  const before = [OTHER, { name: TOKEN_VAR, value: 'old' }];
  const after = withToken(before, 'new');
  assert.deepEqual(after, [OTHER, { name: TOKEN_VAR, value: 'new' }]);
  assert.deepEqual(before, [OTHER, { name: TOKEN_VAR, value: 'old' }], 'input is not mutated');
});

test('withToken rejects an empty token', () => {
  assert.throws(() => withToken([], ''), TypeError);
  assert.throws(() => withToken([], undefined), TypeError);
});

test('withoutToken drops only the token, including differently cased copies', () => {
  const list = [OTHER, { name: TOKEN_VAR, value: 'a' }, { name: 'claude_code_oauth_token', value: 'b' }];
  assert.deepEqual(withoutToken(list), [OTHER]);
  assert.deepEqual(withoutToken(undefined), []);
});

test('overridingAuthVars reports API keys from the setting or the process environment', () => {
  assert.deepEqual(overridingAuthVars([OTHER], {}), []);
  assert.deepEqual(overridingAuthVars([{ name: 'ANTHROPIC_API_KEY', value: 'k' }], {}), ['ANTHROPIC_API_KEY']);
  assert.deepEqual(overridingAuthVars([], { anthropic_auth_token: 't' }), ['ANTHROPIC_AUTH_TOKEN']);
  assert.deepEqual(overridingAuthVars([{ name: 'ANTHROPIC_API_KEY', value: '' }], { ANTHROPIC_API_KEY: '' }), []);
});
