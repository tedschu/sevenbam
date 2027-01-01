import { supabase } from './supabase';

export type SentInvite = { id: string; email: string; invited_at: string };
export type LeagueInvite = {
  id: string; league_id: string; league_name: string; organizer_name: string | null;
  next_meetup: string | null; dues_cents: number | null;
};

export async function fetchSentInvites(league: string) {
  const { data, error } = await supabase.rpc('league_invite_list', { p_league: league });
  if (error) throw error;
  return data as SentInvite[];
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

export async function answerInvite(invite: string, join: boolean) {
  const { error } = await supabase.rpc('answer_league_invite', { p_invite: invite, p_join: join });
  if (error) throw error;
}
