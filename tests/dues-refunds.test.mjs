import test from 'node:test';
import assert from 'node:assert/strict';
import { carriesOurFee, changedPayment, paymentState } from '../supabase/functions/stripe-webhook/refunds.ts';

const event = (type, rest = {}) => ({ type, account: 'acct_1', livemode: false, data: { object: { payment_intent: 'pi_1' } }, ...rest });

test('refund and dispute messages point at their payment', () => {
  for (const type of ['refund.created', 'refund.failed', 'charge.dispute.created', 'charge.dispute.closed']) {
    assert.deepEqual(changedPayment(event(type), false), { account: 'acct_1', intent: 'pi_1' });
  }
  assert.equal(changedPayment(event('checkout.session.completed'), false), null);
  assert.equal(changedPayment(event('refund.created'), true), null, 'a sandbox message never counts with a live key');
  assert.equal(changedPayment(event('refund.created', { account: undefined }), false), null);
  assert.equal(changedPayment(event('refund.created', { data: { object: { payment_intent: '../x' } } }), false), null);
});

test('only refunds that went through and live disputes count', () => {
  assert.deepEqual(paymentState([{ amount: 2000, status: 'succeeded' }, { amount: 500, status: 'succeeded' },
    { amount: 6000, status: 'failed' }, { amount: 1, status: 'pending' }], []), { p_refunded: 2500, p_disputed: false });
  const disputed = (status) => paymentState([], [{ status }]).p_disputed;
  assert.deepEqual(['needs_response', 'under_review', 'lost'].map(disputed), [true, true, true]);
  assert.deepEqual(['won', 'prevented', 'warning_needs_response'].map(disputed), [false, false, false]);
});

test('a dispute that arrives before Stripe creates the fee is still ours', () => {
  assert.equal(carriesOurFee({ application_fee: null, application_fee_amount: 500 }), true);
  assert.equal(carriesOurFee({ application_fee: 'fee_1', application_fee_amount: 500 }), true);
  assert.equal(carriesOurFee({ application_fee: null, application_fee_amount: null }), false);
  assert.equal(carriesOurFee(null), false);
});
