'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTokenCommand } = require('../src/shell');

const BIN = 'C:\\Users\\me\\.vscode\\extensions\\anthropic.claude-code\\resources\\native-binary\\claude.exe';
const MAC_BIN = '/Users/me/.vscode/extensions/anthropic.claude-code/resources/native-binary/claude';
const PS = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const CMD = 'C:\\Windows\\System32\\cmd.exe';

test('PowerShell and pwsh clear the token, then use the call operator', () => {
  const line = `$env:CLAUDE_CODE_OAUTH_TOKEN = $null; & "${BIN}" setup-token`;
  assert.equal(setupTokenCommand(BIN, PS), line);
  assert.equal(setupTokenCommand(BIN, 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'), line);
  assert.equal(setupTokenCommand(MAC_BIN, '/usr/local/bin/pwsh'), `$env:CLAUDE_CODE_OAUTH_TOKEN = $null; & "${MAC_BIN}" setup-token`);
});

test('cmd clears the token with set, whether or not it is set', () => {
  assert.equal(setupTokenCommand(BIN, CMD), `set "CLAUDE_CODE_OAUTH_TOKEN=" & "${BIN}" setup-token`);
  assert.equal(setupTokenCommand(BIN, 'cmd'), `set "CLAUDE_CODE_OAUTH_TOKEN=" & "${BIN}" setup-token`);
});

test('bash, zsh, fish, Git Bash and an unknown shell run it through env -u', () => {
  const line = (bin) => `env -u CLAUDE_CODE_OAUTH_TOKEN "${bin}" setup-token`;
  assert.equal(setupTokenCommand(MAC_BIN, '/bin/zsh'), line(MAC_BIN));
  assert.equal(setupTokenCommand(MAC_BIN, '/opt/homebrew/bin/fish'), line(MAC_BIN));
  assert.equal(setupTokenCommand(BIN, 'C:\\Program Files\\Git\\bin\\bash.exe'), line(BIN));
  assert.equal(setupTokenCommand(MAC_BIN, undefined), line(MAC_BIN));
});

test('falls back to claude on PATH when there is no bundled binary, still clearing the token', () => {
  assert.equal(setupTokenCommand(undefined, PS), '$env:CLAUDE_CODE_OAUTH_TOKEN = $null; claude setup-token');
  assert.equal(setupTokenCommand(undefined, CMD), 'set "CLAUDE_CODE_OAUTH_TOKEN=" & claude setup-token');
  assert.equal(setupTokenCommand(undefined, '/bin/bash'), 'env -u CLAUDE_CODE_OAUTH_TOKEN claude setup-token');
});

test('does not mistake a path that merely contains "pwsh" or "cmd" for those shells', () => {
  const line = `env -u CLAUDE_CODE_OAUTH_TOKEN "${MAC_BIN}" setup-token`;
  assert.equal(setupTokenCommand(MAC_BIN, '/home/pwsh-fan/bin/bash'), line);
  assert.equal(setupTokenCommand(MAC_BIN, '/home/cmd/bin/zsh'), line);
  assert.equal(setupTokenCommand(MAC_BIN, '/usr/bin/xcmd'), line);
});
