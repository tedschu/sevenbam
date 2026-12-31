// Receives messages from Stripe about payments on organizers' accounts. This is
// the only place a card payment is recorded.
//
// Stripe repeats a message until it gets a 2xx answer, for up to three days, so
// anything that might work later must answer with an error.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from '@supabase/supabase-js';

import { paymentFrom } from './payment.ts';
import { isFromStripe } from './signature.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET');
  const key = Deno.env.get('STRIPE_SECRET_KEY');
  if (!secret || !key) return new Response('Not configured', { status: 501 });

  const body = await req.text();
  if (!(await isFromStripe(body, req.headers.get('stripe-signature'), secret))) {
    return new Response('Bad signature', { status: 400 });
  }

  const event = JSON.parse(body);
  const payment = paymentFrom(event, /^[sr]k_live_/.test(key));
  if (!payment) return new Response('Ignored');

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  );
  const { data, error } = await supabase.rpc('settle_dues_checkout', payment);
  if (error) {
    console.error('Could not record a payment', event.id, error.code, error.message);
    return new Response('Not recorded', { status: 500 });
  }
  return new Response(data as string);
});
