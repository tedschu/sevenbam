import { supabase } from './supabase';
import type { SharedAttendance } from './shared-seats';
export type SharedRegistration = { id: string; season_id: string; first_player: string; second_player: string };
export type SharedPlan = SharedAttendance & { registration_id: string; session_id: string };
export type SharedRegistrationData = { pairs: SharedRegistration[]; plans: SharedPlan[] };
export type SharedChoice = 'first' | 'second' | 'both' | 'neither' | 'approve' | 'decline';
export async function fetchSharedRegistrations(seasonId: string): Promise<SharedRegistrationData> {
  const [registrations, schedule] = await Promise.all([
    supabase.from('shared_registrations').select('*').eq('season_id', seasonId).is('ended_at', null),
    supabase.from('shared_registration_schedule').select('*').eq('season_id', seasonId),
  ]);
  if (registrations.error) throw new Error(registrations.error.message);
  if (schedule.error) throw new Error(schedule.error.message);
  return { pairs: registrations.data ?? [], plans: (schedule.data ?? []).map(p => ({ registration_id:p.registration_id,session_id:p.session_id,primary:p.primary_player,answered:p.answered,extra:p.extra as SharedAttendance['extra'] })) };
}
export async function createSharedRegistration(seasonId: string, first: string, second: string) {
  const { error } = await supabase.rpc('create_shared_registration',{ p_season_id:seasonId,p_first_player:first,p_second_player:second });
  if (error) throw new Error(error.message);
}
export async function removeSharedRegistration(id: string) {
  const { error } = await supabase.rpc('remove_shared_registration',{p_registration_id:id});
  if (error) throw new Error(error.message);
}
export async function setSharedRegistrationAttendance(id: string, session: string, choice: SharedChoice) {
  const { error } = await supabase.rpc('set_shared_registration_attendance',{p_registration_id:id,p_session_id:session,p_choice:choice});
  if (error) throw new Error(error.message);
}
