import test from 'node:test';
import assert from 'node:assert/strict';
import { nextCheck } from '../src/lib/dues-check.ts';

test('a review is checked again by itself, then stops', () => {
  assert.equal(nextCheck('reviewing', true, 0), 5000);
  assert.equal(nextCheck('reviewing', true, 23), 5000);
  assert.equal(nextCheck('reviewing', true, 24), null);
});

test('nothing else is checked again', () => {
  for (const status of ['not_started', 'action_needed', 'ready', undefined]) assert.equal(nextCheck(status, true, 0), null);
  assert.equal(nextCheck('reviewing', false, 0), null, 'only the organizer who gets the money may ask Stripe');
});
