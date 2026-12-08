'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseUsageText,
  parseRateLimitEvent,
  firstMessage,
  fetchUsage,
  fetchTurnUsage,
  escapeMarkdown,
  formatWindow,
  hourStart,
  RECENT_READ_MS,
  isUsageDue,
  orderAccounts,
  usageSummary,
  usageMarkdown,
} = require('../src/usage');

// Output of `claude -p /usage` (Claude Code 2.1.332), trimmed.
const OUTPUT = `You are currently using your subscription to power your Claude Code usage

Current session: 48% used · resets Nov 27 at 7:10pm (Asia/Saigon)
Current week (all models): 51% used · resets Dec 2 at 8pm (Asia/Saigon)
Current week (Fable): 0% used · resets Dec 2 at 8pm (Asia/Saigon)

What's contributing to your usage?
Last 24h · 2321 requests · 22 sessions
  91%  Start fresh when you switch tasks · run /clear
`;

// When OUTPUT was read: /usage writes no year, so its dates are taken as the nearest ones.
const NOW = new Date(2026, 10, 26, 9, 0).getTime();

const WINDOWS = [
  { name: 'Current session', percent: 48, resetsAt: new Date(2026, 10, 27, 19, 10).getTime() },
  { name: 'Current week', percent: 51, resetsAt: new Date(2026, 11, 2, 20, 0).getTime() },
];

test('parseUsageText keeps the rows a token account also has, under its names, and drops the time zone', () => {
  assert.deepEqual(parseUsageText(OUTPUT, NOW), WINDOWS);
});

test('parseUsageText handles a window without a reset time, CRLF, and no matches', () => {
  assert.deepEqual(parseUsageText('Current session: 12.5% used\r\n'), [
    { name: 'Current session', percent: 12.5, resetsAt: undefined },
  ]);
  assert.deepEqual(parseUsageText('Estimated cost: $0.0000'), []);
  assert.deepEqual(parseUsageText(undefined), []);
});

test('firstMessage returns the first non-empty line, clipped and with tokens redacted', () => {
  assert.equal(firstMessage('\n\n  Invalid token sk-ant-oat01-abc_DEF-1 \nmore'), 'Invalid token sk-ant-…');
  assert.equal(firstMessage('x'.repeat(250)).length, 201);
  assert.equal(firstMessage('  \n'), undefined);
});

// stream-json output of the Haiku turn (Claude Code 2.1.332), trimmed.
const EVENT = JSON.stringify({
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed_warning',
    unifiedWindows: {
      five_hour: { utilization: 0.48, resetsAt: 1795781400, status: 'allowed' },
      seven_day: { utilization: 0.5, resetsAt: 1796216400, status: 'allowed' },
    },
  },
});
const STREAM = `{"type":"system","subtype":"init"}\nnot json\n${EVENT}\n{"type":"result","is_error":false,"result":"ok"}\n`;

test('parseRateLimitEvent reads the windows of the rate_limit_event line', () => {
  assert.deepEqual(parseRateLimitEvent(STREAM), [
    { name: 'Current session', percent: 48, resetsAt: 1795781400000 },
    { name: 'Current week', percent: 50, resetsAt: 1796216400000 },
  ]);
  assert.deepEqual(parseRateLimitEvent('{"type":"result"}\n'), []);
  assert.deepEqual(parseRateLimitEvent(undefined), []);
});

test('fetchUsage reads /usage for the /login account and the Haiku turn for a token', async () => {
  const asked = [];
  const run = async (token) => {
    asked.push(token);
    return { stdout: token ? STREAM : OUTPUT, stderr: '', failed: false };
  };
  assert.deepEqual(await fetchUsage(undefined, run, NOW), WINDOWS);
  const viaToken = await fetchUsage('sk-ant-oat01-x', run);
  assert.deepEqual(viaToken.map((w) => [w.name, w.percent]), [['Current session', 48], ['Current week', 50]]);
  assert.deepEqual(asked, [undefined, 'sk-ant-oat01-x']);
});

