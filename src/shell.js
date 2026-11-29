'use strict';

// The line typed into the user's own shell to run `claude setup-token`.
// Running the binary as the terminal's process instead would close the
// terminal when it exits, taking the printed token with it.
//
// The line clears CLAUDE_CODE_OAUTH_TOKEN itself: the extension puts the active
// account's token into every integrated terminal, on top of the env that
// createTerminal asks for, and setup-token must sign in with none.

const TOKEN_VAR = 'CLAUDE_CODE_OAUTH_TOKEN';

function isPowerShell(shellPath) {
  return /(^|[\\/])(powershell|pwsh)(\.exe)?$/i.test(shellPath ?? '');
}

function isCmd(shellPath) {
  return /(^|[\\/])cmd(\.exe)?$/i.test(shellPath ?? '');
}

// Anything but PowerShell and cmd is taken for a POSIX-like shell (bash, zsh,
// fish, sh, Git Bash), all of which have `env`. cmd joins with `&`, not `&&`:
// clearing a variable that is not set counts as a failure there.
function setupTokenCommand(bin, shellPath) {
  const program = bin ? `"${bin}"` : 'claude';
  if (isPowerShell(shellPath)) return `$env:${TOKEN_VAR} = $null; ${bin ? '& ' : ''}${program} setup-token`;
  if (isCmd(shellPath)) return `set "${TOKEN_VAR}=" & ${program} setup-token`;
  return `env -u ${TOKEN_VAR} ${program} setup-token`;
}

module.exports = { setupTokenCommand };
