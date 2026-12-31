export type Attempt = {
  checkout: string;
  kind: string;
  amount_cents: number;
  fee_cents: number;
  expires_at: string;
  league: string;
  league_name: string;
  season_name: string;
};

const places: Record<string, string> = {
  regular: 'regular place',
  shared: 'shared seat',
  substitute: 'substitute place',
};

/**
 * What Stripe needs to open a payment page. Every value comes from the database,
 * and the same attempt always produces the same request, so a retry with the same
 * idempotency key gets the same page back.
 */
export function checkoutRequest(attempt: Attempt, season: string, email: string | undefined, origin: string, native: boolean) {
  const back = native
    ? `${origin}/dues-return.html`
    : `${origin}/leagues?payDues=${encodeURIComponent(attempt.league)}`;
  const fields: Record<string, string> = {
    mode: 'payment',
    'allowed_payment_method_types[0]': 'card',
    client_reference_id: attempt.checkout,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': String(attempt.amount_cents),
    'line_items[0][price_data][product_data][name]':
      `${attempt.league_name}: ${attempt.season_name}, ${places[attempt.kind] ?? attempt.kind}`,
    'payment_intent_data[application_fee_amount]': String(attempt.fee_cents),
    expires_at: String(Math.floor(Date.parse(attempt.expires_at) / 1000)),
    success_url: `${back}${native ? '?' : '&'}paid=${encodeURIComponent(season)}`,
    cancel_url: back,
  };
  if (email) {
    fields.customer_email = email;
    // With this set, Stripe emails a receipt for live payments.
    fields['payment_intent_data[receipt_email]'] = email;
  }
  return new URLSearchParams(fields);
}
