'use strict';

// The line typed into the user's own shell to run `claude setup-token`.
// Running the binary as the terminal's process instead would close the
// terminal when it exits, taking the printed token with it.

function isPowerShell(shellPath) {
  return /(^|[\\/])(powershell|pwsh)(\.exe)?$/i.test(shellPath ?? '');
}

function setupTokenCommand(bin, shellPath) {
  if (!bin) return 'claude setup-token';
  const quoted = `"${bin}"`;
  return isPowerShell(shellPath) ? `& ${quoted} setup-token` : `${quoted} setup-token`;
}

module.exports = { setupTokenCommand };
