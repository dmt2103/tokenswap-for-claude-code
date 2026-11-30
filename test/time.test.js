'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { clock, formatClock, formatDay, formatDayTime, parseUsageReset } = require('../src/time');

const at = (month, day, h = 12, m = 0) => new Date(2026, month - 1, day, h, m).getTime();
const NOW = at(11, 30, 21, 0); // Monday, Nov 30 2026, 21:00

test('clock and formatClock write 24-hour HH:MM', () => {
  assert.equal(clock(0, 5), '00:05');
  assert.equal(clock(6, 15), '06:15');
  assert.equal(clock(12, 0), '12:00');
  assert.equal(clock(22, 0), '22:00');
  assert.equal(formatClock(at(11, 27, 19, 10)), '19:10');
});

test('formatDay says today and tomorrow, and the weekday and date otherwise', () => {
  assert.equal(formatDay(at(11, 30, 0, 0), NOW), 'today');
  assert.equal(formatDay(at(11, 30, 23, 59), NOW), 'today');
  assert.equal(formatDay(at(12, 1, 0, 0), NOW), 'tomorrow');
  assert.equal(formatDay(at(12, 2), NOW), 'Wednesday (Dec 2)');
  assert.equal(formatDay(at(11, 29), NOW), 'Sunday (Nov 29)');
  assert.equal(formatDay(new Date(2027, 0, 1).getTime(), at(12, 31)), 'tomorrow');
});

test('formatDayTime puts the day before the time', () => {
  assert.equal(formatDayTime(at(12, 1, 2, 15), NOW), 'tomorrow at 02:15');
  assert.equal(formatDayTime(at(12, 3, 20, 0), NOW), 'Thursday (Dec 3) at 20:00');
});

test('parseUsageReset reads the times /usage writes, in the nearest year', () => {
  assert.equal(parseUsageReset('Dec 2 at 8pm', NOW), at(12, 2, 20, 0));
  assert.equal(parseUsageReset('Nov 27 at 7:10pm', NOW), at(11, 27, 19, 10));
  assert.equal(parseUsageReset('Sept 3, 9:05 AM', NOW), at(9, 3, 9, 5));
  assert.equal(parseUsageReset('12am', NOW), at(11, 30, 0, 0)); // a time alone is today
  assert.equal(parseUsageReset('Jan 2 at 8pm', at(12, 30)), new Date(2027, 0, 2, 20, 0).getTime());
  assert.equal(parseUsageReset('Feb 30 at 1am', NOW), undefined);
  assert.equal(parseUsageReset('Foo 3 at 1am', NOW), undefined);
  assert.equal(parseUsageReset('in 3 hours', NOW), undefined);
  assert.equal(parseUsageReset('13pm', NOW), undefined);
});
