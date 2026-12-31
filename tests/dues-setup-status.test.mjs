import test from 'node:test';
import assert from 'node:assert/strict';
import { setupStatus } from '../supabase/functions/payments-setup/status.ts';

const account = (card, entries) => ({
  id: 'acct_test',
  configuration: { merchant: { capabilities: { card_payments: { status: card } } } },
  requirements: entries === undefined ? null : { entries },
});
const due = (from, status) => ({ awaiting_action_from: from, minimum_deadline: { status } });

test('an active card capability is ready, even with details due later', () => {
  assert.equal(setupStatus(account('active', [due('user', 'eventually_due')])), 'ready');
});
test('details due from the organizer mean setup is not finished', () => {
  assert.equal(setupStatus(account('restricted', [due('user', 'past_due')])), 'action_needed');
  assert.equal(setupStatus(account('pending', [due('stripe', 'past_due'), due('user', 'currently_due')])), 'action_needed');
});
test('only Stripe left to act means it is reviewing', () => {
  assert.equal(setupStatus(account('pending', [due('stripe', 'currently_due')])), 'reviewing');
  assert.equal(setupStatus(account('pending', [])), 'reviewing');
});
test('missing details never count as finished', () => {
  assert.equal(setupStatus(account('pending', undefined)), 'action_needed');
  assert.equal(setupStatus({ id: 'acct_test' }), 'action_needed');
});
