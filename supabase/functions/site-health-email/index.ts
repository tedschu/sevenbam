// Sends the Friday Site health email. The database decides who gets it and when,
// and holds the numbers. This only writes and sends it.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from '@supabase/supabase-js';

import { reported } from '../_shared/report-errors.ts';
import { type Health, siteHealthEmail } from './email.ts';

type Due = { profile_id: string; friday: string; email: string; health: Health };

Deno.serve(reported('site-health-email', async (request) => {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('RESEND_FROM');
  const origin = Deno.env.get('APP_ORIGIN') ?? 'https://tschusters-team-mahjong.expo.app';
  if (!key || !from) return Response.json({ error: 'not_configured' }, { status: 501 });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  // Only the database's own schedule may ask for a send.
  const caller = await supabase.rpc('is_outbox_caller', { p_key: request.headers.get('x-outbox-key') ?? '' });
  if (caller.error) return Response.json({ error: 'database_error' }, { status: 500 });
  if (caller.data !== true) return Response.json({ error: 'Not allowed.' }, { status: 401 });

  const { data, error } = await supabase.rpc('claim_site_health_emails');
  if (error) return Response.json({ error: 'database_error' }, { status: 500 });

  let sent = 0;
  let failed = 0;
  for (const due of (data ?? []) as Due[]) {
    let problem: string | null = null;
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `site-health/${due.friday}/${due.profile_id}` },
        body: JSON.stringify({ from, to: [due.email], ...siteHealthEmail(due.health, origin) }),
        signal: AbortSignal.timeout(10_000),
      });
      // 409 means an earlier try already got through, even if we never heard back.
      if (!response.ok && response.status !== 409) problem = `Resend ${response.status}`;
    } catch (cause) {
      problem = cause instanceof Error ? cause.message : 'Could not send';
    }
    const saved = await supabase.rpc('finish_site_health_email', { p_profile: due.profile_id, p_friday: due.friday, p_error: problem });
    if (saved.error) console.error('Could not record the Friday email', saved.error.message);
    if (problem) { failed += 1; console.error('Friday email failed', problem); } else sent += 1;
  }
  return Response.json({ sent, failed });
}));
