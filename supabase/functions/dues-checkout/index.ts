// Opens Stripe's payment page for a player's season dues. It never marks anyone
// as paid. That happens in stripe-webhook, once Stripe confirms the money.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { withSupabase } from '@supabase/server';

import { reported } from '../_shared/report-errors.ts';
import { type Attempt, checkoutRequest } from './request.ts';

const StripeUrl = 'https://api.stripe.com/v1/checkout/sessions';
const StripeVersion = '2026-12-16.endive';
const TimeoutMs = 15_000;

type Begun = Attempt & {
  outcome: 'pay' | 'already_paid' | 'not_available';
  account: string;
  session: string | null;
  matches: boolean;
};
type Session = { id: string; status: 'open' | 'complete' | 'expired'; url: string | null };

class StripeError extends Error {
  constructor(readonly status: number) { super('stripe_error'); }
}

function bad(status: number, error: string) {
  return Response.json({ error }, { status });
}

/** Every call acts on the organizer's own account, which is where the money goes. */
async function stripe(key: string, account: string, path: string, body?: URLSearchParams, idempotencyKey?: string) {
  const response = await fetch(`${StripeUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': StripeVersion,
      'Stripe-Account': account,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
    signal: AbortSignal.timeout(TimeoutMs),
  });
  if (!response.ok) {
    // Only the code and request id are logged. The message can quote what was sent.
    const failure = await response.json().catch(() => null);
    console.error('Stripe refused checkout', response.status, failure?.error?.code,
      failure?.error?.param, response.headers.get('request-id'));
    throw new StripeError(response.status);
  }
  return (await response.json()) as Session;
}

export default {
  fetch: reported('dues-checkout', withSupabase({ auth: 'user' }, async (req, ctx) => {
    const key = Deno.env.get('STRIPE_SECRET_KEY');
    const origin = Deno.env.get('APP_ORIGIN')?.replace(/\/$/, '');
    if (!key || !origin) return bad(501, 'not_configured');

    const { season, native } = ((await req.json().catch(() => null)) ?? {}) as {
      season?: unknown;
      native?: unknown;
    };
    if (typeof season !== 'string') return bad(400, 'invalid_body');
    const userId = ctx.userClaims?.id;
    if (!userId) return bad(401, 'signed_out');

    const db = ctx.supabaseAdmin;
    const close = async (checkout: string) => {
      const { error } = await db.rpc('close_dues_checkout', { p_checkout: checkout });
      if (error) throw error;
    };

    try {
      // A second pass is only needed when an old page had to be closed first.
      for (let pass = 0; pass < 2; pass++) {
        const { data, error } = await db.rpc('begin_dues_checkout', { p_season: season, p_profile: userId });
        if (error) return bad(500, 'database_error');
        const attempt = (data as Begun[])[0];
        if (attempt.outcome === 'already_paid') return Response.json({ status: 'paid' });
        if (attempt.outcome !== 'pay') return bad(409, 'not_available');

        if (attempt.session) {
          const path = `/${attempt.session}`;
          let session = await stripe(key, attempt.account, path);
          if (session.status === 'open' && attempt.matches) {
            return Response.json({ status: 'open', url: session.url });
          }
          if (session.status === 'open') {
            // If they paid in this same moment, Stripe refuses and we look again.
            session = await stripe(key, attempt.account, `${path}/expire`, new URLSearchParams())
              .catch(() => stripe(key, attempt.account, path));
          }
          if (session.status === 'complete') return Response.json({ status: 'confirming' });
          if (session.status === 'open') return bad(502, 'stripe_unavailable');
          await close(attempt.checkout);
          continue;
        }

        let session: Session;
        try {
          session = await stripe(key, attempt.account, '',
            checkoutRequest(attempt, season, ctx.userClaims?.email, origin, native === true), `dues-checkout-${attempt.checkout}`);
        } catch (cause) {
          // Stripe turned the request down, so trying the same one again cannot work.
          // After a timeout the attempt stays, and the next tap finds the same page.
          if (cause instanceof StripeError && cause.status >= 400 && cause.status < 500
            && cause.status !== 409 && cause.status !== 429) await close(attempt.checkout);
          throw cause;
        }
        const { error: saveError } = await db.rpc('save_dues_checkout', {
          p_checkout: attempt.checkout, p_session: session.id,
        });
        if (saveError) return bad(500, 'database_error');
        return Response.json({ status: 'open', url: session.url });
      }
      return bad(502, 'stripe_unavailable');
    } catch {
      return bad(502, 'stripe_unavailable');
    }
  })),
};
