'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseUsageText,
  parseRateLimitEvent,
  formatResetTime,
  firstMessage,
  fetchUsage,
  escapeMarkdown,
  formatWindow,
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

const WINDOWS = [
  { name: 'Current session', percent: 48, resets: 'Nov 27 at 7:10pm' },
  { name: 'Current week', percent: 51, resets: 'Dec 2 at 8pm' },
];

test('parseUsageText keeps the rows a token account also has, under its names, and drops the time zone', () => {
  assert.deepEqual(parseUsageText(OUTPUT), WINDOWS);
});

test('parseUsageText handles a window without a reset time, CRLF, and no matches', () => {
  assert.deepEqual(parseUsageText('Current session: 12.5% used\r\n'), [
    { name: 'Current session', percent: 12.5, resets: undefined },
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
const atIso = (ms) => new Date(ms).toISOString();

test('parseRateLimitEvent reads the windows of the rate_limit_event line', () => {
  assert.deepEqual(parseRateLimitEvent(STREAM, atIso), [
    { name: 'Current session', percent: 48, resets: '2026-11-27T12:10:00.000Z' },
    { name: 'Current week', percent: 50, resets: '2026-12-02T13:00:00.000Z' },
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
  assert.deepEqual(await fetchUsage(undefined, run), WINDOWS);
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

test('escapeMarkdown keeps names from breaking the list or drawing icons', () => {
  assert.equal(escapeMarkdown('A|B *x*'), 'A\\|B \\*x\\*');
  assert.equal(escapeMarkdown('one\r\ntwo'), 'one two');
  assert.equal(escapeMarkdown('$(warning)'), '\\$\\(warning\\)');
});

test('formatWindow bolds the percent and escapes the text around it', () => {
  assert.equal(formatWindow(WINDOWS[0]), 'Current session: **48%** · resets Nov 27 at 7:10pm');
  assert.equal(formatWindow({ name: 'Week (all)', percent: 5 }), 'Week \\(all\\): **5%**');
});

test('usageMarkdown shows read, pending and failed accounts and marks the active one', () => {
  const md = usageMarkdown([
    { label: 'Work', active: true, result: { usage: WINDOWS.slice(0, 1) } },
    { label: 'Personal', active: false, result: undefined },
    { label: 'Old', active: false, result: { error: 'token expired.' } },
  ]);
  assert.equal(
    md,
    [
      '<span style="color:var(--vscode-charts-green);">$(check) **Work**</span>\n- Current session: **48%** · resets Nov 27 at 7:10pm',
      '$(account) **Personal**\n- reading…',
      '$(account) **Old**\n- token expired\\.',
    ].join('\n\n'),
  );
});

test('formatResetTime writes local time the way /usage does', () => {
  assert.equal(formatResetTime(new Date(2026, 10, 27, 19, 10).getTime()), 'Nov 27 at 7:10pm');
  assert.equal(formatResetTime(new Date(2026, 11, 2, 20, 0).getTime()), 'Dec 2 at 8pm');
  assert.equal(formatResetTime(new Date(2026, 11, 3, 0, 5).getTime()), 'Dec 3 at 12:05am');
  assert.equal(formatResetTime(new Date(2026, 11, 3, 12, 0).getTime()), 'Dec 3 at 12pm');
});

test('both ways of reading usage give the same rows for the same numbers', () => {
  const ms = (s) => s * 1000;
  const viaEvent = parseRateLimitEvent(STREAM);
  const asUsage = `Current session: 48% used · resets ${formatResetTime(ms(1795781400))} (Asia/Saigon)
Current week (all models): 50% used · resets ${formatResetTime(ms(1796216400))} (Asia/Saigon)
Current week (Fable): 0% used · resets Dec 2 at 8pm (Asia/Saigon)
`;
  assert.deepEqual(parseUsageText(asUsage), viaEvent);
});

test('usageMarkdown shows only the limit and its reset for an account at its limit', () => {
  const session = { name: 'Current session', percent: 100, resets: '7:10pm' };
  const week = { name: 'Current week', percent: 100, resets: 'Dec 2 at 8pm' };
  const md = usageMarkdown([
    { label: 'Session', active: false, result: { usage: [session, { ...WINDOWS[1], percent: 60 }] } },
    { label: 'Both', active: false, result: { usage: [session, week] } },
    { label: 'No reset', active: false, result: { usage: [{ name: 'Current week', percent: 100 }] } },
  ]);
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
  assert.equal(usageMarkdown([{ label: 'A', active: false, result: { usage } }]), '$(account) **A**\n- Current session: **48%**');
});

test('usageMarkdown puts the active account first and accounts at their limit last', () => {
  const full = { usage: [{ name: 'Current week', percent: 100, resets: 'Dec 2 at 8pm' }] };
  const ok = { usage: WINDOWS.slice(0, 1) };
  const order = (rows) => usageMarkdown(rows).split('\n\n').map((b) => /\*\*(\w)\*\*/.exec(b)[1]);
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
  ]);
  assert.equal(
    md,
    [
      '<span style="color:var(--vscode-charts-green);">$(check) **Active full**</span>\n- <span style="color:var(--vscode-charts-red);">**Limit reached** · resets Dec 2 at 8pm</span>',
      '$(account) **Plain**\n- Current session: **48%** · resets Nov 27 at 7:10pm',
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
  ]);
  const heads = md.split('\n\n').map((b) => b.split('\n')[0]);
  assert.equal(heads[0].includes('[Switch]'), false);
  assert.equal(heads[1], '$(account) **There** · [Switch](command:x?b)');
  assert.equal(heads[2], '$(account) **NoLink**');
  assert.equal(heads[3].includes('[Switch]'), false);
});
