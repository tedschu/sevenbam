import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { checkoutRequest } from '../supabase/functions/dues-checkout/request.ts';
import { paymentFrom } from '../supabase/functions/stripe-webhook/payment.ts';
import { isFromStripe } from '../supabase/functions/stripe-webhook/signature.ts';

const id = '11111111-2222-3333-4444-555555555555';
const attempt = {
  checkout: id, kind: 'regular', amount_cents: 8500, fee_cents: 425, expires_at: '2027-01-01T00:35:00.500Z',
  league: 'league-1', league_name: 'Prairie Winds', season_name: 'Winter',
};

test('the payment page charges the stored price and our fee', () => {
  const sent = Object.fromEntries(checkoutRequest(attempt, 'season-1', 'lena@example.com', 'https://app.test', false));
  assert.equal(sent['line_items[0][price_data][unit_amount]'], '8500');
  assert.equal(sent['payment_intent_data[application_fee_amount]'], '425');
  assert.equal(sent['payment_intent_data[receipt_email]'], 'lena@example.com');
  assert.equal(sent.client_reference_id, id);
  assert.equal(sent.expires_at, '1798763700');
  assert.equal(sent.success_url, 'https://app.test/leagues?payDues=league-1&paid=season-1');
  assert.equal(sent.cancel_url, 'https://app.test/leagues?payDues=league-1');
  const phone = checkoutRequest(attempt, 'season-1', undefined, 'https://app.test', true);
  assert.equal(phone.get('success_url'), 'https://app.test/dues-return.html?paid=season-1');
  assert.equal(phone.has('customer_email'), false);
});

const event = (session = {}, rest = {}) => ({
  type: 'checkout.session.completed', account: 'acct_1', livemode: false,
  data: { object: { id: 'cs_1', client_reference_id: id, payment_status: 'paid', currency: 'usd',
    amount_total: 8500, payment_intent: 'pi_1', ...session } }, ...rest,
});

test('only a finished payment for one of our attempts is recorded', () => {
  assert.deepEqual(paymentFrom(event(), false), {
    p_checkout: id, p_account: 'acct_1', p_session: 'cs_1', p_payment_intent: 'pi_1', p_amount: 8500,
  });
  assert.equal(paymentFrom(event({ payment_status: 'unpaid' }), false), null);
  assert.equal(paymentFrom(event({ client_reference_id: null }), false), null);
  assert.equal(paymentFrom(event({ client_reference_id: 'someone-else' }), false), null);
  assert.equal(paymentFrom(event({ currency: 'cad' }), false), null);
  assert.equal(paymentFrom(event({}, { type: 'checkout.session.expired' }), false), null);
  assert.equal(paymentFrom(event(), true), null, 'a sandbox message never counts with a live key');
  assert.equal(paymentFrom(event({}, { livemode: true }), false), null);
});

test('a message must carry a fresh signature made with our secret', async () => {
  const body = '{"id":"evt_1"}';
  const now = 1_800_000_000_000;
  const sign = (time, secret = 'whsec_right', text = body) =>
    createHmac('sha256', secret).update(`${time}.${text}`).digest('hex');
  const t = now / 1000;
  const check = (header, text = body) => isFromStripe(text, header, 'whsec_right', now);
  assert.equal(await check(`t=${t},v1=${sign(t)}`), true);
  assert.equal(await check(`t=${t},v1=${sign(t, 'whsec_old')},v1=${sign(t)},v0=abc,secret=x`), true);
  assert.equal(await check(`t=${t},v1=${sign(t, 'whsec_wrong')}`), false);
  assert.equal(await check(`t=${t},v0=${sign(t)}`), false);
  assert.equal(await check(`t=${t},v1=${sign(t)}`, '{"id":"evt_2"}'), false);
  assert.equal(await check(`t=${t - 301},v1=${sign(t - 301)}`), false);
  assert.equal(await check(`t=${t - 299},v1=${sign(t - 299)}`), true);
  assert.equal(await check(`v1=${sign(t)}`), false);
  assert.equal(await check(null), false);
  assert.equal(await isFromStripe(body, `t=${t},v1=${sign(t, '')}`, '', now), false);
});
