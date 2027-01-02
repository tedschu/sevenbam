import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartBars, checkText, dayLabel, longChange, shortChange } from '../src/lib/site-health-math.ts';

test('a change says how much, and never divides by zero', () => {
  assert.equal(shortChange(24, 17, 'm/m'), '+41% m/m');
  assert.equal(shortChange(3, 4, 'w/w'), '-25% w/w');
  assert.equal(shortChange(5, 0, 'm/m'), 'New');
  assert.equal(shortChange(0, 0, 'm/m'), 'No change');
  assert.equal(shortChange(34, undefined, ''), 'Too early');
  assert.equal(longChange(24, 17), '+41% from 17');
  assert.equal(longChange(0, 4), '-100% from 4');
  assert.equal(longChange(4, 0), 'Up from 0');
});

test('dates do not slip a day or miss a year end', () => {
  assert.equal(dayLabel('2026-08-10'), 'Aug 10');
  assert.equal(dayLabel('2026-12-31', 1), 'Jan 1');
});

const health = {
  start: '2026-08-10',
  daily: { active: Array.from({ length: 40 }, (_, i) => i), new: Array(40).fill(1) },
  weekly_active: [6, 9, 12, 15, 18, 20],
};

test('days and weeks cover the chosen range', () => {
  const days = chartBars(health, 'active', '30', false);
  assert.equal(days.length, 30);
  assert.deepEqual([days[0], days[29]], [{ count: 10, label: 'Aug 20' }, { count: 39, label: 'Sep 18' }]);
  assert.deepEqual(chartBars(health, 'active', '30', true).map((bar) => bar.count), [9, 12, 15, 18, 20]);
  assert.deepEqual(chartBars(health, 'new', 'all', true).map((bar) => bar.count), [7, 7, 7, 7, 7, 5]);
  assert.equal(chartBars(health, 'new', '90', false).length, 40);
});

test('each check has fixed wording', () => {
  assert.deepEqual(checkText({ key: 'emails', count: 101, oldest: '2026-09-03T18:00:00Z', dismissed: false }),
    { title: 'Meetup emails', detail: '101 unsent. Oldest: Sep 3.' });
  assert.equal(checkText({ key: 'stripe', count: 1, oldest: null, dismissed: false }).detail, '1 not ready.');
  assert.equal(checkText({ key: 'weekly', count: 2, oldest: '2027-01-08T14:00:00Z', dismissed: false }).detail, '2 not sent.');
});
