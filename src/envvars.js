'use strict';

// Pure helpers over the `claudeCode.environmentVariables` setting, an array of
// { name, value } entries that the Claude Code extension merges over process.env
// each time it starts the CLI. Every function returns a new array.

const TOKEN_VAR = 'CLAUDE_CODE_OAUTH_TOKEN';

// Variables the CLI prefers over CLAUDE_CODE_OAUTH_TOKEN: while one is set,
// switching the token changes nothing.
const OVERRIDING_AUTH_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

// Windows treats variable names case-insensitively, and nothing is lost by
// doing the same elsewhere for these few names.
function sameName(a, b) {
  return a.toUpperCase() === b.toUpperCase();
}

function sanitize(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((entry) => entry && typeof entry.name === 'string');
}

function readToken(list) {
  const entry = sanitize(list).find((e) => sameName(e.name, TOKEN_VAR));
  if (!entry || typeof entry.value !== 'string' || entry.value === '') return undefined;
  return entry.value;
}

function withoutToken(list) {
  return sanitize(list).filter((e) => !sameName(e.name, TOKEN_VAR));
}

function withToken(list, token) {
  if (typeof token !== 'string' || token === '') {
    throw new TypeError('withToken needs a non-empty token');
  }
  return [...withoutToken(list), { name: TOKEN_VAR, value: token }];
}

// Names of variables, set in the setting or in the editor's own environment,
// that would keep the CLI from using the switched token.
function overridingAuthVars(list, processEnv = {}) {
  const entries = sanitize(list);
  return OVERRIDING_AUTH_VARS.filter((name) => {
    const inSetting = entries.some((e) => sameName(e.name, name) && e.value);
    const inProcess = Object.keys(processEnv).some((k) => sameName(k, name) && processEnv[k]);
    return inSetting || inProcess;
  });
}

module.exports = { TOKEN_VAR, readToken, withToken, withoutToken, overridingAuthVars };
