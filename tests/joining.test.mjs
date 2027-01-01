import assert from 'node:assert/strict';
import test from 'node:test';

import { joiningChoices, playerCounts } from '../src/lib/joining.ts';

const dollars = (cents) => `$${cents / 100}`;
const prices = (dues) => joiningChoices(dues, dollars).map((choice) => choice.price);

test('each way of playing shows its own dues', () => {
  assert.deepEqual(joiningChoices(null, dollars).map((choice) => choice.as), ['regular', 'substitute']);
  assert.deepEqual(prices({ regular: 10000, substitute: 2500 }), ['Season dues: $100', 'Season dues: $25']);
  assert.deepEqual(prices({ regular: 10000, substitute: null }), ['Season dues: $100', 'No season dues']);
  assert.deepEqual(prices(null), [null, null]);
});

test('regulars and substitutes are counted apart', () => {
  const member = (is_regular, is_substitute) => ({ is_regular, is_substitute });
  // A regular who also takes open seats is a regular, and an organizer who does not play is neither.
  assert.deepEqual(playerCounts([member(true, false), member(true, true), member(false, true), member(false, false)]), { regulars: 2, substitutes: 1 });
});
