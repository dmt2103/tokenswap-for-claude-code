'use strict';

const crypto = require('node:crypto');
const { addAccount, removeAccount, renewAccount } = require('./accounts');

// Accounts ({ id, email, addedAt? }) live in globalState; each token lives in
// SecretStorage (the OS credential store), keyed by the account's id.
// addedAt (ms epoch) is when the token was saved: the extension counts its 30 days from it.

const ACCOUNTS_KEY = 'claudeAccounts.accounts';

// The login saved by /login has no token here. Its email, read from the Claude
// Code CLI (setLoginEmail), names it. Its id cannot clash with a saved
// account's, which is a UUID.
const DEFAULT_ID = 'default';
const DEFAULT_LABEL = 'Default login';
const secretKey = (id) => `claudeAccounts.token.${id}`;

const nonEmpty = (value) => typeof value === 'string' && value.trim() !== '';

const optionalTime = (value) => value === undefined || Number.isFinite(value);

// A name of its own (label) left by an older version is not checked: it is never read.
function isAccount(value) {
  return (
    value &&
    typeof value.id === 'string' &&
    nonEmpty(value.email) &&
    optionalTime(value.addedAt)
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

  async add(email, token, now = Date.now()) {
    const account = { id: crypto.randomUUID(), email, addedAt: now };
    await this.secrets.store(secretKey(account.id), token);
    await this.globalState.update(ACCOUNTS_KEY, addAccount(this.list(), account));
    return account;
  }

  async remove(id) {
    await this.globalState.update(ACCOUNTS_KEY, removeAccount(this.list(), id));
    await this.secrets.delete(secretKey(id));
  }

  // Accounts saved by an older version have no addedAt: their 30 days start now.
  async stampUndated(now = Date.now()) {
    const accounts = this.list();
    if (accounts.every((a) => a.addedAt !== undefined)) return;
    await this.globalState.update(
      ACCOUNTS_KEY,
      accounts.map((a) => (a.addedAt === undefined ? { ...a, addedAt: now } : a)),
    );
  }

  // Stores the new token first: if that fails the account keeps its old date.
  async renew(id, token, now = Date.now()) {
    await this.secrets.store(secretKey(id), token);
    await this.globalState.update(ACCOUNTS_KEY, renewAccount(this.list(), id, now));
  }

  // Kept in memory: the /login account can change whenever /login runs.
  setLoginEmail(email) {
    this.loginEmail = nonEmpty(email) ? email : undefined;
  }

  // The /login account's name: its email, or "Default login" while unknown.
  defaultLabel() {
    return this.loginEmail ?? DEFAULT_LABEL;
  }

  // Saved accounts plus the /login account: every email a new account must not repeat.
  named() {
    return [...this.list(), { id: DEFAULT_ID, email: this.loginEmail }];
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

module.exports = { AccountStore, DEFAULT_LABEL };
