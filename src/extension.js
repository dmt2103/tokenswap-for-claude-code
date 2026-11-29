'use strict';

const vscode = require('vscode');
const { AccountStore } = require('./store');
const {
  TOKEN_LIFETIME_DAYS,
  TOKEN_LIFETIME_MS,
  displayName,
  isExpired,
  normalizeToken,
  validateEmail,
  validateToken,
} = require('./accounts');
const { fetchUsage, hourStart, isUsageDue, usageMarkdown, usageSummary } = require('./usage');
const { TOKEN_VAR } = require('./envvars');
const claude = require('./claude');

const UNSAVED_LABEL = 'Unsaved token';
const HOUR_CHECK_MS = 60 * 1000;

function activate(context) {
  const store = new AccountStore(context.globalState, context.secrets);
  const usage = new UsageCache();
  // On the left of the status bar, after any item of priority 50 or more: on
  // the left a higher priority sits further left.
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 49);
  statusBar.command = 'claudeAccounts.switch';

  // Only the latest call is drawn: an older one that finishes late would show
  // what was true before.
  let renders = 0;
  const refresh = () => {
    const render = ++renders;
    statusBarView(store, usage).then((view) => {
      if (render !== renders) return;
      statusBar.text = view.text;
      statusBar.tooltip = view.tooltip;
    }, showError);
  };
  const terminalEnv = context.environmentVariableCollection;
  terminalEnv.description = 'The Claude Code account picked in TokenSwap';
  // Not kept in VS Code's storage: activate puts the token back on each start.
  terminalEnv.persistent = false;
  const updateTerminals = () => updateTerminalToken(terminalEnv);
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
  // Reads usage only while the window has focus, so background windows send
  // nothing, unless `anyway` (the window just opened, or the user asked).
  // force reads every account; otherwise only the active and /login ones.
  const refreshUsage = (force, anyway = force) => {
    if (!vscode.window.state.focused && !anyway) return;
    usage.refresh(store, { force }).then(refresh, showError);
  };
  const command = (id, flow) =>
    vscode.commands.registerCommand(id, (...args) =>
      flow(store, ...args)
        .catch(showError)
        .finally(() => {
          refresh();
          refreshUsage(false); // the active account may have changed
        }),
    );

  // Each minute, a look at the clock: when a new hour has begun, the status bar
  // is drawn again (an account may have crossed its 30 days) and what is due is
  // read. Comparing clock hours, rather than timing an hour, keeps the reads on
  // the hour after drift or sleep, which delay timers. A window in the
  // background at the turn of the hour catches up when it gets focus.
  let hour = hourStart(Date.now());
  const timer = setInterval(() => {
    const now = hourStart(Date.now());
    if (now === hour) return;
    hour = now;
    refresh();
    refreshUsage(false);
  }, HOUR_CHECK_MS);
  // Each result as it comes in, so a long read (the switch menu's) shows progress.
  const stopResults = usage.onResult(refresh);
  context.subscriptions.push(
    statusBar,
    { dispose: stopResults },
    { dispose: () => clearInterval(timer) },
    command('claudeAccounts.switch', (s) => pickAndSwitch(s, usage)),
    command(SWITCH_TO_COMMAND, switchFromTooltip), // the Switch links in the tooltip
    command('claudeAccounts.add', (s) => addFlow(s, usage)),
    command('claudeAccounts.remove', removeFlow),
    command('claudeAccounts.renew', (s, id) => renewFlow(s, usage, id)),
    vscode.commands.registerCommand('claudeAccounts.refreshUsage', () => refreshUsage(true)),
    vscode.window.onDidChangeWindowState((state) => {
      if (!state.focused) return;
      refreshLoginEmail();
      refreshUsage(false);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeAccounts.showUsage')) refreshUsage(false, true);
      if (e.affectsConfiguration(claude.ENV_SETTING_ID)) {
        updateTerminals(); // a switch, remove, renew or an edit by hand
        refresh();
        refreshUsage(false);
      }
    }),
  );
  // Accounts saved by an older version start their 30 days now.
  store.stampUndated().then(refresh, showError);
  updateTerminals();
  refresh();
  refreshLoginEmail();
  refreshUsage(false, true);
  statusBar.show();
}