test('fetchUsage explains output without usage', async () => {
  const reply = (stdout, stderr = '', failed = false) => async () => ({ stdout, stderr, failed });
  await assert.rejects(fetchUsage(undefined, reply('Estimated cost: $0\n')), /showed no plan usage/);
  await assert.rejects(fetchUsage(undefined, reply('', 'Not logged in\n', true)), /^Error: Not logged in$/);
  await assert.rejects(fetchUsage(undefined, reply('', '', true)), /claude \/usage failed/);
  const failedTurn = '{"type":"result","is_error":true,"result":"Invalid API key sk-ant-oat01-zzz · Fix it"}\n';
  await assert.rejects(fetchUsage('t', reply(failedTurn, '', true)), /^Error: Invalid API key sk-ant-… · Fix it$/);
  await assert.rejects(fetchUsage('t', reply('', 'spawn failed\n', true)), /^Error: spawn failed$/);
  await assert.rejects(fetchUsage('t', reply('{"type":"result","is_error":false}\n')), /reported no usage/);
});

test('fetchTurnUsage reads the Haiku turn for a token and for the /login account', async () => {
  const asked = [];
  const runTurn = async (token) => {
    asked.push(token);
    return { stdout: STREAM, stderr: '', failed: false };
  };
  const login = await fetchTurnUsage(undefined, runTurn);
  assert.deepEqual(login.map((w) => [w.name, w.percent]), [['Current session', 48], ['Current week', 50]]);
  await fetchTurnUsage('sk-ant-oat01-x', runTurn);
  assert.deepEqual(asked, [undefined, 'sk-ant-oat01-x']);
});

test('fetchTurnUsage says which failures are worth trying again', async () => {
  const reply = (stdout, stderr = '') => async () => ({ stdout, stderr, failed: stdout === '' });
  const transient = async (run) => {
    try {
      await fetchTurnUsage('t', run);
    } catch (err) {
      return err.transient;
    }
    return 'no error';
  };
  const refused = '{"type":"result","is_error":true,"api_error_status":401,"result":"Failed to authenticate. API Error: 401"}\n';
  const overloaded = '{"type":"result","is_error":true,"api_error_status":529,"result":"Overloaded"}\n';
  const notLoggedIn = '{"type":"result","is_error":true,"result":"Not logged in · Please run /login"}\n';
  assert.equal(await transient(reply('', 'the Claude Code CLI timed out')), true);
  assert.equal(await transient(reply(overloaded)), true);
  assert.equal(await transient(reply(refused)), false);
  assert.equal(await transient(reply(notLoggedIn)), false);
  assert.equal(await transient(reply('{"type":"result","is_error":false,"result":"ok"}\n')), false);
  await assert.rejects(fetchTurnUsage('t', reply(refused)), /^Error: Failed to authenticate\. API Error: 401$/);
});

test('escapeMarkdown keeps names from breaking the list or drawing icons', () => {
  assert.equal(escapeMarkdown('A|B *x*'), 'A\\|B \\*x\\*');
  assert.equal(escapeMarkdown('one\r\ntwo'), 'one two');
  assert.equal(escapeMarkdown('$(warning)'), '\\$\\(warning\\)');
});

test('formatWindow bolds the percent and escapes the text around it', () => {
  assert.equal(formatWindow(WINDOWS[0], NOW), 'Current session: **48%** · resets tomorrow at 19:10');
  assert.equal(formatWindow({ name: 'Week (all)', percent: 5 }), 'Week \\(all\\): **5%**');
});

test('usageMarkdown shows read, pending and failed accounts and marks the active one', () => {
  const md = usageMarkdown([
    { label: 'Work', active: true, result: { usage: WINDOWS.slice(0, 1) } },
    { label: 'Personal', active: false, result: undefined },
    { label: 'Old', active: false, result: { error: 'token expired.' } },
  ], NOW);
  assert.equal(
    md,
    [
      '<span style="color:var(--vscode-charts-green);">$(check) **Work**</span>\n- Current session: **48%** · resets tomorrow at 19:10',
      '$(account) **Personal**\n- reading…',
      '$(account) **Old**\n- token expired\\.',
    ].join('\n\n'),
  );
});

