'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setupTokenCommand } = require('../src/shell');

const BIN = 'C:\\Users\\me\\.vscode\\extensions\\anthropic.claude-code\\resources\\native-binary\\claude.exe';

test('falls back to claude on PATH when there is no bundled binary', () => {
  assert.equal(setupTokenCommand(undefined, 'C:\\Windows\\System32\\cmd.exe'), 'claude setup-token');
});

test('uses the call operator in PowerShell and pwsh', () => {
  const ps = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  assert.equal(setupTokenCommand(BIN, ps), `& "${BIN}" setup-token`);
  assert.equal(setupTokenCommand(BIN, '/usr/local/bin/pwsh'), `& "${BIN}" setup-token`);
});

test('quotes the path for cmd, bash and an unknown shell', () => {
  assert.equal(setupTokenCommand(BIN, 'C:\\Windows\\System32\\cmd.exe'), `"${BIN}" setup-token`);
  assert.equal(setupTokenCommand(BIN, 'C:\\Program Files\\Git\\bin\\bash.exe'), `"${BIN}" setup-token`);
  assert.equal(setupTokenCommand(BIN, undefined), `"${BIN}" setup-token`);
});

test('does not mistake a path that merely contains "pwsh" for PowerShell', () => {
  assert.equal(setupTokenCommand(BIN, '/home/pwsh-fan/bin/bash'), `"${BIN}" setup-token`);
});
