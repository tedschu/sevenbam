import type { Database } from './database.types';
import { supabase } from './supabase';

export type LeagueNote = Database['public']['Functions']['league_interest_notes']['Returns'][number];

export async function readNotes() {
  const { data, error } = await supabase.rpc('league_interest_notes');
  if (error) throw error;
  return data ?? [];
}

export async function sendNote(league: string, note: string) {
  const { error } = await supabase.rpc('send_league_interest', { p_league: league, p_note: note.trim() });
  if (error) throw error;
}

export async function replyToNote(id: string, reply: string) {
  const { error } = await supabase.rpc('reply_league_interest', { p_id: id, p_reply: reply.trim() });
  if (error) throw error;
}

export async function withdrawNote(id: string) {
  const { error } = await supabase.rpc('withdraw_league_interest', { p_id: id });
  if (error) throw error;
}

export async function dismissNote(id: string) {
  const { error } = await supabase.rpc('dismiss_league_interest', { p_id: id });
  if (error) throw error;
}