test('both ways of reading usage give the same rows for the same numbers', () => {
  const ms = (s) => s * 1000;
  const viaEvent = parseRateLimitEvent(STREAM);
  // As /usage writes a time, e.g. "Nov 27 at 7:10pm".
  const plain = (t) => {
    const d = new Date(t);
    const month = d.toLocaleString('en-US', { month: 'short' });
    const minute = d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : '';
    return `${month} ${d.getDate()} at ${d.getHours() % 12 || 12}${minute}${d.getHours() < 12 ? 'am' : 'pm'}`;
  };
  const asUsage = `Current session: 48% used · resets ${plain(ms(1795781400))} (Asia/Saigon)
Current week (all models): 50% used · resets ${plain(ms(1796216400))} (Asia/Saigon)
Current week (Fable): 0% used · resets Dec 2 at 8pm (Asia/Saigon)
`;
  assert.deepEqual(parseUsageText(asUsage, ms(1795781400)), viaEvent);
});

test('usageMarkdown shows only the limit and its reset for an account at its limit', () => {
  const session = { name: 'Current session', percent: 100, resets: '7:10pm' };
  const week = { name: 'Current week', percent: 100, resets: 'Dec 2 at 8pm' };
  const md = usageMarkdown([
    { label: 'Session', active: false, result: { usage: [session, { ...WINDOWS[1], percent: 60 }] } },
    { label: 'Both', active: false, result: { usage: [session, week] } },
    { label: 'No reset', active: false, result: { usage: [{ name: 'Current week', percent: 100 }] } },
  ], NOW);
  assert.equal(
    md,
    [
      '<span style="color:var(--vscode-charts-red);">$(account) **Session**</span>\n- <span style="color:var(--vscode-charts-red);">**Limit reached** · resets 7:10pm</span>',
      '<span style="color:var(--vscode-charts-red);">$(account) **Both**</span>\n- <span style="color:var(--vscode-charts-red);">**Limit reached** · resets Dec 2 at 8pm</span>',
      '<span style="color:var(--vscode-charts-red);">$(account) **No reset**</span>\n- <span style="color:var(--vscode-charts-red);">**Limit reached**</span>',
    ].join('\n\n'),
  );
});

test('a full week for one model alone is not a limit', () => {
  const usage = parseUsageText('Current session: 48% used\nCurrent week (Fable): 100% used · resets Dec 2 at 8pm\n');
  assert.equal(usageMarkdown([{ label: 'A', active: false, result: { usage } }], NOW), '$(account) **A**\n- Current session: **48%**');
});

test('usageMarkdown puts the active account first and accounts at their limit last', () => {
  const full = { usage: [{ name: 'Current week', percent: 100, resets: 'Dec 2 at 8pm' }] };
  const ok = { usage: WINDOWS.slice(0, 1) };
  const order = (rows) => usageMarkdown(rows, NOW).split('\n\n').map((b) => /\*\*(\w)\*\*/.exec(b)[1]);
  assert.deepEqual(
    order([
      { label: 'A', active: false, result: full },
      { label: 'B', active: false, result: ok },
      { label: 'C', active: false, result: full },
      { label: 'D', active: false, result: undefined },
      { label: 'E', active: true, result: ok },
    ]),
    ['E', 'B', 'D', 'A', 'C'],
  );
  assert.deepEqual(
    order([
      { label: 'A', active: false, result: ok },
      { label: 'B', active: true, result: full },
      { label: 'C', active: false, result: full },
    ]),
    ['B', 'A', 'C'],
  );
});

test('usageMarkdown colours the active account green and accounts at their limit red', () => {
  const full = { usage: [{ name: 'Current week', percent: 100, resets: 'Dec 2 at 8pm' }] };
  const md = usageMarkdown([
    { label: 'Active full', active: true, result: full },
    { label: 'Plain', active: false, result: { usage: WINDOWS.slice(0, 1) } },
  ], NOW);
  assert.equal(
    md,
    [
      '<span style="color:var(--vscode-charts-green);">$(check) **Active full**</span>\n- <span style="color:var(--vscode-charts-red);">**Limit reached** · resets Dec 2 at 8pm</span>',
      '$(account) **Plain**\n- Current session: **48%** · resets tomorrow at 19:10',
    ].join('\n\n'),
  );
});

