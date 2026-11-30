'use strict';

// Wake times: at each time in `claudeAccounts.wakeTimes` (local "HH:MM"), every
// account gets one tiny Haiku turn, which starts its 5-hour session window then.
// Every window of the editor checks the clock each minute; the first to find a
// time due claims it with a file in the extension's global storage, which all
// windows share, so the accounts are woken once per time however many are open.
// While that window sends, the claim file holds when it last said so (ms; the
// content rather than the file's mtime, which file systems keep differently);
// it says "done" once every account was woken. A window that closes or reloads
// halfway stops renewing it, and another window takes it over once it is
// CLAIM_STALE_MS old.

const fs = require('node:fs');
const path = require('node:path');
const { clock } = require('./time');

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
// A time missed while the editor was closed or the machine asleep is caught up
// within this long; later, the window it would have started is mostly gone.
const WAKE_GRACE_MS = 60 * 60 * 1000;
// Accounts whose turn failed (offline just after a wake from sleep, a timeout)
// are tried again this often while the time's grace lasts.
const WAKE_RETRY_MS = 2 * 60 * 1000;
// Longer than a retry wait plus a few turns, so a window still sending keeps its claim.
const CLAIM_STALE_MS = 10 * 60 * 1000;
// Claim files older than this are deleted when a new time is claimed.
const CLAIM_KEEP_MS = 2 * 24 * 60 * 60 * 1000;
// A plan's session window: a turn starts one this long if none is running.
const SESSION_MS = 5 * 60 * 60 * 1000;
const CLAIM_PREFIX = 'wake-';
const DONE = 'done';

// Valid "HH:MM" entries as [hour, minute], sorted, without repeats; others are dropped.
function parseWakeTimes(list) {
  const minutes = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const m = TIME.exec(String(raw).trim());
    if (m) minutes.add(Number(m[1]) * 60 + Number(m[2]));
  }
  return [...minutes].sort((a, b) => a - b).map((n) => [Math.floor(n / 60), n % 60]);
}

// ms of each wake time on the day `dayOffset` days from now's (local, so 06:30
// stays 06:30 across a change of clocks).
function slotsOn(times, now, dayOffset) {
  return times.map(([hour, minute]) => {
    const day = new Date(now);
    day.setDate(day.getDate() + dayOffset);
    return day.setHours(hour, minute, 0, 0);
  });
}

// The time due at `now` (ms of that occurrence), or undefined: the latest wake
// time that has passed less than WAKE_GRACE_MS ago, yesterday's 23:30 included.
function dueWakeSlot(times, now) {
  let due;
  for (const slot of [...slotsOn(times, now, -1), ...slotsOn(times, now, 0)]) {
    if (slot <= now && now - slot < WAKE_GRACE_MS && (due === undefined || slot > due)) due = slot;
  }
  return due;
}

// The next wake time (ms) if it comes within one session window, else
// undefined: a turn sent now would start a window that runs past it, and that
// time would wake nothing.
function upcomingWake(times, now) {
  let next;
  for (const slot of [...slotsOn(times, now, 0), ...slotsOn(times, now, 1)]) {
    if (slot > now && slot - now <= SESSION_MS && (next === undefined || slot < next)) next = slot;
  }
  return next;
}

const claimFile = (dir, slot) => path.join(dir, `${CLAIM_PREFIX}${slot}`);

// True for the window that may send `slot`: the first to create its claim file
// (the exclusive flag fails for every later caller), or one taking over a claim
// left unrenewed for CLAIM_STALE_MS. Two windows taking over the same stale
// claim at once can both win; that costs one more turn per account, no more.
// dir is created if missing.
function claimWake(dir, slot, now = Date.now()) {
  fs.mkdirSync(dir, { recursive: true });
  const file = claimFile(dir, slot);
  try {
    fs.writeFileSync(file, String(now), { flag: 'wx' });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const held = fs.readFileSync(file, 'utf8');
    // An empty file is one being written this moment: taken.
    if (held === DONE || held === '' || now - Number(held) < CLAIM_STALE_MS) return false;
    fs.writeFileSync(file, String(now));
  }
  clearOldClaims(dir, now);
  return true;
}

// Renews a claim while its window sends or waits to try failed accounts again.
function holdWake(dir, slot, now = Date.now()) {
  fs.writeFileSync(claimFile(dir, slot), String(now));
}

function finishWake(dir, slot) {
  fs.writeFileSync(claimFile(dir, slot), DONE);
}

// Best effort: the time is claimed already, so a file that cannot go now goes later.
function clearOldClaims(dir, now) {
  try {
    for (const name of fs.readdirSync(dir)) {
      const claimed = Number(name.slice(CLAIM_PREFIX.length));
      if (name.startsWith(CLAIM_PREFIX) && now - claimed > CLAIM_KEEP_MS) fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    // another window may be clearing the same files
  }
}

// The choices of the wake time picker: every quarter hour of the day, 00:00 to
// 23:45, plus any time already set off that grid (typed into settings.json),
// so picking keeps it. As [hour, minute], sorted.
function wakeTimeChoices(current = []) {
  const minutes = new Set(current.map(([h, m]) => h * 60 + m));
  for (let n = 0; n < 24 * 60; n += 15) minutes.add(n);
  return [...minutes].sort((a, b) => a - b).map((n) => [Math.floor(n / 60), n % 60]);
}

// "06:30, 11:35": as the times are typed, kept in the setting and shown.
function formatWakeTimes(times) {
  return times.map(([h, m]) => clock(h, m)).join(', ');
}

module.exports = {
  WAKE_GRACE_MS,
  WAKE_RETRY_MS,
  CLAIM_STALE_MS,
  parseWakeTimes,
  dueWakeSlot,
  upcomingWake,
  claimWake,
  holdWake,
  finishWake,
  formatWakeTimes,
  wakeTimeChoices,
};