function showUsage() {
  return vscode.workspace.getConfiguration('claudeAccounts').get('showUsage', true);
}

// Cache key of the /login account, which has no token here.
const DEFAULT_KEY = '';

// Integrated terminals get the active token too, so `claude` typed in one uses
// the same account. VS Code marks terminals that are already open for a
// relaunch when it changes.
function updateTerminalToken(collection) {
  const token = claude.activeToken();
  if (token) collection.replace(TOKEN_VAR, token);
  else collection.delete(TOKEN_VAR);
}

// Last usage read per token, kept in memory only. Keyed by token, not account,
// so an unsaved token in the setting gets a row too.
class UsageCache {
  constructor() {
    this.results = new Map(); // token -> { usage, readAt } | { error, readAt }
    this.reading = new Set(); // tokens the running read has still to read
    this.listeners = new Set(); // called after each token is read
    this.forgets = new Map(); // token -> times forgotten, so a read in flight is dropped
    this.running = undefined;
    this.again = undefined; // a read asked for while one runs
  }

  get(token) {
    return this.results.get(token);
  }

  isReading(token) {
    return this.reading.has(token);
  }

  // The /login account changed: a read of the old one still running is dropped.
  forget(token) {
    this.results.delete(token);
    this.forgets.set(token, (this.forgets.get(token) ?? 0) + 1);
  }

  // A result read elsewhere (the check of a token just added or renewed).
  seed(token, usage) {
    this.results.set(token, { usage, readAt: Date.now() });
    this.notify();
  }

