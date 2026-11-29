'use strict';

// Where the Claude Code extension keeps its CLI, in the order it looks itself:
// a universal build has one folder per platform, a Windows ARM machine can run
// the x64 build, and a platform-specific build has a single native-binary folder.

const path = require('node:path');

function claudeBinaryCandidates(extensionPath, platform = process.platform, arch = process.arch) {
  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  const dir = (...parts) => path.join(extensionPath, 'resources', ...parts, name);
  const candidates = [dir('native-binaries', `${platform}-${arch}`)];
  if (platform === 'win32' && arch === 'arm64') candidates.push(dir('native-binaries', 'win32-x64'));
  candidates.push(dir('native-binary'));
  return candidates;
}

module.exports = { claudeBinaryCandidates };
