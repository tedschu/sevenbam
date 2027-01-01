import type { PlayAs } from './joining';
import { supabase } from './supabase';

export type SentInvite = { id: string; email: string; invited_at: string };
export type LeagueInvite = {
  id: string; league_id: string; league_name: string; organizer_name: string | null;
  next_meetup: string | null; has_dues: boolean; dues_cents: number | null; sub_dues_cents: number | null;
};

export async function fetchSentInvites(league: string) {
  const { data, error } = await supabase.rpc('league_invite_list', { p_league: league });
  if (error) throw error;
  return data as SentInvite[];
}

/** Who an organizer has reached out to so far. */
export type Outreach = { sent: SentInvite[]; linkShared: boolean };

export async function fetchOutreach(league: string): Promise<Outreach> {
  const [sent, shared] = await Promise.all([fetchSentInvites(league), supabase.rpc('league_link_shared', { p_league: league })]);
  if (shared.error) throw shared.error;
  return { sent, linkShared: shared.data };
}

export async function markLinkShared(league: string) {
  const { error } = await supabase.rpc('mark_league_link_shared', { p_league: league });
  if (error) throw error;
}

/** Resolves to false when the invite is saved but its email did not go out. */
export async function invitePlayer(league: string, email: string) {
  const { data, error } = await supabase.functions.invoke<{ status: string; message?: string }>('invite-player', { body: { league, email } });
  if (error) throw new Error('Could not send the invite. Please try again.');
  if (data?.status === 'refused') throw new Error(data.message);
  return data?.status === 'invited';
}

export async function cancelInvite(invite: string) {
  const { error } = await supabase.rpc('cancel_league_invite', { p_invite: invite });
  if (error) throw error;
}

export async function fetchMyInvites() {
  const { data, error } = await supabase.rpc('my_league_invites');
  if (error) throw error;
  return data as LeagueInvite[];
}

/** Joins as a regular or a substitute, or turns the invite down when `as` is null. */
export async function answerInvite(invite: string, as: PlayAs | null) {
  const { error } = await supabase.rpc('answer_league_invite', { p_invite: invite, p_join: as !== null, p_as_substitute: as === 'substitute' });
  if (error) throw error;
}