  // Returns a function that stops the calls.
  onResult(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify() {
    for (const listener of this.listeners) listener();
  }

  // request: { force, tokens }. Reads the active token (the /login account's
  // when there is none) and the /login account when due; `tokens` adds saved
  // accounts asked for (the switch menu), read when due too; force reads every
  // known token. A read asked for while one runs is not dropped: it runs once
  // that one ends, merged with any other such request, since the running read
  // listed its tokens before the request came in.
  refresh(store, request = {}) {
    const asked = { force: Boolean(request.force), tokens: new Set(request.tokens ?? []) };
    if (this.running) {
      this.again = this.again
        ? { force: this.again.force || asked.force, tokens: new Set([...this.again.tokens, ...asked.tokens]) }
        : asked;
      return this.running;
    }
    // Cleared in the same step that finds nothing queued: a .finally() on the
    // promise would run a step later and drop a request made in between.
    this.running = (async () => {
      try {
        let next = asked;
        do {
          this.again = undefined;
          await this.read(store, next);
          next = this.again;
        } while (next !== undefined);
      } finally {
        this.running = undefined;
      }
    })();
    return this.running;
  }

  async read(store, { force, tokens: asked }) {
    if (!showUsage()) {
      this.results.clear();
      return;
    }
    // An expired account is not read, which would spend its quota; its row only
    // says so. That holds for the active account too.
    const now = Date.now();
    const accounts = store.list();
    const tokens = await Promise.all(accounts.map((a) => store.token(a.id)));
    const known = new Set(tokens.filter((t, i) => t && !isExpired(accounts[i], now)));
    const expired = new Set(tokens.filter((t, i) => t && isExpired(accounts[i], now)));
    const active = claude.activeToken();
    if (active && !expired.has(active)) known.add(active);
    known.add(DEFAULT_KEY);
    for (const token of this.results.keys()) if (!known.has(token)) this.results.delete(token);

    const wanted = force ? known : new Set([active ?? DEFAULT_KEY, DEFAULT_KEY, ...asked]);
    const due = [...wanted].filter((t) => known.has(t) && isUsageDue(this.results.get(t), Date.now(), force));
    this.reading = new Set(due);
    // One at a time: each read starts the Claude Code CLI for a few seconds.
    for (const token of due) {
      // Timed from the start of the read: what it shows may be from before a mark it ran across.
      const readAt = Date.now();
      const forgets = this.forgets.get(token);
      let result;
      try {
        result = { usage: await fetchUsage(token || undefined, claude.runUsage), readAt };
      } catch (err) {
        result = { error: err?.message ?? String(err), readAt };
      }
      if (this.forgets.get(token) === forgets) this.results.set(token, result);
      this.reading.delete(token);
      this.notify();
    }
  }
}

function showError(err) {
  vscode.window.showErrorMessage(`TokenSwap: ${err?.message ?? err}`);
}

async function currentAccount(store) {
  const token = claude.activeToken();
  return { token, account: await store.findByToken(token) };
}

async function statusBarView(store, usage) {
  const { token, account } = await currentAccount(store);
  const name = account ? displayName(account) : token ? UNSAVED_LABEL : store.defaultLabel();
  const warning = account && isExpired(account, Date.now()) ? '$(warning) ' : '';
  return {
    text: `$(tokenswap-logo) ${warning}${name}`,
    tooltip: showUsage() ? await usageTooltip(store, usage, token, account) : `Claude Code account: ${name}. Click to switch.`,
  };
}

async function usageTooltip(store, usage, activeToken, activeAccount) {
  const rows = [];
  const now = Date.now();
  for (const a of store.list()) {
    const token = await store.token(a.id);
    const result = token ? usage.get(token) : { error: 'token missing: remove and add the account again' };
    const row = { label: displayName(a), active: a.id === activeAccount?.id, result, switchLink: switchLink(a.id) };
    // Only the active account is read on its own; the others wait to be asked for.
    if (!row.active && !usage.isReading(token)) row.refreshLink = REFRESH_LINK;
    if (isExpired(a, now)) {
      row.expired = true;
      row.renewLink = renewLink(a.id);
    }
    rows.push(row);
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
  md.isTrusted = { enabledCommands: ['claudeAccounts.refreshUsage', SWITCH_TO_COMMAND, 'claudeAccounts.renew'] };
  md.appendMarkdown('**Claude Code usage**\n\n');
  md.appendMarkdown(`${usageMarkdown(rows)}\n\n`);
  const readAt = usage.get(activeToken ?? DEFAULT_KEY)?.readAt;
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const hourly = 'at the start of every hour';
  const activeRead = readAt ? `Active account read at ${time(readAt)} (${hourly})` : `Active account read ${hourly}`;
  const others = store.list().some((a) => a.id !== activeAccount?.id);
  md.appendMarkdown(
    others
      ? `${activeRead} · others when you open the account menu or [Refresh](${REFRESH_LINK})`
      : `${activeRead} · [Refresh](${REFRESH_LINK}) · click the status bar for more`,
  );
  return md;
}

const REFRESH_LINK = 'command:claudeAccounts.refreshUsage';

// Not in package.json: it needs an account, so it is only run from the tooltip.
const SWITCH_TO_COMMAND = 'claudeAccounts.switchTo';

// id: a saved account's id, or null for the /login account.
function switchLink(id) {
  return `command:${SWITCH_TO_COMMAND}?${encodeURIComponent(JSON.stringify([id]))}`;
}

// id: a saved account's id. Runs the renew command, which package.json lists too.
function renewLink(id) {
  return `command:claudeAccounts.renew?${encodeURIComponent(JSON.stringify([id]))}`;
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

// usageKey: the cache key of an item's account, whose usage the menu shows.
function buildSwitchItems(accounts, defaultLabel, active, hasToken, tokens, usage) {
  const mark = (on, icon) => (on ? '$(check)' : icon);
  const now = Date.now();
  const items = accounts.map((a) => {
    const isActive = a.id === active?.id;
    const expired = isExpired(a, now);
    if (expired && !isActive) {
      return {
        label: `$(warning) ${displayName(a)}`,
        description: 'token expired · pick to renew',
        isAction: true,
        run: (store) => renewFlow(store, usage, a.id),
      };
    }
    return {
      label: `${mark(isActive, '$(account)')} ${displayName(a)}`,
      description: isActive ? (expired ? 'active · token expired' : 'active') : undefined,
      switches: !isActive,
      usageKey: expired ? undefined : tokens.get(a.id), // an expired token is never read
      run: (store) => switchToSaved(store, a),
    };
  });
  items.push({
    label: `${mark(!hasToken, '$(home)')} ${defaultLabel}`,
    description: 'the account signed in with /login',
    switches: hasToken,
    usageKey: DEFAULT_KEY,
    run: () => switchTo(undefined, defaultLabel),
  });
  items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: '$(add) Add account…', isAction: true, run: (store) => addFlow(store, usage) });
  if (accounts.length > 0) {
    items.push({ label: '$(refresh) Renew token…', isAction: true, run: (store) => renewFlow(store, usage) });
  }
  if (accounts.length > 0) items.push({ label: '$(trash) Remove account…', isAction: true, run: removeFlow });
  return items;
}

// Opening the menu is what reads the other saved accounts: it shows at once
// with each account's last usage, reads those not read yet this clock hour
// (or whose last read failed), and updates the items as each result comes in
// until it is closed. Reads it started go on after it closes.
async function pickAndSwitch(store, usage) {
  const { token, account } = await currentAccount(store);
  const accounts = store.list();
  const tokens = new Map(await Promise.all(accounts.map(async (a) => [a.id, await store.token(a.id)])));
  const items = buildSwitchItems(accounts, store.defaultLabel(), account, Boolean(token), tokens, usage);
  const withUsage = showUsage();
  const setDetails = () => {
    if (!withUsage) return;
    for (const item of items) if (item.usageKey !== undefined) item.detail = usageSummary(usage.get(item.usageKey));
  };
  setDetails();

  const picker = vscode.window.createQuickPick();
  picker.placeholder = 'Switch the Claude Code account';
  picker.items = items;
  let open = true;
  // Setting items again resets the highlighted one, so it is put back.
  const update = () => {
    if (!open) return;
    const highlighted = picker.activeItems[0];
    setDetails();
    picker.items = items;
    if (highlighted) picker.activeItems = [highlighted];
  };
  const stopResults = usage.onResult(update);
  const pick = await new Promise((resolve) => {
    picker.onDidAccept(() => {
      resolve(picker.selectedItems[0]);
      picker.hide();
    });
    picker.onDidHide(() => resolve(undefined));
    picker.show();

    const now = Date.now();
    const due = accounts
      .filter((a) => a.id !== account?.id && !isExpired(a, now))
      .map((a) => tokens.get(a.id))
      .filter((t) => t && isUsageDue(usage.get(t), now, false));
    if (!withUsage || due.length === 0) return;
    picker.busy = true;
    usage
      .refresh(store, { tokens: due })
      .then(undefined, showError)
      .finally(() => {
        if (open) picker.busy = false;
      });
  });
  open = false;
  stopResults();
  picker.dispose();

  if (!pick) return;
  if (pick.isAction) {
    await pick.run(store);
    return;
  }
  if (!pick.switches) return; // already the active account
  if (token && !account && !(await confirmReplacingUnsaved())) return;
  await pick.run(store);
}

// account: possibly a snapshot from a menu or tooltip, so it is read again:
// it may have been renewed or removed since.
async function switchToSaved(store, { id }) {
  const account = store.list().find((a) => a.id === id);
  if (!account) throw new Error('That account is no longer saved.');
  if (isExpired(account, Date.now())) {
    throw new Error(`The token for ${displayName(account)} was saved more than ${TOKEN_LIFETIME_DAYS} days ago. Renew it first.`);
  }
  const token = await store.token(account.id);
  if (!token) throw new Error(`The token for ${displayName(account)} is missing. Remove the account and add it again.`);
  await switchTo(token, displayName(account));
}

// The token first, then the email, which the user knows best right after
// signing in for the token. Nothing is saved until the last step.
async function addFlow(store, usage) {
  const picked = await pickToken(store, undefined, 'Add Claude account (1/3): token', 'Add Claude account (2/3): token');
  if (!picked) return;
  const { token } = picked;

  // The token cannot tell its own email (it lacks the user:profile scope), so it is asked for.
  const email = await vscode.window.showInputBox({
    title: 'Add Claude account (3/3): email',
    prompt: 'The email of the account this token is for: the one you signed in with in the browser. It names the account.',
    placeHolder: 'me@example.com',
    ignoreFocusOut: true,
    validateInput: (v) => validateEmail(v, store.named()), // the /login account's email too
  });
  if (email === undefined) return;

  const account = await store.add(email.trim(), token);
  if (picked.usage) usage.seed(token, picked.usage); // already read by the check
  const choice = await vscode.window.showInformationMessage(`Added ${displayName(account)}.`, 'Switch to it');
  if (choice) await switchTo(token, displayName(account));
}

// Where the token comes from (a terminal running setup-token, or the clipboard),
// then the token itself, then a check that it works. Resolves to { token, usage },
// usage being what the check read (undefined when saved anyway), or to
// undefined if the user backs out of any step. ownId: the account being renewed.
// A token already saved is refused before the check, which would spend a turn.
async function pickToken(store, ownId, sourceTitle, tokenTitle) {
  const source = await vscode.window.showQuickPick(
    [
      {
        label: '$(terminal) Create a token now',
        detail: 'Runs claude setup-token in a terminal. Sign in to this account in the browser page it opens.',
        create: true,
      },
      { label: '$(key) Paste a token I already have', create: false },
    ],
    { title: sourceTitle, ignoreFocusOut: true },
  );
  if (!source) return undefined;
  if (source.create) claude.openSetupTokenTerminal();
  const token = await askForToken(tokenTitle);
  if (!token) return undefined;
  const existing = await store.findByToken(token);
  if (existing && existing.id === ownId) {
    throw new Error('This is the token already saved; create a new one with claude setup-token.');
  }
  if (existing) throw new Error(`This token is already saved as ${displayName(existing)}.`);
  const checked = await checkToken(token);
  return checked ? { token, usage: checked.usage } : undefined;
}

// Runs the same Haiku turn as a usage read, so a token cut off or revoked is
// caught before it is saved. Resolves to { usage } when it worked, {} when it
// failed and the user saves it anyway, undefined when they do not.
async function checkToken(token) {
  try {
    const usage = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Checking the token…' },
      () => fetchUsage(token, claude.runUsage),
    );
    return { usage };
  } catch (err) {
    const why = String(err?.message ?? err).replace(/[.\s]+$/, '');
    const choice = await vscode.window.showWarningMessage(
      `This token did not work: ${why}. Save it anyway?`,
      { modal: true },
      'Save anyway',
    );
    return choice === 'Save anyway' ? {} : undefined;
  }
}

