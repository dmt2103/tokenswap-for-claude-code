'use strict';

// Plan usage of an account, read through the Claude Code CLI: the API refuses
// subscription tokens outside Claude Code, so the extension never calls it.
//
// The /login account: `claude -p /usage`, which makes no model request and
// prints lines such as
//   Current session: 48% used · resets Nov 27 at 7:10pm (Asia/Saigon)
//   Current week (all models): 51% used · resets Dec 2 at 8pm (Asia/Saigon)
//
// A setup-token token: /usage shows nothing for it (the token lacks the
// user:profile scope), so the CLI runs one tiny Haiku turn with
// --output-format stream-json, and its first reply carries a line like
//   {"type":"rate_limit_event","rate_limit_info":{..."unifiedWindows":
//     {"five_hour":{"utilization":0.48,"resetsAt":1795781400},"seven_day":{...}}}}

const USAGE_LINE = /^\s*(.+?):\s*(\d+(?:\.\d+)?)%\s+used(?:\s*·\s*resets\s+(.+?))?\s*$/;
const MAX_MESSAGE_LENGTH = 200;
// Returns [{ name, percent, resets }] in output order, empty when none match.
// Only the windows a setup-token account can also show are kept, under the
// same names, so every account in the tooltip has the same rows: a window for
// one model, such as "Current week (Fable)", is dropped, and "(all models)" is
// taken off the week. The time zone in brackets after a reset time is dropped
// to keep rows short.
function parseUsageText(text) {
  const windows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = USAGE_LINE.exec(line);
    if (!m) continue;
    const name = m[1].replace(/\s*\(all models\)$/, '');
    if (name.includes('(')) continue;
    windows.push({ name, percent: Number(m[2]), resets: m[3]?.replace(/\s*\([^)]*\)$/, '') });
  }
  return windows;
}

const WINDOW_NAMES = [
  ['five_hour', 'Current session'],
  ['seven_day', 'Current week'],
  ['seven_day_overage_included', 'Current week (with extra usage)'],
];

// Local time written the way /usage writes it, e.g. "Nov 27 at 7:10pm" or
// "Dec 2 at 8pm", so a token account's reset reads like the /login account's.
function formatResetTime(ms) {
  const d = new Date(ms);
  const month = d.toLocaleString('en-US', { month: 'short' });
  const hour = d.getHours() % 12 || 12;
  const minute = d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : '';
  return `${month} ${d.getDate()} at ${hour}${minute}${d.getHours() < 12 ? 'am' : 'pm'}`;
}

function jsonLines(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // not a message line
    }
  }
  return out;
}

// Windows from the last rate_limit_event in stream-json output, in the same
// shape as parseUsageText; empty when there is none.
function parseRateLimitEvent(text, formatTime = formatResetTime) {
  const event = jsonLines(text)
    .filter((m) => m?.type === 'rate_limit_event' && m.rate_limit_info?.unifiedWindows)
    .pop();
  if (!event) return [];
  const all = event.rate_limit_info.unifiedWindows;
  const windows = [];
  for (const [key, name] of WINDOW_NAMES) {
    const w = all[key];
    if (!w || !Number.isFinite(w.utilization)) continue;
    windows.push({
      name,
      percent: Math.round(w.utilization * 100),
      resets: Number.isFinite(w.resetsAt) ? formatTime(w.resetsAt * 1000) : undefined,
    });
  }
  return windows;
}

// The error text of a failed turn in stream-json output, if any.
function resultError(text) {
  const result = jsonLines(text).find((m) => m?.type === 'result' && m.is_error);
  return typeof result?.result === 'string' ? result.result : undefined;
}

function redactTokens(text) {
  return text.replace(/sk-ant-[\w-]+/g, 'sk-ant-…');
}

// The first line of output that says something, for a row that has no usage.
function firstMessage(text) {
  const line = String(text ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '');
  if (!line) return undefined;
  const clipped = line.length > MAX_MESSAGE_LENGTH ? `${line.slice(0, MAX_MESSAGE_LENGTH)}…` : line;
  return redactTokens(clipped);
}

// `run(token)` runs the CLI for that token (undefined: the /login account),
// `/usage` or the Haiku turn as described above, and resolves to
// { stdout, stderr, failed }.
async function fetchUsage(token, run) {
  const { stdout, stderr, failed } = await run(token);
  if (token) {
    const windows = parseRateLimitEvent(stdout);
    if (windows.length > 0) return windows;
    const why = firstMessage(resultError(stdout)) ?? firstMessage(stderr);
    throw new Error(why ?? 'Claude Code reported no usage for this token');
  }
  const windows = parseUsageText(stdout);
  if (windows.length > 0) return windows;
  // Without plan usage /usage still exits cleanly and prints only session
  // cost, which would read as nonsense in the tooltip.
  if (!failed) throw new Error('claude /usage showed no plan usage');
  throw new Error(firstMessage(stderr) ?? firstMessage(stdout) ?? 'claude /usage failed');
}

// Also escapes `$`, so a name like $(warning) is not drawn as an icon.
function escapeMarkdown(text) {
  return String(text)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_{}[\]()#+\-.!|<>~$]/g, '\\$&');
}

