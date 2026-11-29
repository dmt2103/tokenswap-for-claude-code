'use strict';

// Pure helpers for the saved account list and the values typed into it.
// An account is { id, email, addedAt? }: the email it signs in with, which names
// it, and when its token was saved (ms since the epoch). Its token lives in
// SecretStorage, never here. An older version let accounts carry a name of their
// own (label); one still saved is kept but never shown.

const MAX_EMAIL_LENGTH = 254;
const MIN_TOKEN_LENGTH = 40;
const LOGIN_TOKEN_PREFIX = 'sk-ant-oat';
const API_KEY_PREFIX = 'sk-ant-api';
// The extension treats a saved token as expired this long after it was saved,
// though the token itself stays valid on the server (about a year) until then.
const TOKEN_LIFETIME_DAYS = 30;
const TOKEN_LIFETIME_MS = TOKEN_LIFETIME_DAYS * 24 * 60 * 60 * 1000;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A saved account is named by its email alone, whatever label an older version left.
function displayName({ email }) {
  return email;
}

// A token has no whitespace, so any found is from copying a wrapped terminal line.
function normalizeToken(raw) {
  return String(raw ?? '').replace(/\s+/g, '');
}

function validateEmail(raw, accounts) {
  const email = String(raw ?? '').trim();
  if (email === '') return 'Enter the email this account signs in to claude.ai with.';
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) return `"${email}" is not an email address.`;
  const taken = accounts.find((a) => a.email?.toLowerCase() === email.toLowerCase());
  if (taken) return `${email} is already in the account list.`;
  return undefined;
}

function validateToken(token) {
  if (token === '') return 'Paste the token that claude setup-token printed.';
  if (token.startsWith(API_KEY_PREFIX)) {
    return 'This is an API key, not a login token. Run claude setup-token to get a login token.';
  }
  if (!token.startsWith(LOGIN_TOKEN_PREFIX)) {
    return `A login token starts with ${LOGIN_TOKEN_PREFIX}. Copy the whole token from the terminal.`;
  }
  if (token.length < MIN_TOKEN_LENGTH) return 'This token looks cut off. Copy the whole token from the terminal.';
  return undefined;
}

function addAccount(accounts, account) {
  return [...accounts, account];
}

function removeAccount(accounts, id) {
  return accounts.filter((a) => a.id !== id);
}

// An account saved by an older version has no addedAt and is not expired.
function isExpired(account, now) {
  return typeof account?.addedAt === 'number' && now - account.addedAt >= TOKEN_LIFETIME_MS;
}

// A new token for the account starts its days again.
function renewAccount(accounts, id, addedAt) {
  return accounts.map((a) => (a.id === id ? { ...a, addedAt } : a));
}

module.exports = {
  TOKEN_LIFETIME_DAYS,
  TOKEN_LIFETIME_MS,
  isExpired,
  renewAccount,
  displayName,
  normalizeToken,
  validateEmail,
  validateToken,
  addAccount,
  removeAccount,
};
