import test from 'node:test';
import assert from 'node:assert/strict';
import { rsvpLines } from '../src/lib/rsvp.ts';

test('a regular who has not answered is told they are going', () => {
  assert.equal(rsvpLines(null, false).title, 'You’re going');
  assert.match(rsvpLines(null, false).detail, /unless you say otherwise/);
  assert.deepEqual(rsvpLines('in', false), { title: 'You’re going', detail: null });
  assert.equal(rsvpLines('out', false).title, 'You can’t make it');
});

test('someone who owes dues is not promised a table', () => {
  assert.match(rsvpLines(null, true).detail, /once your dues are paid/);
  assert.equal(rsvpLines('out', true).title, 'You can’t make it');
});