// One window as a Markdown line, e.g. "Current session: **48%** · resets 7:10pm".
function formatWindow({ name, percent, resets }) {
  return `${escapeMarkdown(name)}: **${percent}%**${resets ? ` · resets ${escapeMarkdown(resets)}` : ''}`;
}

// The window that has stopped the account, if any: the last full window, so
// a full week wins over a full session (it resets later). Windows for one
// model alone never get here (parseUsageText drops them).
function limitWindow(windows) {
  return windows.filter((w) => w.percent >= 100).pop();
}

// Local start of the clock hour that ms falls in, e.g. 10:00:00.000 for 10:42.
// Counted back from ms rather than set on a Date, so it is never ambiguous
// when the clocks go back.
function hourStart(ms) {
  const d = new Date(ms);
  return ms - ((d.getMinutes() * 60 + d.getSeconds()) * 1000 + d.getMilliseconds());
}

// Whether a token's usage should be read now, from its cached result
// ({ usage | error, readAt }, undefined if never read): when forced, never
// read, last read before this clock hour began, or when the last read failed
// at least FAILED_RETRY_MS ago (it may have been a passing timeout or a moment
// offline; waiting a little keeps a lasting failure, such as no /login, from
// starting the CLI on every focus). The active and /login accounts are read
// each hour; the switch menu uses the same rule, so opening it twice in one
// hour reads nothing more.
const FAILED_RETRY_MS = 5 * 60 * 1000;

function isUsageDue(result, now, force) {
  if (force || !result) return true;
  if (result.error !== undefined && now - result.readAt >= FAILED_RETRY_MS) return true;
  return result.readAt < hourStart(now);
}

// "Current session" -> "session", for the short summary of a menu item.
function shortName(name) {
  return name.replace(/^Current\s+/i, '');
}

// One line for an account in the switch menu, from its cached result
// ({ usage } or { error }, undefined when not read), e.g. "48% session · 51% week".
function usageSummary(result) {
  if (!result) return 'not read';
  if (result.error) return `could not read: ${result.error}`;
  const limit = limitWindow(result.usage);
  if (limit) return `limit reached${limit.resets ? ` · resets ${limit.resets}` : ''}`;
  return result.usage.map((w) => `${w.percent}% ${shortName(w.name)}`).join(' · ');
}

// Theme chart colours, which VS Code lets a hover use (as color:var(--vscode-…)
// on a span) and which suit light and dark themes alike. The text inside is
// still Markdown, already escaped.
function colored(text, color) {
  return `<span style="color:var(--vscode-charts-${color});">${text}</span>`;
}

function formatLimit({ resets }) {
  return colored(`**Limit reached**${resets ? ` · resets ${escapeMarkdown(resets)}` : ''}`, 'red');
}

// rows: [{ label, active, result }], where result is { usage } or { error }
// or undefined while the first read is still running. An account at its limit
// shows only that and when it resets, in red. The active account comes first,
// in green even at its limit, then the other accounts, then those at their
// limit, named in red; each group keeps its order. Needs a MarkdownString with
// supportHtml for the colours. A row with a switchLink (a command: URI) gets a
// Switch link after its name, unless it is the active account or at its limit
// (switching to it would get nothing done). A row with no result and a
// refreshLink is not being read: it says "not read" and links to Refresh. A row with expired: true (its saved
// token is past 30 days) shows only "Token expired", in red, with a Renew link
// when it has a renewLink; it ranks with the accounts at their limit and has no
// Switch link.
function usageMarkdown(rows) {
  const limitOf = ({ result }) => (result?.usage ? limitWindow(result.usage) : undefined);
  const rank = (r) => (r.active ? 0 : limitOf(r) || r.expired ? 2 : 1);
  const ordered = [0, 1, 2].flatMap((n) => rows.filter((r) => rank(r) === n));
  const blocks = [];
  for (const row of ordered) {
    const { label, active, result, switchLink, expired, renewLink } = row;
    const limit = expired ? undefined : limitOf(row);
    const name = `${active ? '$(check) ' : '$(account) '}**${escapeMarkdown(label)}**`;
    const color = active ? 'green' : limit || expired ? 'red' : undefined;
    const link = !active && !limit && !expired && switchLink ? ` · [Switch](${switchLink})` : '';
    const lines = [`${color ? colored(name, color) : name}${link}`];
    if (expired) lines.push(`- ${colored('**Token expired**', 'red')}${renewLink ? ` · [Renew](${renewLink})` : ''}`);
    else if (!result && row.refreshLink) {
      lines.push(`- not read · open the account menu or [Refresh](${row.refreshLink})`);
    } else if (!result) lines.push('- reading…');
    else if (result.error) lines.push(`- ${escapeMarkdown(result.error)}`);
    else if (limit) lines.push(`- ${formatLimit(limit)}`);
    else for (const w of result.usage) lines.push(`- ${formatWindow(w)}`);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

module.exports = {
  parseUsageText,
  parseRateLimitEvent,
  formatResetTime,
  firstMessage,
  fetchUsage,
  escapeMarkdown,
  formatWindow,
  hourStart,
  isUsageDue,
  usageSummary,
  usageMarkdown,
};
