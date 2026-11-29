'use strict';

// Pure helpers for the saved account list and the values typed into it.
// An account is { id, email, label? }: the email it signs in with, and a name
// of the user's own if they gave one. Its token lives in SecretStorage, never here.

const MAX_LABEL_LENGTH = 40;
const MAX_EMAIL_LENGTH = 254;
const MIN_TOKEN_LENGTH = 40;
const LOGIN_TOKEN_PREFIX = 'sk-ant-oat';
const API_KEY_PREFIX = 'sk-ant-api';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// "Work (me@example.com)" with a name of its own, else the email, else the name
// alone: the /login account's email may be unknown.
function displayName({ label, email }) {
  if (label && email && label.toLowerCase() !== email.toLowerCase()) return `${label} (${email})`;
  return email || label || '';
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

// `ownId` is the account being renamed, so it may keep its own name or change its case.
// An empty name is allowed: it clears the name, so only the email shows.
function validateLabel(raw, accounts, ownId) {
  const label = String(raw ?? '').trim();
  if (label === '') return undefined;
  if (label.length > MAX_LABEL_LENGTH) return `Keep the name to ${MAX_LABEL_LENGTH} characters or fewer.`;
  const taken = accounts.some((a) => a.id !== ownId && a.label?.toLowerCase() === label.toLowerCase());
  if (taken) return `An account named "${label}" already exists.`;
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

// An empty label removes the account's own name, leaving the email.
function renameAccount(accounts, id, label) {
  return accounts.map((a) => {
    if (a.id !== id) return a;
    const { label: _old, ...rest } = a;
    return label ? { ...rest, label } : rest;
  });
}

module.exports = {
  displayName,
  normalizeToken,
  validateEmail,
  validateLabel,
  validateToken,
  addAccount,
  removeAccount,
  renameAccount,
};
