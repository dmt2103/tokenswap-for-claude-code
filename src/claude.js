'use strict';

// Everything that touches the Claude Code extension: its env-var setting,
// its bundled CLI, and the reload that makes a running session pick up a switch.

const vscode = require('vscode');
const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { readToken, withToken, withoutToken, overridingAuthVars } = require('./envvars');
const { setupTokenCommand } = require('./shell');
const { claudeBinaryCandidates } = require('./binary');

const CLAUDE_EXTENSION_ID = 'anthropic.claude-code';
const CLAUDE_SECTION = 'claudeCode';
const ENV_SETTING = 'environmentVariables';
const ENV_SETTING_ID = `${CLAUDE_SECTION}.${ENV_SETTING}`;

function claudeExtension() {
  return vscode.extensions.getExtension(CLAUDE_EXTENSION_ID);
}

function requireClaudeExtension() {
  if (!claudeExtension()) {
    throw new Error(`The Claude Code extension (${CLAUDE_EXTENSION_ID}) is not installed in this editor.`);
  }
}

// Only the user-level value: the setting is machine-scoped, so a workspace
// cannot override it, and writing back the merged default would be noise.
function readEnvList() {
  const inspected = vscode.workspace.getConfiguration(CLAUDE_SECTION).inspect(ENV_SETTING);
  return inspected?.globalValue ?? [];
}

function activeToken() {
  return readToken(readEnvList());
}

async function writeToken(token) {
  requireClaudeExtension();
  const current = readEnvList();
  const next = token ? withToken(current, token) : withoutToken(current);
  await vscode.workspace
    .getConfiguration(CLAUDE_SECTION)
    .update(ENV_SETTING, next, vscode.ConfigurationTarget.Global);
  return overridingAuthVars(next, process.env);
}

async function reloadAfterSwitch(accountName) {
  const mode = vscode.workspace.getConfiguration('claudeAccounts').get('reloadAfterSwitch', 'ask');
  if (mode === 'always') {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
    return;
  }
  if (mode === 'ask') {
    const choice = await vscode.window.showInformationMessage(
      `Switched to ${accountName}. Reload the window so Claude Code uses it?`,
      'Reload',
    );
    if (choice === 'Reload') await vscode.commands.executeCommand('workbench.action.reloadWindow');
    return;
  }
  vscode.window.showInformationMessage(
    `Switched to ${accountName}. New Claude Code sessions use it; sessions already open keep the old account until the window reloads.`,
  );
}

function bundledClaudeBinary() {
  const ext = claudeExtension();
  if (!ext) return undefined;
  return claudeBinaryCandidates(ext.extensionPath).find((bin) => fs.existsSync(bin));
}

// Runs `claude setup-token` in the default shell with no token or API key in
// its environment, so the browser sign-in decides which account the new token
// belongs to, and the shell stays open after it exits so the token can be copied.
function openSetupTokenTerminal() {
  const env = { CLAUDE_CODE_OAUTH_TOKEN: null, ANTHROPIC_API_KEY: null, ANTHROPIC_AUTH_TOKEN: null };
  const terminal = vscode.window.createTerminal({ name: 'Claude setup-token', env });
  terminal.sendText(setupTokenCommand(bundledClaudeBinary(), vscode.env.shell));
  terminal.show(true);
}

const AUTH_VARS = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
const USAGE_TIMEOUT_MS = 30000;
const STATUS_TIMEOUT_MS = 10000;

// The environment of the extension host without any token or API key, so the
// CLI falls back to the /login account; `token` set puts that one in instead.
function cliEnv(token) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (AUTH_VARS.includes(name.toUpperCase())) delete env[name];
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

// The email of the /login account, from `claude auth status --json`, which
// reads the saved login and makes no request. A setup-token token has no
// email to read (it lacks the user:profile scope), so saved accounts ask for it.
// Resolves to the email, to undefined when there is no claude.ai login, or to
// null when it could not be read (CLI missing, failed or timed out), so a
// passing failure does not forget an email already known.
function readLoginEmail() {
  const bin = bundledClaudeBinary();
  if (!bin) return Promise.resolve(null);
  return new Promise((resolve) => {
    const child = execFile(
      bin,
      ['auth', 'status', '--json'],
      { cwd: os.tmpdir(), env: cliEnv(), timeout: STATUS_TIMEOUT_MS, maxBuffer: 256 * 1024, windowsHide: true },
      (_err, stdout) => {
        try {
          const status = JSON.parse(stdout);
          if (typeof status?.loggedIn !== 'boolean') resolve(null);
          else resolve(status.loggedIn && typeof status.email === 'string' ? status.email : undefined);
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin?.end();
  });
}

// The CLI runs in the temp folder with only local settings (none there), so no
// project, hook, plugin or MCP server of the user's is loaded, and it saves no session.
const ISOLATED = ['--no-session-persistence', '--setting-sources', 'local', '--strict-mcp-config'];
// The smallest turn the CLI sends: Haiku, its own system prompt replaced by a
// line, no tools, no skills or commands. About 870 input and 4 output tokens
// (Claude Code 2.1.332); with the default system prompt it was about 3,900 input.
const TURN_ARGS = ['-p', 'Say only: ok', '--model', 'haiku', '--system-prompt', 'Answer in one word.',
  '--max-turns', '1', '--tools', '', '--disable-slash-commands', '--output-format', 'stream-json', '--verbose'];

// One tiny Haiku turn for the token (undefined: the /login account). Its
// stream-json output carries the account's usage (see usage.js), and sending
// it starts the account's 5-hour session window if none is running.
function runTurn(token) {
  return runCli([...TURN_ARGS, ...ISOLATED], token);
}

// Reads usage through the CLI (see usage.js): `/usage` for the /login account
// (token undefined), which makes no model request, and the Haiku turn for a
// token, which /usage cannot read.
function runUsage(token) {
  return token ? runTurn(token) : runCli(['-p', '/usage', ...ISOLATED], undefined);
}

function runCli(args, token) {
  const bin = bundledClaudeBinary();
  if (!bin) return Promise.reject(new Error('the Claude Code CLI was not found in the Claude Code extension'));
  const env = cliEnv(token);
  return new Promise((resolve) => {
    const child = execFile(
      bin,
      args,
      { cwd: os.tmpdir(), env, timeout: USAGE_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        const timedOut = err?.killed === true;
        resolve({ stdout, stderr: timedOut ? 'the Claude Code CLI timed out' : stderr, failed: Boolean(err) });
      },
    );
    child.stdin?.end();
  });
}

module.exports = {
  runTurn,
  runUsage,
  readLoginEmail,
  ENV_SETTING_ID,
  activeToken,
  writeToken,
  reloadAfterSwitch,
  openSetupTokenTerminal,
};
