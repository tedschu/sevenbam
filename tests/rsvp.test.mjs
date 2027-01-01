import test from 'node:test';
import assert from 'node:assert/strict';
import { rsvpFor } from '../src/lib/rsvp.ts';

test('a regular is going whether or not they have answered, and can only back out', () => {
  for (const mine of [null, 'in']) {
    assert.equal(rsvpFor(mine, false).title, 'You’re going');
    assert.equal(rsvpFor(mine, false).action, 'Can’t make it');
    assert.equal(rsvpFor(mine, false).next, 'out');
  }
});

test('someone who backed out can come back', () => {
  assert.equal(rsvpFor('out', false).title, 'You’re not going');
  assert.equal(rsvpFor('out', false).next, 'in');
});

test('someone who owes dues is not promised a table', () => {
  assert.match(rsvpFor(null, true).detail, /once your dues are paid/);
});
