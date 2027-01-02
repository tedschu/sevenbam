import type { SiteCheck, SiteHealth } from './site-health-math';
import { supabase } from './supabase';

export async function fetchSiteHealth() {
  const { data, error } = await supabase.rpc('site_health');
  if (error) throw error;
  return data as unknown as SiteHealth;
}

export async function dismissSiteCheck(key: SiteCheck['key'], dismiss: boolean) {
  const { error } = await supabase.rpc('dismiss_site_check', { p_check: key, p_dismiss: dismiss });
  if (error) throw error;
}

/** Only decides whether Profile shows the link. The database checks again before giving any numbers. */
export async function canSeeSiteHealth() {
  const { data, error } = await supabase.rpc('is_site_health_viewer');
  return !error && data === true;
}
