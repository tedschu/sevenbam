import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import type { Database } from './database.types';
import { supabase } from './supabase';

export type MyDues = Database['public']['Functions']['my_season_dues']['Returns'][number];

export type UnpaidPlayer = Database['public']['Functions']['season_unpaid_players']['Returns'][number];

/** Who the next draw leaves out for owing dues. Players only ever get themselves back. */
export async function fetchUnpaidPlayers(season: string): Promise<UnpaidPlayer[]> {
  const { data, error } = await supabase.rpc('season_unpaid_players', { p_season: season });
  if (error) throw error;
  return data ?? [];
}

/** What this person owes or has paid in a league. Empty when it has no dues for them. */
export async function fetchMyDues(league: string): Promise<MyDues[]> {
  const { data, error } = await supabase.rpc('my_season_dues', { p_league: league });
  if (error) throw error;
  return data ?? [];
}

/**
 * Opens Stripe's payment page. On web this leaves the app. On a phone it resolves
 * when they come back. `maybe_paid` means Stripe took them to its success address,
 * which is a reason to look for the payment, not proof of one.
 */
export async function openCheckout(season: string): Promise<'leaving' | 'maybe_paid' | 'back'> {
  const { data, error } = await supabase.functions.invoke<{ status: string; url?: string }>('dues-checkout', {
    body: { season, native: Platform.OS !== 'web' },
  });
  if (error) throw error;
  if (!data?.url) return 'maybe_paid';
  if (Platform.OS === 'web') {
    window.location.assign(data.url);
    return 'leaving';
  }
  const result = await WebBrowser.openAuthSessionAsync(data.url, 'mahjong://leagues');
  return result.type === 'success' && result.url.includes(`paid=${season}`) ? 'maybe_paid' : 'back';
}
