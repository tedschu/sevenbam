import type { Database } from './database.types';
import { supabase } from './supabase';

type Functions = Database['public']['Functions'];
export type DuesSettings = Functions['season_dues_settings']['Returns'][number];
export type DuesPerson = Functions['season_dues_roster']['Returns'][number];
export type DuesPrices = Omit<Functions['set_season_dues']['Args'], 'p_season'>;

export async function fetchSeasonDues(season: string) {
  const [settings, roster] = await Promise.all([
    supabase.rpc('season_dues_settings', { p_season: season }),
    supabase.rpc('season_dues_roster', { p_season: season }),
  ]);
  if (settings.error) throw settings.error;
  if (roster.error) throw roster.error;
  return { settings: settings.data[0], people: roster.data };
}

export async function saveSeasonDues(season: string, prices: DuesPrices) {
  const { error } = await supabase.rpc('set_season_dues', { p_season: season, ...prices });
  if (error) throw error;
}

export async function turnOffSeasonDues(season: string) {
  const { error } = await supabase.rpc('turn_off_season_dues', { p_season: season });
  if (error) throw error;
}

export async function recordDues(season: string, person: string, action: 'paid_directly' | 'waived' | 'undo') {
  const { error } = await supabase.rpc('record_season_dues', { p_season: season, p_profile: person, p_action: action });
  if (error) throw error;
}
