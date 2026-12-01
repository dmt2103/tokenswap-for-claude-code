'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  WAKE_GRACE_MS,
  CLAIM_STALE_MS,
  parseWakeTimes,
  dueWakeSlot,
  wakeInHour,
  claimWake,
  holdWake,
  finishWake,
  formatWakeTimes,
  wakeTimeChoices,
} = require('../src/wake');

const at = (h, m, s = 0) => new Date(2026, 11, 1, h, m, s).getTime();

test('parseWakeTimes keeps valid HH:MM times, sorted and once each', () => {
  assert.deepEqual(parseWakeTimes(['11:30', '06:30', ' 06:30 ', '6:30', '24:00', '07:60', 'x', 7]), [
    [6, 30],
    [11, 30],
  ]);
  assert.deepEqual(parseWakeTimes(undefined), []);
  assert.deepEqual(parseWakeTimes('06:30'), []);
});

test('dueWakeSlot is due from the time until an hour after it', () => {
  const times = parseWakeTimes(['06:30']);
  assert.equal(dueWakeSlot(times, at(6, 29, 59)), undefined);
  assert.equal(dueWakeSlot(times, at(6, 30)), at(6, 30));
  assert.equal(dueWakeSlot(times, at(7, 29, 59)), at(6, 30));
  assert.equal(dueWakeSlot(times, at(6, 30) + WAKE_GRACE_MS), undefined);
  assert.equal(dueWakeSlot([], at(6, 30)), undefined);
});

test('dueWakeSlot picks the latest time passed when two are within the hour', () => {
  const times = parseWakeTimes(['06:30', '06:45', '11:30']);
  assert.equal(dueWakeSlot(times, at(6, 50)), at(6, 45));
  assert.equal(dueWakeSlot(times, at(11, 31)), at(11, 30));
  assert.equal(dueWakeSlot(times, at(9, 0)), undefined);
});

test('dueWakeSlot catches a time just before midnight after midnight too', () => {
  const times = parseWakeTimes(['23:50']);
  assert.equal(dueWakeSlot(times, at(23, 55)), at(23, 50));
  assert.equal(dueWakeSlot(times, new Date(2026, 11, 2, 0, 10).getTime()), at(23, 50));
  assert.equal(dueWakeSlot(times, new Date(2026, 11, 2, 0, 50).getTime()), undefined);
});

test('wakeInHour gives a wake time within the clock hour, from its start', () => {
  const times = parseWakeTimes(['06:00', '11:30', '23:45']);
  assert.equal(wakeInHour(times, at(6, 0)), at(6, 0));
  assert.equal(wakeInHour(times, at(11, 0)), at(11, 30));
  assert.equal(wakeInHour(times, at(5, 0)), undefined, 'a wake time in the next hour does not count');
  assert.equal(wakeInHour(times, at(7, 0)), undefined, 'nor one in the hour before');
  assert.equal(wakeInHour(times, at(23, 0)), at(23, 45));
  assert.equal(wakeInHour(parseWakeTimes(['00:00']), at(23, 0)), undefined, "tomorrow's 00:00 is the next hour");
  assert.equal(wakeInHour([], at(6, 0)), undefined);
});

function withDir(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenswap-wake-'));
  try {
    run(path.join(root, 'storage'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('claimWake lets only the first caller claim a time and clears old claims', () => {
  withDir((dir) => {
    const now = Date.now();
    const old = now - 3 * 24 * 60 * 60 * 1000;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `wake-${old}`), 'done');
    fs.writeFileSync(path.join(dir, 'other-file'), '');
    assert.equal(claimWake(dir, now, now), true);
    assert.equal(claimWake(dir, now, now), false);
    assert.equal(claimWake(dir, now + 1, now), true);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['other-file', `wake-${now + 1}`, `wake-${now}`].sort());
  });
});

test('a claim left unrenewed is taken over once stale; a finished one never', () => {
  withDir((dir) => {
    const slot = at(6, 30);
    const t = slot + 1000;
    assert.equal(claimWake(dir, slot, t), true);
    assert.equal(claimWake(dir, slot, t + CLAIM_STALE_MS - 1), false);
    assert.equal(claimWake(dir, slot, t + CLAIM_STALE_MS), true); // taken over at t + stale
    holdWake(dir, slot, t + 2 * CLAIM_STALE_MS - 1); // the window sending renews it
    assert.equal(claimWake(dir, slot, t + 2 * CLAIM_STALE_MS), false);
    finishWake(dir, slot);
    assert.equal(claimWake(dir, slot, t + 100 * CLAIM_STALE_MS), false);
  });
});

test('formatWakeTimes writes the times as HH:MM', () => {
  assert.equal(formatWakeTimes(parseWakeTimes(['11:35', '06:05'])), '06:05, 11:35');
});

test('wakeTimeChoices offers every quarter hour and keeps a time set off that grid', () => {
  const grid = wakeTimeChoices();
  assert.equal(grid.length, 96);
  assert.deepEqual(grid[0], [0, 0]);
  assert.deepEqual(grid[1], [0, 15]);
  assert.deepEqual(grid[95], [23, 45]);
  const withOdd = wakeTimeChoices(parseWakeTimes(['06:20', '06:15']));
  assert.equal(withOdd.length, 97);
  assert.deepEqual(withOdd.slice(25, 28), [[6, 15], [6, 20], [6, 30]]);
});
