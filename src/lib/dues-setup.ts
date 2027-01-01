import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';

import { supabase } from './supabase';

export type DuesSetup = {
  status: 'not_started' | 'action_needed' | 'reviewing' | 'ready';
  payee_name: string | null;
  is_payee: boolean;
};

/** Null when there is nothing to show: not an organizer, or dues are not on for this league. */
export async function fetchDuesSetup(league: string): Promise<DuesSetup | null> {
  const { data, error } = await supabase.rpc('league_dues_setup', { p_league: league });
  if (error) throw error;
  return (data?.[0] as DuesSetup | undefined) ?? null;
}

async function call(league: string, action: 'start' | 'refresh' | 'dashboard') {
  const { data, error } = await supabase.functions.invoke<{ url?: string }>('payments-setup', {
    body: { league, action, native: Platform.OS !== 'web' },
  });
  if (error) throw error;
  return data;
}

/** Asks Stripe where the account stands. Only the receiving organizer may. */
export async function refreshDuesSetup(league: string) {
  await call(league, 'refresh');
}

/** Opens Stripe's own setup page. On web this leaves the app; on a phone it resolves on return. */
export async function openDuesSetup(league: string) {
  const data = await call(league, 'start');
  if (!data?.url) return;
  if (Platform.OS === 'web') {
    window.location.assign(data.url);
    return;
  }
  await WebBrowser.openAuthSessionAsync(data.url, 'mahjong://leagues');
}

/** Opens the organizer's own Stripe dashboard. The link works once, so it is made on each tap. */
export async function openStripeDashboard(league: string) {
  const data = await call(league, 'dashboard');
  if (!data?.url) throw new Error('No link');
  if (Platform.OS === 'web') window.location.assign(data.url);
  else await WebBrowser.openBrowserAsync(data.url);
}