test('usageMarkdown adds a Switch link to every account but the active one and those at their limit', () => {
  const ok = { usage: WINDOWS.slice(0, 1) };
  const full = { usage: [{ name: 'Current week', percent: 100 }] };
  const md = usageMarkdown([
    { label: 'Here', active: true, result: ok, switchLink: 'command:x?a' },
    { label: 'There', active: false, result: ok, switchLink: 'command:x?b' },
    { label: 'Full', active: false, result: full, switchLink: 'command:x?c' },
    { label: 'NoLink', active: false, result: ok },
  ], NOW);
  const heads = md.split('\n\n').map((b) => b.split('\n')[0]);
  assert.equal(heads[0].includes('[Switch]'), false);
  assert.equal(heads[1], '$(account) **There** · [Switch](command:x?b)');
  assert.equal(heads[2], '$(account) **NoLink**');
  assert.equal(heads[3].includes('[Switch]'), false);
});

test('usageMarkdown shows an expired account as Token expired, with a Renew link when it has one', () => {
  const ok = { usage: WINDOWS.slice(0, 1) };
  const red = (t) => `<span style="color:var(--vscode-charts-red);">${t}</span>`;
  const md = usageMarkdown([
    { label: 'Fresh', active: false, result: ok },
    { label: 'Old', active: false, expired: true, result: ok, switchLink: 'command:x?o', renewLink: 'command:r?o' },
    { label: 'Bare', active: false, expired: true, result: { error: 'boom' } },
    { label: 'Mine', active: true, expired: true, result: undefined, switchLink: 'command:x?m', renewLink: 'command:r?m' },
  ], NOW);
  assert.equal(
    md,
    [
      `<span style="color:var(--vscode-charts-green);">$(check) **Mine**</span>\n- ${red('**Token expired**')} · [Renew](command:r?m)`,
      '$(account) **Fresh**\n- Current session: **48%** · resets tomorrow at 19:10',
      `${red('$(account) **Old**')}\n- ${red('**Token expired**')} · [Renew](command:r?o)`,
      `${red('$(account) **Bare**')}\n- ${red('**Token expired**')}`,
    ].join('\n\n'),
  );
  assert.equal(md.includes('[Switch]'), false, 'an expired account has no Switch link');
});

test('usageMarkdown ranks an expired account with those at their limit', () => {
  const full = { usage: [{ name: 'Current week', percent: 100 }] };
  const ok = { usage: WINDOWS.slice(0, 1) };
  const order = (rows) => usageMarkdown(rows, NOW).split('\n\n').map((b) => /\*\*(\w)\*\*/.exec(b)[1]);
  assert.deepEqual(
    order([
      { label: 'A', active: false, expired: true, result: ok },
      { label: 'B', active: false, result: full },
      { label: 'C', active: false, result: ok },
    ]),
    ['C', 'A', 'B'],
  );
});

test('orderAccounts lists the active account, then the others, then those at their limit or expired', () => {
  const full = { usage: [{ name: 'Current week', percent: 100 }] };
  const ok = { usage: WINDOWS.slice(0, 1) };
  const names = (rows) => orderAccounts(rows).map((r) => r.name);
  assert.deepEqual(
    names([
      { name: 'A', expired: true },
      { name: 'B', result: full },
      { name: 'C', result: ok },
      { name: 'D', active: true, expired: true },
      { name: 'E', result: { error: 'timed out' } },
      { name: 'F' },
    ]),
    ['D', 'C', 'E', 'F', 'A', 'B'],
  );
});

test('hourStart is the local start of the clock hour', () => {
  const at = (h, m = 0, sec = 0, ms = 0) => new Date(2026, 10, 29, h, m, sec, ms).getTime();
  assert.equal(hourStart(at(10, 42, 13, 500)), at(10));
  assert.equal(hourStart(at(10)), at(10));
  assert.equal(hourStart(at(10, 59, 59, 999)), at(10));
  assert.equal(hourStart(at(23, 59, 59)), at(23));
});

