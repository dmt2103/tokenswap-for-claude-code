# TokenSwap for Claude Code

Switch the account Claude Code uses in VS Code from the status bar, without signing in again.

## Install

Search for **TokenSwap for Claude Code** in the Extensions view of VS Code, or run:

```sh
code --install-extension dmt2103.tokenswap-for-claude-code
```

It runs on macOS and Windows (x64 and ARM), and needs the [Claude Code extension](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) and a Claude subscription (Pro, Max, Team or Enterprise). It uses the `claude` CLI bundled in the Claude Code extension (`claude.exe` on Windows), so nothing else needs installing.

## How it works

- Each account is a long-lived login token made once with `claude setup-token`.
- Tokens are kept in the editor's SecretStorage (the OS credential store). Account names are kept in the extension's global state.
- Switching writes the chosen token as `CLAUDE_CODE_OAUTH_TOKEN` into the Claude Code setting `claudeCode.environmentVariables`, then reloads the window. The Claude Code CLI prefers that variable over the login saved in `~/.claude`.
- **Default login** removes the variable, so Claude Code goes back to the account signed in with `/login`.

The setting `claudeCode.environmentVariables` is machine-scoped, so Settings Sync does not upload it. It does sit as plain text in your user `settings.json`, as the `/login` credentials do in `~/.claude/.credentials.json`. Do not commit that file if you keep your editor settings in a dotfiles repository.

## Use

1. Click the account name (next to the extension's logo) at the left of the status bar, or run **Claude Accounts: Switch Account**.
2. **Add account…**: enter the email the account signs in to claude.ai with, then either
   - **Create a token now**: a terminal runs `claude setup-token`. Sign in to that account in the browser page it opens (sign out of claude.ai there first if another account is signed in), then copy the `sk-ant-oat…` token from the terminal and paste it.
   - **Paste a token I already have**.
3. Pick an account. The window reloads and Claude Code uses it.
4. **Rename account…** (in the same menu, or **Claude Accounts: Rename Account**) gives an account a name of its own, shown as `Work (me@example.com)`. Leave the name empty to show only the email again. Tokens stay as they are.

### Names

An account is named by its email. A `setup-token` token cannot tell its own email (it lacks the `user:profile` scope), so **Add account** asks for it. The `/login` account's email is read from `claude auth status`, which makes no request, when the window opens and whenever it gets focus; with no login it is called **Default login**.

### Usage on hover

Hover over the account name in the status bar to see the plan usage of every account: each saved account and the `/login` account (**Default login**). Every account shows the same two rows, **Current session** and **Current week** (all models), with the percent used and when it resets, written the way `/usage` writes it (`Dec 2 at 8pm`). A `setup-token` account cannot read the weekly window of a single model, so the `/login` account's extra rows such as `Current week (Fable)` are left out too. An account that has hit its limit (the session or the week at 100%) shows only **Limit reached** and when it resets. The active account is always at the top, in green, even at its limit; the other accounts at their limit are at the bottom, in red. The colours are the theme's chart green and red. The active account has a check mark. **Switch** after an account's name (every account but the active one and those at their limit) switches to it right there, the same as picking it from the status bar list (with the same warning for an unsaved token and the same reload). **Refresh** in the tooltip (or **Claude Accounts: Refresh Usage**) reads it again now.

The API refuses subscription tokens outside Claude Code, so the extension asks the CLI bundled in the Claude Code extension instead:

- **Default login**: `claude -p /usage`, which makes no model request.
- **Saved accounts**: `/usage` shows nothing for a `setup-token` token (it lacks the scope to read usage), so the CLI runs one tiny Haiku turn with no tools, the token in `CLAUDE_CODE_OAUTH_TOKEN`, and the extension reads the 5-hour and weekly usage from the rate-limit event Claude Code reports for that turn. Each read uses a little of that account's quota (a few thousand input tokens, mostly cached).

Either way the CLI runs in the temp folder with no user settings, hooks, plugins or MCP servers, and saves no session. Accounts are read one at a time, a few seconds each, when the window opens and then every 5 minutes while the window has focus; a window in the background reads nothing. Set `claudeAccounts.showUsage` to `false` to turn it off.

`claudeAccounts.reloadAfterSwitch` can be `always` (the default), `ask` or `never`. With `never`, new Claude Code sessions use the new account and open ones keep the old one.

## Limits

- `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` take priority over the token. The extension warns when one is set.
- Removing an account deletes its token from the editor only. The token stays valid until it expires (about a year).
- A saved account's usage row shows Claude Code's error when its turn fails, for example an expired token.
- This relies on the `claudeCode.environmentVariables` setting of the Claude Code extension, which Anthropic may change.

## Develop

```sh
npm test            # unit tests (node:test)
npm run coverage    # with coverage
npx @vscode/vsce package                                        # builds tokenswap-for-claude-code-<version>.vsix
code --install-extension tokenswap-for-claude-code-*.vsix  # try it locally
npx @vscode/vsce publish                                        # needs `vsce login dmt2103` once
```

The status bar logo is a one-colour glyph (U+E001) in `logo-icon.woff`, declared under `contributes.icons` as `tokenswap-logo`, because the status bar draws icons from fonts only. `make-logo.py` draws `icon.svg`, `icon.png` and `logo-icon.woff` from the same shapes, with thicker arrows in the glyph so it stays readable at 16 px. To change the logo, edit it and run it from this folder with a Python that has fontTools (`rsvg-convert` must be on PATH).
