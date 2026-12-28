import test from 'node:test';
import assert from 'node:assert/strict';
import { organizerAttendance } from '../src/lib/organizer-attendance.ts';

const answers = Object.freeze({ going: 6, confirmed: 0, not_going: 1, mine: 'out' });
const regulars = new Set(['returning']);
const returning = { id: 'returning', seated_at: 1 };

test('a returning regular is in only until the confirmed seat is released', () => {
  const seated = organizerAttendance(answers, { people: [returning] }, regulars);
  assert.deepEqual(seated, { ...answers, going: 7, confirmed: 1, not_going: 0 });
  const released = { ...returning, seated_at: null };
  assert.deepEqual(organizerAttendance(answers, { people: [released] }, regulars), answers);
  assert.equal(answers.mine, 'out');
});

test('a substitute who is not a regular leaves the decline count unchanged', () => {
  const people = [{ id: 'sub', seated_at: 2 }, { id: 'available', seated_at: null }];
  assert.deepEqual(organizerAttendance(answers, { people }, regulars),
    { ...answers, going: 7, confirmed: 1 });
});

test('missing attendance stays unknown', () => {
  assert.equal(organizerAttendance(undefined, { people: [returning] }, regulars), undefined);
});

test('upcoming and past meetups keep attendance counts when pool data is unavailable', () => {
  assert.deepEqual(organizerAttendance(answers, null, regulars), answers);
  assert.deepEqual(organizerAttendance(answers, undefined, regulars), answers);
});
