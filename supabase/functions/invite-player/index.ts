// Invites someone to a league by email. The database decides who may invite, and
// whether an email goes out. This only sends it.
//
// This file runs on Deno, not React Native.
import '@supabase/functions-js/edge-runtime.d.ts';
import { withSupabase } from '@supabase/server';

import { reportError, reported } from '../_shared/report-errors.ts';
import { inviteEmail } from './email.ts';

function bad(status: number, error: string) {
  return Response.json({ error }, { status });
}

export default {
  fetch: reported('invite-player', withSupabase({ auth: 'user' }, async (req, ctx) => {
    const key = Deno.env.get('RESEND_API_KEY');
    const from = Deno.env.get('RESEND_FROM');
    const origin = Deno.env.get('APP_ORIGIN');
    if (!key || !from || !origin) return bad(501, 'not_configured');

    const { league, email } = ((await req.json().catch(() => null)) ?? {}) as { league?: unknown; email?: unknown };
    if (typeof league !== 'string' || typeof email !== 'string') return bad(400, 'invalid_body');

    // Runs as the organizer, so the database applies their role and daily limit.
    const { data: invite, error } = await ctx.supabase.rpc('invite_to_league', { p_league: league, p_email: email });
    if (error) return error.code === 'P0001' ? Response.json({ status: 'refused', message: error.message }) : bad(500, 'database_error');

    const { data, error: claimError } = await ctx.supabaseAdmin.rpc('claim_invite_email', { p_invite: invite });
    if (claimError) return bad(500, 'database_error');
    const mail = data?.[0];
    // No email to send: already sent, or not wanted. The organizer is not told which.
    if (!mail) return Response.json({ status: 'invited' });

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `league-invite/${invite}` },
        body: JSON.stringify({ from, to: [mail.email], ...inviteEmail(mail.league_name, mail.organizer_name, mail.email, origin, invite) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Resend ${response.status}`);
      return Response.json({ status: 'invited' });
    } catch (cause) {
      console.error('Invite email failed', invite, cause instanceof Error ? cause.message : cause);
      await ctx.supabaseAdmin.rpc('release_invite_email', { p_invite: invite });
      await reportError('invite-player', 'The invite email did not send');
      return Response.json({ status: 'not_emailed' });
    }
  })),
};
