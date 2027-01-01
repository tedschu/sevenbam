import test from 'node:test';
import assert from 'node:assert/strict';
import { dateOfDay, expandDates } from '../src/lib/recurrence.ts';

test('a picked day is read on this device\'s own calendar', () => {
  const day = dateOfDay('2027-03-14');
  assert.deepEqual([day.getFullYear(), day.getMonth(), day.getDate(), day.getHours()], [2027, 2, 14, 0]);
  assert.equal(dateOfDay(''), null);
  assert.equal(dateOfDay('2027-02-31'), null);
});

test('repeating still counts from the picked day', () => {
  assert.deepEqual(expandDates('2027-03-09', '2027-03-23', 'weekly').dates, ['2027-03-09', '2027-03-16', '2027-03-23']);
});
