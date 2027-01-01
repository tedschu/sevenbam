type Event = { type?: string; account?: string; livemode?: boolean; data?: { object?: Record<string, unknown> } };

const Changes = ['refund.created', 'refund.updated', 'refund.failed',
  'charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed'];

/** The payment whose refund or dispute changed, or null for any other message. */
export function changedPayment(event: Event, live: boolean) {
  const intent = event.data?.object?.payment_intent;
  if (!event.type || !Changes.includes(event.type) || event.livemode !== live || !event.account) return null;
  return typeof intent === 'string' && /^pi_\w+$/.test(intent) ? { account: event.account, intent } : null;
}

// An inquiry (warning_*) has taken no money, and a won or prevented dispute is over.
const Disputed = ['needs_response', 'under_review', 'appeal_needs_response', 'appeal_under_review', 'lost'];

/** Only refunds that went through count, so one that fails later is taken off again. */
export function paymentState(refunds: { amount: number; status: string }[], disputes: { status: string }[]) {
  return {
    p_refunded: refunds.filter((r) => r.status === 'succeeded').reduce((total, r) => total + r.amount, 0),
    p_disputed: disputes.some((d) => Disputed.includes(d.status)),
  };
}

/**
 * Whether a charge is one of ours. Stripe sets the fee's amount with the charge
 * but creates the fee itself a moment later, so the amount is what to go by.
 */
export const carriesOurFee = (charge: { application_fee: string | null; application_fee_amount: number | null } | null) =>
  Boolean(charge?.application_fee || charge?.application_fee_amount);