async function askForToken(title) {
  const raw = await vscode.window.showInputBox({
    title,
    prompt: 'Paste the sk-ant-oat… token that claude setup-token printed',
    password: true,
    ignoreFocusOut: true,
    validateInput: (v) => validateToken(normalizeToken(v)),
  });
  return raw === undefined ? undefined : normalizeToken(raw);
}

// id: the account to renew; without it the user picks one.
async function renewFlow(store, usage, id) {
  const accounts = store.list();
  const now = Date.now();
  let account;
  if (id) {
    account = accounts.find((a) => a.id === id);
    if (!account) throw new Error('That account is no longer saved.');
  } else {
    if (accounts.length === 0) {
      vscode.window.showInformationMessage('No saved Claude accounts to renew.');
      return;
    }
    const pick = await vscode.window.showQuickPick(
      accounts.map((a) => ({
        label: displayName(a),
        description: isExpired(a, now)
          ? 'token expired'
          : typeof a.addedAt === 'number'
            ? `expires ${new Date(a.addedAt + TOKEN_LIFETIME_MS).toLocaleDateString()}`
            : undefined,
        account: a,
      })),
      { placeHolder: 'Renew the token of which account?' },
    );
    if (!pick) return;
    account = pick.account;
  }

  const name = displayName(account);
  const picked = await pickToken(store, account.id, `Renew token for ${name} (1/2)`, `Renew token for ${name} (2/2)`);
  if (!picked) return;
  const { token } = picked;
  // Removed while the user made the token? Renewing would leave its secret behind.
  if (!store.list().some((a) => a.id === account.id)) throw new Error('That account is no longer saved.');

  // Found before renewing: afterwards the active token no longer matches the account.
  const { account: active } = await currentAccount(store);
  if (picked.usage) usage.seed(token, picked.usage); // already read by the check
  if (active?.id === account.id) {
    // The setting first: if writing it fails, the account keeps the old token,
    // which is still the active one, instead of the active token looking unsaved.
    await applyToken(token);
    await store.renew(account.id, token);
    await claude.reloadAfterSwitch(name);
  } else {
    await store.renew(account.id, token);
    vscode.window.showInformationMessage(`Renewed ${name}.`);
  }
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
