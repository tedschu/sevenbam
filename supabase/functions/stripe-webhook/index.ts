// Receives messages from Stripe about payments on organizers' accounts. This is
// the only place a card payment, refund or dispute is recorded.
//
// Stripe repeats a message until it gets a 2xx answer, for up to three days, so
// anything that might work later must answer with an error.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { reported } from '../_shared/report-errors.ts';
import { disputeEmail } from './dispute-email.ts';
import { paymentFrom } from './payment.ts';
import { carriesOurFee, changedPayment, paymentState } from './refunds.ts';
import { isFromStripe } from './signature.ts';
import { stripe } from './stripe.ts';

type Intent = { latest_charge: { application_fee: string | null; application_fee_amount: number | null } | null };
type List<T> = { data: T[] };
type Fee = { amount: number; amount_refunded: number };
type Dispute = { status: string; evidence_details: { due_by: number | null } | null };

/** One email per payment, to whoever receives the dues. Throws if it should be tried again. */
async function emailAboutDispute(supabase: SupabaseClient, account: string, intent: string, dispute: Dispute) {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM');
  const origin = Deno.env.get('APP_ORIGIN');
  if (!key || !from || !origin) return console.error('Dispute email is not configured');

  const { data, error } = await supabase.rpc('claim_dispute_email', { p_account: account, p_payment_intent: intent });
  if (error) throw new Error(`${error.code} ${error.message}`);
  const mail = data?.[0];
  if (!mail) return;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `dues-dispute/${mail.checkout}` },
      body: JSON.stringify({ from, to: [mail.email], ...disputeEmail(mail, dispute.evidence_details?.due_by ?? null, origin) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Resend ${response.status}`);
  } catch (cause) {
    await supabase.rpc('release_dispute_email', { p_checkout: mail.checkout });
    throw cause;
  }
}

Deno.serve(reported('stripe-webhook', async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!secret || !key) return new Response('Not configured', { status: 501 });

  const body = await req.text();
  if (!(await isFromStripe(body, req.headers.get('stripe-signature'), secret))) {
    return new Response('Bad signature', { status: 400 });
  }

  const event = JSON.parse(body);
  const live = /^[sr]k_live_/.test(key);
  const payment = paymentFrom(event, live);
  const change = changedPayment(event, live);
  if (!payment && !change) return new Response('Ignored');

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );

  if (change) {
    try {
      // Messages can arrive late or out of order, so ask how things stand now.
      const { account, intent } = change;
      const [found, refunds, disputes] = await Promise.all([
        stripe<Intent>(key, `/payment_intents/${intent}?expand[]=latest_charge`, account),
        stripe<List<{ amount: number; status: string }>>(key, `/refunds?payment_intent=${intent}&limit=100`, account),
        stripe<List<Dispute>>(key, `/disputes?payment_intent=${intent}&limit=100`, account),
      ]);
      // Organizers can take other payments on the same account. Ours carry our fee.
      if (!carriesOurFee(found.latest_charge)) return new Response('Ignored');
      const { data, error } = await supabase.rpc('sync_dues_charge', {
        p_account: account, p_payment_intent: intent, ...paymentState(refunds.data, disputes.data),
      });
      if (error) throw new Error(`${error.code} ${error.message}`);
      // The message about the payment itself may still be on its way. Stripe retries
      // after any refusal, and this one is expected, so it is not saved as an error.
      if (data === 'unknown') return new Response('Not recorded yet', { status: 409 });
      if (data === 'refunded') {
        // Stripe keeps a platform's fee on refunds unless the platform returns it.
        // It never gives back more than was taken, so a repeat is safe.
        const fee = found.latest_charge?.application_fee;
        if (!fee) throw new Error('The fee is not ready yet');
        const { amount, amount_refunded } = await stripe<Fee>(key, `/application_fees/${fee}`);
        if (amount_refunded < amount) await stripe(key, `/application_fees/${fee}/refunds`, undefined, 'POST');
      }
      // Last, so a failed email never holds up the record itself.
      const waiting = disputes.data.find((d) => d.status === 'needs_response');
      if (waiting) await emailAboutDispute(supabase, account, intent, waiting);
      return new Response(data as string);
    } catch (cause) {
      console.error('Could not record a change', event.id, cause instanceof Error ? cause.message : cause);
      return new Response('Not recorded', { status: 500 });
    }
  }

  const { data, error } = await supabase.rpc('settle_dues_checkout', payment!);
  if (error) {
    console.error('Could not record a payment', event.id, error.code, error.message);
    return new Response('Not recorded', { status: 500 });
  }
  return new Response(data as string);
}));
