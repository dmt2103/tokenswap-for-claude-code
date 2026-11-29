'use strict';

const vscode = require('vscode');
const { AccountStore, DEFAULT_ID } = require('./store');
const { displayName, normalizeToken, validateEmail, validateLabel, validateToken } = require('./accounts');
const { fetchUsage, usageMarkdown } = require('./usage');
const claude = require('./claude');

const UNSAVED_LABEL = 'Unsaved token';
const USAGE_MAX_AGE_MS = 5 * 60 * 1000;

function activate(context) {
  const store = new AccountStore(context.globalState, context.secrets);
  const usage = new UsageCache();
  // On the left of the status bar, after any item of priority 50 or more: on
  // the left a higher priority sits further left.
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  statusBar.command = 'claudeAccounts.switch';

  const refresh = () => updateStatusBar(statusBar, store, usage).catch(showError);
  // The /login account's email names it; /login may change it while the window
  // is open. Only the latest read counts, and one that failed (null) changes nothing.
  // Once the account is known, a change means another account signed in, so its
  // usage is read again instead of showing the last one's under the new email.
  let emailReads = 0;
  let emailKnown = false;
  const refreshLoginEmail = () => {
    const read = ++emailReads;
    claude.readLoginEmail().then((email) => {
      if (read !== emailReads || email === null) return;
      const changed = emailKnown && email !== store.loginEmail;
      emailKnown = true;
      if (email === store.loginEmail) return;
      store.setLoginEmail(email);
      refresh();
      if (changed) {
        usage.forget(DEFAULT_KEY);
        refreshUsage(false);
      }
    }, showError);
  };
  // Reads usage only while the window has focus, so background windows send nothing.
  const refreshUsage = (force) => {
    if (!vscode.window.state.focused && !force) return;
    usage.refresh(store, force).then(refresh, showError);
  };
  const command = (id, flow) =>
    vscode.commands.registerCommand(id, (...args) =>
      flow(store, ...args)
        .catch(showError)
        .finally(() => {
          refresh();
          refreshUsage(false); // picks up a newly added account
        }),
    );

  const timer = setInterval(() => refreshUsage(false), USAGE_MAX_AGE_MS);
  context.subscriptions.push(
    statusBar,
    { dispose: () => clearInterval(timer) },
    command('claudeAccounts.switch', pickAndSwitch),
    command(SWITCH_TO_COMMAND, switchFromTooltip), // the Switch links in the tooltip
    command('claudeAccounts.add', addFlow),
    command('claudeAccounts.rename', renameFlow),
    command('claudeAccounts.remove', removeFlow),
    vscode.commands.registerCommand('claudeAccounts.refreshUsage', () => refreshUsage(true)),
    vscode.window.onDidChangeWindowState((state) => {
      if (!state.focused) return;
      refreshLoginEmail();
      refreshUsage(false);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeAccounts.showUsage')) refreshUsage(true);
      if (e.affectsConfiguration(claude.ENV_SETTING_ID)) {
        refresh();
        refreshUsage(false);
      }
    }),
  );
  refresh();
  refreshLoginEmail();
  refreshUsage(true);
  statusBar.show();
}

function showUsage() {
  return vscode.workspace.getConfiguration('claudeAccounts').get('showUsage', true);
}

// Cache key of the /login account, which has no token here.
const DEFAULT_KEY = '';

// Last usage read per token, kept in memory only. Keyed by token, not account,
// so an unsaved token in the setting gets a row too.
class UsageCache {
  constructor() {
    this.results = new Map(); // token -> { usage } | { error }
    this.readAt = undefined;
    this.running = undefined;
    this.again = undefined; // force flag of a read asked for while one runs
  }

  get(token) {
    return this.results.get(token);
  }

  forget(token) {
    this.results.delete(token);
  }

