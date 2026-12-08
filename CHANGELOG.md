# Changelog

## 0.6.3 — 2026-12-09

### Changed

- The account menu lists the accounts in the same order as the tooltip: the active account first, then the others, then those at their limit or with an expired token. Before, it kept the order they were saved in.

## 0.6.2 — 2026-12-08

### Changed

- Usage is no longer read on a timer. The hourly read of the active and `/login` accounts, and its catch-up when the window gets focus, are gone: they are read once when the window opens and when the active account changes.
- Opening the account menu reads every account each time (the active one and the `/login` account too), skipping only one read in the last minute. Before, it read only the other saved accounts, once per clock hour.
- The active token's read when the window opens waits only for a wake time still to come in that hour.

## 0.6.1 — 2026-12-01

### Changed

- The hourly read of an active token runs at the start of every hour again, and is skipped only in an hour that has a wake time (whose turn reads the usage too). Before, it waited whenever a wake time was less than 5 hours away. In other hours it now starts the session window if none is running, even before a wake time.

## 0.6.0 — 2026-11-30

### Added

- **Wake times.** `claudeAccounts.wakeTimes` lists times of day (`["06:30", "11:35"]`) at which every account (saved ones, an unsaved token in the setting, and the `/login` account) gets one tiny Haiku turn, so each account's 5-hour session window starts then.
  - It is sent once per time however many windows are open.
  - A time missed while the editor was closed or the machine asleep is sent within the hour after it.
  - An account whose turn failed for a passing reason (offline, a timeout, a server error) is tried again every 2 minutes during that hour.
  - While a wake time is less than 5 hours away, the hourly read of an active token waits, so that it does not start the window early. The tooltip says so.
  - Set them with **Wake times…** in the account menu, **TokenSwap: Set Wake Times**, or **Change** in the tooltip: a list of every quarter hour, `00:00` to `23:45`, to tick.
  - The tooltip lists the times.

### Changed

- Days and times read the same everywhere: `today at 19:10`, `tomorrow at 06:15`, or `Wednesday (Dec 2) at 20:00` for other days, 24-hour. This covers reset times (the `/login` account's too, which `/usage` writes as `Dec 2 at 8pm`), when the active account was read, and token expiry in **Renew token…** (`expires Tuesday (Dec 29)`). `today` and `tomorrow` are worked out when shown, so they stay right past midnight.
- A usage read of a saved account costs about 870 input tokens instead of 3,900: the Haiku turn replaces Claude Code's system prompt with one line and loads no skills or commands.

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
