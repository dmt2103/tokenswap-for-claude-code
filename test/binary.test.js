'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { claudeBinaryCandidates } = require('../src/binary');

const EXT = path.join('ext', 'anthropic.claude-code');
const at = (...parts) => path.join(EXT, 'resources', ...parts);

test('macOS looks in the per-platform folder, then native-binary', () => {
  assert.deepEqual(claudeBinaryCandidates(EXT, 'darwin', 'arm64'), [
    at('native-binaries', 'darwin-arm64', 'claude'),
    at('native-binary', 'claude'),
  ]);
});

test('Windows looks for claude.exe', () => {
  assert.deepEqual(claudeBinaryCandidates(EXT, 'win32', 'x64'), [
    at('native-binaries', 'win32-x64', 'claude.exe'),
    at('native-binary', 'claude.exe'),
  ]);
});

test('Windows on ARM falls back to the x64 build', () => {
  assert.deepEqual(claudeBinaryCandidates(EXT, 'win32', 'arm64'), [
    at('native-binaries', 'win32-arm64', 'claude.exe'),
    at('native-binaries', 'win32-x64', 'claude.exe'),
    at('native-binary', 'claude.exe'),
  ]);
});
