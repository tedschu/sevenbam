import test from 'node:test';
import assert from 'node:assert/strict';
import { setupStatus } from '../supabase/functions/payments-setup/status.ts';

// Stripe can restrict an account without listing anything as due.
const account = (status) => ({
  id: 'acct_test',
  requirements: { entries: [] },
  configuration: { merchant: { capabilities: { card_payments: { status } } } },
});

test('only an active card capability is ready', () => {
  assert.equal(setupStatus(account('active')), 'ready');
});
test('only a pending capability means Stripe is reviewing', () => {
  assert.equal(setupStatus(account('pending')), 'reviewing');
});
test('a restricted or unsupported account goes back to Stripe', () => {
  assert.equal(setupStatus(account('restricted')), 'action_needed');
  assert.equal(setupStatus(account('unsupported')), 'action_needed');
});
test('a missing answer never counts as finished', () => {
  assert.equal(setupStatus(account(undefined)), 'action_needed');
  assert.equal(setupStatus({ id: 'acct_test' }), 'action_needed');
});