test('isUsageDue is true when never read, older than maxAge, or failed a while ago', () => {
  const at = (h, m = 0, sec = 0) => new Date(2026, 10, 29, h, m, sec).getTime();
  const read = (readAt) => ({ usage: [], readAt });
  const failed = (readAt) => ({ error: 'timed out', readAt });
  assert.equal(isUsageDue(undefined, at(10, 30)), true, 'never read');
  assert.equal(isUsageDue(read(at(7, 15)), at(10, 20)), false, 'a read that worked is kept, however old');
  assert.equal(isUsageDue(read(at(9, 59, 59)), at(10, 0, 1)), false, 'no hourly mark');
  assert.equal(isUsageDue(failed(at(10, 5)), at(10, 6)), false, 'a failed read waits a little');
  assert.equal(isUsageDue(failed(at(10, 5)), at(10, 10)), true, 'then is tried again');
  assert.equal(isUsageDue(read(at(10, 5)), at(10, 5, 30), RECENT_READ_MS), false, 'the menu skips a read in the last minute');
  assert.equal(isUsageDue(read(at(10, 5)), at(10, 6)), false);
  assert.equal(isUsageDue(read(at(10, 5)), at(10, 6), RECENT_READ_MS), true, 'and reads one a minute old');
  assert.equal(isUsageDue(failed(at(10, 5)), at(10, 6), RECENT_READ_MS), true, 'a failed read too, without the 5 minutes');
});

test('usageSummary sums up a cached result for the switch menu', () => {
  assert.equal(usageSummary(undefined), 'not read');
  assert.equal(usageSummary({ error: 'Invalid API key' }), 'could not read: Invalid API key');
  assert.equal(usageSummary({ usage: WINDOWS }), '48% session · 51% week');
  assert.equal(
    usageSummary({ usage: [{ name: 'Current session', percent: 100, resets: '7:10pm' }, WINDOWS[1]] }),
    'limit reached · resets 7:10pm',
  );
  assert.equal(usageSummary({ usage: [{ name: 'Current week', percent: 100 }] }), 'limit reached');
});

test('usageMarkdown says "not read" with a Refresh link for a row that is not being read', () => {
  const md = usageMarkdown([
    { label: 'Idle', active: false, result: undefined, refreshLink: 'command:refresh' },
    { label: 'Busy', active: false, result: undefined },
    { label: 'Read', active: false, result: { usage: WINDOWS.slice(0, 1) }, refreshLink: 'command:refresh' },
  ], NOW);
  assert.equal(
    md,
    [
      '$(account) **Idle**\n- not read · open the account menu or [Refresh](command:refresh)',
      '$(account) **Busy**\n- reading…',
      '$(account) **Read**\n- Current session: **48%** · resets tomorrow at 19:10',
    ].join('\n\n'),
  );
});

test('usageSummary and usageMarkdown write reset days when shown, so tomorrow becomes today', () => {
  const full = { usage: [{ name: 'Current week', percent: 100, resetsAt: new Date(2026, 11, 2, 20, 0).getTime() }] };
  assert.equal(usageSummary(full, new Date(2026, 11, 1, 23, 0).getTime()), 'limit reached · resets tomorrow at 20:00');
  assert.equal(usageSummary(full, new Date(2026, 11, 2, 0, 30).getTime()), 'limit reached · resets today at 20:00');
  assert.equal(usageSummary(full, new Date(2026, 10, 29).getTime()), 'limit reached · resets Wednesday (Dec 2) at 20:00');
});

test('usageMarkdown says when a held row waits for its wake time', () => {
  const rows = [{ label: 'Work', active: true, result: undefined, waitsFor: new Date(2026, 10, 27, 6, 15).getTime() }];
  assert.equal(
    usageMarkdown(rows, NOW),
    '<span style="color:var(--vscode-charts-green);">$(check) **Work**</span>\n- not read · waits for the wake tomorrow at 06:15',
  );
});
