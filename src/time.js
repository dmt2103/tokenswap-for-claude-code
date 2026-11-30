'use strict';

// How the extension writes days and times, everywhere it shows one: a time is
// "19:10" (24-hour, HH:MM, as wake times are typed); a day is "today",
// "tomorrow" or "Tuesday (Dec 1)"; both together are "tomorrow at 20:00".
// Local time, in English like the rest of the interface. Days are worked out
// when they are shown, so "tomorrow" never goes stale.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 24 * 60 * 60 * 1000;

// "06:15", "19:10".
function clock(hours, minutes) {
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

// "19:10".
function formatClock(ms) {
  const d = new Date(ms);
  return clock(d.getHours(), d.getMinutes());
}

// Local midnight of the day ms falls in.
function dayStart(ms) {
  return new Date(ms).setHours(0, 0, 0, 0);
}

// "today", "tomorrow", or "Tuesday (Dec 1)" for any other day. Rounded,
// since a day the clocks change on is 23 or 25 hours long.
function formatDay(ms, now = Date.now()) {
  const days = Math.round((dayStart(ms) - dayStart(now)) / DAY_MS);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  const d = new Date(ms);
  return `${WEEKDAYS[d.getDay()]} (${MONTHS[d.getMonth()]} ${d.getDate()})`;
}

// "tomorrow at 20:00".
function formatDayTime(ms, now = Date.now()) {
  return `${formatDay(ms, now)} at ${formatClock(ms)}`;
}

// A reset time as /usage writes it ("Nov 27 at 7:10pm", "Dec 2 at 8pm", or a
// time alone, "7:10pm", for today) as ms, or undefined when it reads otherwise.
// /usage writes no year, so it is the one that puts the date nearest to now (a
// reset is at most a week away).
const USAGE_RESET = /^(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i;

function parseUsageReset(text, now = Date.now()) {
  const m = USAGE_RESET.exec(String(text ?? '').trim());
  if (!m) return undefined;
  const hour12 = Number(m[3]);
  const minutes = Number(m[4] ?? 0);
  if (hour12 < 1 || hour12 > 12 || minutes > 59) return undefined;
  const hours = (hour12 % 12) + (m[5].toLowerCase() === 'p' ? 12 : 0);
  if (!m[1]) return new Date(now).setHours(hours, minutes, 0, 0);
  const month = MONTHS.findIndex((name) => name.toLowerCase() === m[1].toLowerCase());
  const date = Number(m[2]);
  if (month < 0) return undefined;
  const year = new Date(now).getFullYear();
  return [year - 1, year, year + 1]
    .map((y) => new Date(y, month, date, hours, minutes))
    .filter((d) => d.getDate() === date) // Feb 30 is not a day
    .map((d) => d.getTime())
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
}

module.exports = { clock, formatClock, formatDay, formatDayTime, parseUsageReset };
