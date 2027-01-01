type Event = {
  type?: string;
  account?: string;
  livemode?: boolean;
  data?: { object?: Record<string, unknown> };
};

const Finished = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'];
const Uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The payment an event reports, or null if there is nothing to record. A finished
 * page is not enough: `payment_status` has to say the money was taken. Events can
 * also come from pages this app did not open, which carry no attempt id of ours.
 */
export function paymentFrom(event: Event, live: boolean) {
  const session = event.data?.object;
  if (!event.type || !Finished.includes(event.type) || !session || event.livemode !== live) return null;
  const checkout = session.client_reference_id;
  if (session.payment_status !== 'paid' || session.currency !== 'usd') return null;
  if (typeof checkout !== 'string' || !Uuid.test(checkout)) return null;
  return {
    p_checkout: checkout,
    p_account: event.account ?? null,
    p_session: session.id as string,
    p_payment_intent: (session.payment_intent as string | null) ?? null,
    p_amount: session.amount_total as number,
  };
}
