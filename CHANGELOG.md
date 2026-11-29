# Changelog

## 0.5.3 — 2026-11-29

- Cursor and Antigravity: install the `.vsix` from the GitHub releases page with **Extensions: Install from VSIX…**. The README explains how.

## 0.5.2 — 2026-11-29

- The README describes this version only. No other changes.

## 0.5.1 — 2026-11-29

- Adds this changelog. No other changes.

## 0.5.0 — 2026-11-29

### Changes that affect current users

- **Switching asks before reloading.** `claudeAccounts.reloadAfterSwitch` now defaults to `ask`, so a switch no longer interrupts a Claude Code session that is running. Set it to `always` to reload right away, as before.
- **Rename is removed.** Accounts are named by their email only. Names given with **Rename** are no longer shown, and the `claudeAccounts.rename` command is gone, so a keybinding that ran it stops working. Your accounts and tokens are kept.
- **Saved tokens expire after 30 days in the extension.** Each saved account counts 30 days from when its token was saved. Accounts saved before this version count from the first start after the update. An expired account shows a warning, cannot be switched to, and its usage is not read. Its token is kept until you renew or remove it. The token itself stays valid on Anthropic's side until it really expires (about a year).
- Commands are now listed under **TokenSwap** in the Command Palette instead of **Claude Accounts**. Setting names are unchanged.

### Added

- **Renew token** (in the account menu, or **TokenSwap: Renew Account Token**) gives an account a new token and starts its 30 days again. If the account is the active one, the new token takes effect at once.
- VS Code's integrated terminals use the switched account too, so `claude` typed in one runs as that account. Terminals that are already open need a relaunch, which VS Code shows on the terminal tab. Terminals outside VS Code are not affected.
- The account menu shows each account's usage under its name and updates it while the menu is open.
- **Add account** checks a token before saving it and asks whether to save it anyway if the check fails. It now asks for the email last, after you have signed in for the token.

### Changed

- Usage is read less often, to spend less of each account's quota:
  - The active account and the `/login` account are read at the start of every hour while the window has focus. A read missed while the window was in the background or the machine was asleep is caught up once.
  - Other saved accounts are read only when you open the account menu or click **Refresh**.
  - A failed read is tried again after 5 minutes at the earliest.