  // Reads every known token when forced or when the last read is stale,
  // otherwise only tokens never read (an account just added).
  // A read asked for while one runs is not dropped: it runs once that one ends,
  // since the running read listed its tokens before the request came in.
  refresh(store, force) {
    if (this.running) {
      this.again = Boolean(this.again || force);
      return this.running;
    }
    this.running = (async () => {
      let next = force;
      do {
        this.again = undefined;
        await this.read(store, next);
        next = this.again;
      } while (next !== undefined);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  async read(store, force) {
    if (!showUsage()) {
      this.results.clear();
      this.readAt = undefined;
      return;
    }
    const tokens = new Set(await Promise.all(store.list().map((a) => store.token(a.id))));
    const active = claude.activeToken();
    if (active) tokens.add(active);
    tokens.delete(undefined);
    tokens.add(DEFAULT_KEY);
    for (const token of this.results.keys()) if (!tokens.has(token)) this.results.delete(token);

    // Timed from the start of a read, so the 5-minute timer finds the last one stale.
    const startedAt = Date.now();
    const stale = force || this.readAt === undefined || startedAt - this.readAt >= USAGE_MAX_AGE_MS;
    const due = [...tokens].filter((t) => stale || !this.results.has(t));
    if (due.length === 0) return;
    // One at a time: each read starts the Claude Code CLI for a few seconds.
    for (const token of due) {
      try {
        this.results.set(token, { usage: await fetchUsage(token || undefined, claude.runUsage) });
      } catch (err) {
        this.results.set(token, { error: err?.message ?? String(err) });
      }
    }
    if (stale) this.readAt = startedAt;
  }
}

function showError(err) {
  vscode.window.showErrorMessage(`Claude Accounts: ${err?.message ?? err}`);
}

async function currentAccount(store) {
  const token = claude.activeToken();
  return { token, account: await store.findByToken(token) };
}

async function updateStatusBar(statusBar, store, usage) {
  const { token, account } = await currentAccount(store);
  const name = account ? displayName(account) : token ? UNSAVED_LABEL : store.defaultLabel();
  statusBar.text = `$(tokenswap-logo) ${name}`;
  statusBar.tooltip = showUsage()
    ? await usageTooltip(store, usage, token, account)
    : `Claude Code account: ${name}. Click to switch.`;
}

async function usageTooltip(store, usage, activeToken, activeAccount) {
  const rows = [];
  for (const a of store.list()) {
    const token = await store.token(a.id);
    const result = token ? usage.get(token) : { error: 'token missing: remove and add the account again' };
    rows.push({ label: displayName(a), active: a.id === activeAccount?.id, result, switchLink: switchLink(a.id) });
  }
  if (activeToken && !activeAccount) rows.push({ label: UNSAVED_LABEL, active: true, result: usage.get(activeToken) });
  rows.push({
    label: `${store.defaultLabel()} · /login`,
    active: !activeToken,
    result: usage.get(DEFAULT_KEY),
    switchLink: switchLink(null),
  });

  const md = new vscode.MarkdownString(undefined, true);
  md.supportHtml = true; // the coloured spans of usageMarkdown
  md.isTrusted = { enabledCommands: ['claudeAccounts.refreshUsage', SWITCH_TO_COMMAND] };
  md.appendMarkdown('**Claude Code usage**\n\n');
  md.appendMarkdown(`${usageMarkdown(rows)}\n\n`);
  const readAt = usage.readAt ? `Read at ${new Date(usage.readAt).toLocaleTimeString()} · ` : '';
  md.appendMarkdown(`${readAt}[Refresh](command:claudeAccounts.refreshUsage) · click the status bar for more`);
  return md;
}

// Not in package.json: it needs an account, so it is only run from the tooltip.
const SWITCH_TO_COMMAND = 'claudeAccounts.switchTo';

// id: a saved account's id, or null for the /login account.
function switchLink(id) {
  return `command:${SWITCH_TO_COMMAND}?${encodeURIComponent(JSON.stringify([id]))}`;
}

// The same switch as the status bar list, for a link clicked in a tooltip that
// may be older than the accounts or the active token.
async function switchFromTooltip(store, id) {
  const { token, account } = await currentAccount(store);
  const target = id ? store.list().find((a) => a.id === id) : undefined;
  if (id && !target) throw new Error('That account is no longer saved.');
  if (target ? target.id === account?.id : !token) return; // already the active account
  if (token && !account && !(await confirmReplacingUnsaved())) return;
  if (target) await switchToSaved(store, target);
  else await switchTo(undefined, store.defaultLabel());
}

// Writes the setting and, before any reload can wipe it, makes the user read
// a warning when an API key will keep the token from taking effect.
async function applyToken(token) {
  const overriding = await claude.writeToken(token);
  if (overriding.length > 0) {
    await vscode.window.showWarningMessage(
      `${overriding.join(' and ')} is set, and Claude Code prefers it over the account token. Remove it for the switch to take effect.`,
      { modal: true },
    );
  }
}

async function switchTo(token, accountName) {
  await applyToken(token);
  await claude.reloadAfterSwitch(accountName);
}

// A token set by hand exists only in settings.json; replacing it loses it.
async function confirmReplacingUnsaved() {
  const choice = await vscode.window.showWarningMessage(
    'The token in claudeCode.environmentVariables is not saved as an account, so switching deletes it. Save it first with Add account, or switch anyway.',
    { modal: true },
    'Switch anyway',
  );
  return choice === 'Switch anyway';
}

function buildSwitchItems(accounts, defaultLabel, active, hasToken) {
  const mark = (on, icon) => (on ? '$(check)' : icon);
  const items = accounts.map((a) => ({
    label: `${mark(a.id === active?.id, '$(account)')} ${displayName(a)}`,
    description: a.id === active?.id ? 'active' : undefined,
    switches: a.id !== active?.id,
    run: (store) => switchToSaved(store, a),
  }));
  items.push({
    label: `${mark(!hasToken, '$(home)')} ${defaultLabel}`,
    description: 'the account signed in with /login',
    switches: hasToken,
    run: () => switchTo(undefined, defaultLabel),
  });
  items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: '$(add) Add account…', isAction: true, run: addFlow });
  items.push({ label: '$(edit) Rename account…', isAction: true, run: renameFlow });
  if (accounts.length > 0) items.push({ label: '$(trash) Remove account…', isAction: true, run: removeFlow });
  return items;
}

async function pickAndSwitch(store) {
  const { token, account } = await currentAccount(store);
  const items = buildSwitchItems(store.list(), store.defaultLabel(), account, Boolean(token));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Switch the Claude Code account' });
  if (!pick) return;
  if (pick.isAction) {
    await pick.run(store);
    return;
  }
  if (!pick.switches) return; // already the active account
  if (token && !account && !(await confirmReplacingUnsaved())) return;
  await pick.run(store);
}

async function switchToSaved(store, account) {
  const token = await store.token(account.id);
  if (!token) throw new Error(`The token for ${displayName(account)} is missing. Remove the account and add it again.`);
  await switchTo(token, displayName(account));
}

async function addFlow(store) {
  // The token cannot tell its own email (it lacks the user:profile scope), so it is asked for.
  const email = await vscode.window.showInputBox({
    title: 'Add Claude account (1/3): email',
    prompt: 'The email this account signs in to claude.ai with. It names the account; Rename adds a name of your own.',
    placeHolder: 'me@example.com',
    ignoreFocusOut: true,
    validateInput: (v) => validateEmail(v, store.named()), // the /login account's email too
  });
  if (email === undefined) return;

  const source = await vscode.window.showQuickPick(
    [
      {
        label: '$(terminal) Create a token now',
        detail: 'Runs claude setup-token in a terminal. Sign in to this account in the browser page it opens.',
        create: true,
      },
      { label: '$(key) Paste a token I already have', create: false },
    ],
    { title: 'Add Claude account (2/3): token', ignoreFocusOut: true },
  );
  if (!source) return;
  if (source.create) claude.openSetupTokenTerminal();

  const token = await askForToken(email.trim());
  if (!token) return;
  const existing = await store.findByToken(token);
  if (existing) throw new Error(`This token is already saved as ${displayName(existing)}.`);

  const account = await store.add(email.trim(), token);
  const choice = await vscode.window.showInformationMessage(`Added ${displayName(account)}.`, 'Switch to it');
  if (choice) await switchTo(token, displayName(account));
}

async function askForToken(email) {
  const raw = await vscode.window.showInputBox({
    title: `Add Claude account (3/3): token for ${email}`,
    prompt: 'Paste the sk-ant-oat… token that claude setup-token printed',
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => validateToken(normalizeToken(v)),
  });
  return raw === undefined ? undefined : normalizeToken(raw);
}

async function renameFlow(store) {
  const pick = await vscode.window.showQuickPick(
    store.named().map((a) => ({ label: a.id === DEFAULT_ID ? store.defaultLabel() : displayName(a), account: a })),
    { placeHolder: 'Rename which account?' },
  );
  if (!pick) return;
  const current = pick.account.label ?? '';
  const label = await vscode.window.showInputBox({
    title: `Rename ${pick.label}`,
    prompt: pick.account.email
      ? 'A name shown before the email, e.g. Work. Leave it empty to show only the email.'
      : 'A name for the /login account, e.g. Personal. Leave it empty to show "Default login".',
    value: current,
    ignoreFocusOut: true,
    validateInput: (v) => validateLabel(v, store.named(), pick.account.id),
  });
  if (label === undefined || label.trim() === current) return;
  await store.rename(pick.account.id, label.trim());
}

async function removeFlow(store) {
  const accounts = store.list();
  if (accounts.length === 0) {
    vscode.window.showInformationMessage('No saved Claude accounts to remove.');
    return;
  }
  const pick = await vscode.window.showQuickPick(
    accounts.map((a) => ({ label: displayName(a), account: a })),
    { placeHolder: 'Remove which account?' },
  );
  if (!pick) return;
  const confirm = await vscode.window.showWarningMessage(
    `Remove ${pick.label}? Its token is deleted from this editor; the token itself stays valid until it expires.`,
    { modal: true },
    'Remove',
  );
  if (confirm !== 'Remove') return;

  // Clear the setting before forgetting the account: if the write fails, the
  // account is still there to retry with, instead of an orphaned live token.
  const { account: active } = await currentAccount(store);
  const wasActive = active?.id === pick.account.id;
  if (wasActive) await applyToken(undefined);
  await store.remove(pick.account.id);
  if (wasActive) await claude.reloadAfterSwitch(store.defaultLabel());
}

function deactivate() {}

module.exports = { activate, deactivate };
