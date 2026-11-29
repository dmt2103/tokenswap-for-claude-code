'use strict';

const crypto = require('node:crypto');
const { addAccount, removeAccount, renameAccount, displayName } = require('./accounts');

// Accounts ({ id, email, label? }) live in globalState; each token lives in
// SecretStorage (the OS credential store), keyed by the account's id.

const ACCOUNTS_KEY = 'claudeAccounts.accounts';
const DEFAULT_LABEL_KEY = 'claudeAccounts.defaultLabel';

// The login saved by /login has no token here. Its email is read from the
// Claude Code CLI (setLoginEmail); its name is one the user may give it.
// Its id cannot clash with a saved account's, which is a UUID.
const DEFAULT_ID = 'default';
const DEFAULT_LABEL = 'Default login';
const secretKey = (id) => `claudeAccounts.token.${id}`;

const nonEmpty = (value) => typeof value === 'string' && value.trim() !== '';

const optionalString = (value) => value === undefined || typeof value === 'string';

function isAccount(value) {
  return (
    value &&
    typeof value.id === 'string' &&
    nonEmpty(value.email) &&
    optionalString(value.label)
  );
}

class AccountStore {
  constructor(globalState, secrets) {
    this.globalState = globalState;
    this.secrets = secrets;
    this.loginEmail = undefined;
  }

  list() {
    const saved = this.globalState.get(ACCOUNTS_KEY, []);
    return Array.isArray(saved) ? saved.filter(isAccount) : [];
  }

  async add(email, token) {
    const account = { id: crypto.randomUUID(), email };
    await this.secrets.store(secretKey(account.id), token);
    await this.globalState.update(ACCOUNTS_KEY, addAccount(this.list(), account));
    return account;
  }

  async remove(id) {
    await this.globalState.update(ACCOUNTS_KEY, removeAccount(this.list(), id));
    await this.secrets.delete(secretKey(id));
  }

  // Kept in memory: the /login account can change whenever /login runs.
  setLoginEmail(email) {
    this.loginEmail = nonEmpty(email) ? email : undefined;
  }

  // The /login account as { id, email?, label? }, label being the user's own name for it.
  defaultAccount() {
    const saved = this.globalState.get(DEFAULT_LABEL_KEY);
    const account = { id: DEFAULT_ID };
    if (this.loginEmail) account.email = this.loginEmail;
    if (nonEmpty(saved)) account.label = saved;
    return account;
  }

  defaultLabel() {
    return displayName(this.defaultAccount()) || DEFAULT_LABEL;
  }

  // Saved accounts plus the default login: every name a new name must not repeat.
  named() {
    return [...this.list(), this.defaultAccount()];
  }

  // An empty label clears the name, so only the email shows.
  async rename(id, label) {
    if (id === DEFAULT_ID) {
      await this.globalState.update(DEFAULT_LABEL_KEY, label || undefined);
      return;
    }
    await this.globalState.update(ACCOUNTS_KEY, renameAccount(this.list(), id, label));
  }

  token(id) {
    return this.secrets.get(secretKey(id));
  }

  async findByToken(token) {
    if (!token) return undefined;
    for (const account of this.list()) {
      if ((await this.token(account.id)) === token) return account;
    }
    return undefined;
  }
}

module.exports = { AccountStore, DEFAULT_ID, DEFAULT_LABEL };
