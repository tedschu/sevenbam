import { supabase } from './supabase';

export type PoolBoard = {
  can_claim_as_regular?: boolean;
  people: {
    id: string;
    name: string;
    reply: 'available' | 'unavailable' | 'confirmed' | null;
    seated_at: number | null;
  }[];
  tables: { id: string; number: number; free: number; posted: number }[];
  notices: string[];
};

export type PoolAction = 'available' | 'unavailable' | 'post' | 'close' | 'assign' | 'claim' | 'release';

export async function fetchSeasonPool(seasonId: string) {
  const { data, error } = await supabase.rpc('season_sub_pool', { p_season_id: seasonId });
  if (error) throw error;
  return (data ?? {}) as Record<string, PoolBoard>;
}

export async function changePool(sessionId: string, action: PoolAction, matchId?: string, playerId?: string) {
  const { error } = await supabase.rpc('change_sub_pool', {
    p_session_id: sessionId, p_action: action, p_match_id: matchId, p_player_id: playerId,
  });
  if (error) throw new Error(error.message);
}
