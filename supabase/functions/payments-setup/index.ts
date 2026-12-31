// Connects a league organizer to their own Stripe account, and checks whether
// that account can take cards yet. It never moves money.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { withSupabase } from '@supabase/server';

import { setupStatus, type StripeAccount } from './status.ts';

const StripeUrl = 'https://api.stripe.com/v2/core';
const StripeVersion = '2026-12-16.endive';
const TimeoutMs = 15_000;
const Includes = ['configuration.merchant', 'requirements'];

function bad(status: number, error: string) {
  return Response.json({ error }, { status });
}

async function stripe<T>(key: string, path: string, body?: unknown, idempotencyKey?: string) {
  const response = await fetch(`${StripeUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': StripeVersion,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TimeoutMs),
  });
  if (!response.ok) {
    // Only the code and request id are logged. The message can quote what was sent.
    const failure = await response.json().catch(() => null);
    console.error('Stripe refused', path.split('/')[1], response.status,
      failure?.error?.code, response.headers.get('request-id'));
    throw new Error('stripe_error');
  }
  return (await response.json()) as T;
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    const key = Deno.env.get('STRIPE_SECRET_KEY');
    const origin = Deno.env.get('APP_ORIGIN')?.replace(/\/$/, '');
    if (!key || !origin) return bad(501, 'not_configured');

    const { league, action, native } = ((await req.json().catch(() => null)) ?? {}) as {
      league?: unknown;
      action?: unknown;
      native?: unknown;
    };
    if (typeof league !== 'string' || (action !== 'start' && action !== 'refresh')) {
      return bad(400, 'invalid_body');
    }

    const userId = ctx.userClaims?.id;
    if (!userId) return bad(401, 'signed_out');

    // Both calls run as the member, so the database decides who may do this.
    if (action === 'start') {
      const { error } = await ctx.supabase.rpc('claim_league_dues', { p_league: league });
      if (error) return bad(403, 'not_allowed');
    } else {
      const { data, error } = await ctx.supabase.rpc('league_dues_setup', { p_league: league });
      if (error || !data?.[0]?.is_payee) return bad(403, 'not_allowed');
    }

    const accounts = ctx.supabaseAdmin.from('payment_accounts');
    const { data: saved, error: readError } = await accounts
      .select('stripe_account_id').eq('profile_id', userId).maybeSingle();
    if (readError) return bad(500, 'database_error');

    try {
      let account: StripeAccount;
      if (saved) {
        const query = Includes.map((name, i) => `include[${i}]=${name}`).join('&');
        account = await stripe<StripeAccount>(key, `/accounts/${saved.stripe_account_id}?${query}`);
      } else {
        // The key makes a double tap, or a retry after a failed save, return the
        // same account rather than open a second one.
        account = await stripe<StripeAccount>(key, '/accounts', {
          contact_email: ctx.userClaims?.email,
          dashboard: 'full',
          identity: { country: 'us' },
          configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
          defaults: {
            currency: 'usd',
            responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
          },
          include: Includes,
        }, `dues-account-${userId}`);
      }

      const status = setupStatus(account);
      const { error: saveError } = await accounts.upsert({
        profile_id: userId,
        stripe_account_id: account.id,
        status,
        updated_at: new Date().toISOString(),
      });
      if (saveError) return bad(500, 'database_error');
      if (action === 'refresh' || status === 'ready') return Response.json({ status });

      // Native returns through a small page that hands control back to the app.
      const back = native === true
        ? `${origin}/dues-return.html`
        : `${origin}/leagues?dues=${encodeURIComponent(league)}`;
      const link = await stripe<{ url: string }>(key, '/account_links', {
        account: account.id,
        use_case: {
          type: 'account_onboarding',
          account_onboarding: {
            configurations: ['merchant'],
            collection_options: { fields: 'eventually_due' },
            return_url: back,
            refresh_url: back,
          },
        },
      });
      return Response.json({ status, url: link.url });
    } catch {
      return bad(502, 'stripe_unavailable');
    }
  }),
};
