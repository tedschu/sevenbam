import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import type { PlayAs } from './joining';
import { supabase } from './supabase';

import type { LeagueColor } from '@/constants/theme';

export type LeagueRole = 'organizer' | 'member';

/**
 * What the signed-in account is to a league, including being nothing to it.
 *
 * `viewer` never comes from the database — there is no such role and
 * `updateLeagueMember` will not accept one. It is what an admin reading the app in
 * global view is to a league they do not belong to, and it exists so that every
 * screen drawn from `role` keeps working without learning about admins: a viewer
 * is not an organizer, so no control that asks "may I run this?" appears, and the
 * member-only actions test for it directly.
 */
export type LeagueRelation = LeagueRole | 'viewer';

export type League = {
  id: string;
  name: string;
  color: LeagueColor;
  created_by: string;
  /** Discoverable from Browse. Off unless the organizer turns it on. */
  is_public: boolean;
  /** The organizer's cap, or null for none. */
  max_members: number | null;
  /**
   * When the organizer put this league away, or null while it is live. An
   * archived league keeps everything it has — members, seasons, tables, standings
   * — but is not discoverable, accepts nobody new, and takes no more meetups.
   */
  archived_at: string | null;
};

/**
 * A public league as it appears in Browse, from the `public_leagues()` function.
 *
 * Deliberately not a `League`: it carries no `invite_token`, because that is the
 * credential that joins a league and would bypass the capacity check. Joining
 * from here goes through `joinPublicLeague`.
 */
export type PublicLeague = {
  id: string;
  name: string;
  color: LeagueColor;
  member_count: number;
  max_members: number | null;
  /** Null when the organizer set no cap, which means room without saying how much. */
  seats_left: number | null;
  is_member: boolean;
  next_meetup: string | null;
  next_location: string | null;
  /** The meetup's street address, when its venue was picked from the suggestions. */
  next_location_detail: string | null;
  /** Null for a meetup whose venue was typed rather than picked. */
  next_latitude: number | null;
  next_longitude: number | null;
  /**
   * When the league was started, so Browse can mark a new one. It comes through
   * `public_leagues()` rather than off the table: a league you have not joined is
   * invisible to RLS, so the function is the only place this can be read from.
   */
  created_at: string;
  /** What joining costs. Null prices are free, and only mean something when it has dues. */
  has_dues: boolean;
  regular_dues_cents: number | null;
  sub_dues_cents: number | null;
};

/** A league plus where the signed-in member stands in it. */
export type MyLeague = League & {
  role: LeagueRelation;
  /** When the role last changed under them, and when they said they had seen it. */
  roleChangedAt: string | null;
  roleAckAt: string | null;
};

export type LeagueMember = {
  profile_id: string;
  role: LeagueRole;
  is_regular: boolean;
  is_substitute: boolean;
  profile: { id: string; name: string | null; avatar_url: string | null } | null;
};

export type Season = {
  count_substitutes: boolean;
  id: string;
  name: string;
  status: 'active' | 'complete';
};

export type TableRule = 'balanced' | 'pack' | 'full';

export type LeagueSession = {
  table_rule: TableRule;
  pool?: import('./substitute-pool').PoolBoard | null;
  /** Who owes dues, so cannot be drawn or claim a seat. Players only see themselves. */
  unpaid?: import('./pay-dues').UnpaidPlayer[];
  id: string;
  sequence: number;
  date_time: string;
  location: string;
  location_detail: string | null;
  latitude: number | null;
  longitude: number | null;
  time_zone: string | null;
  canceled_at: string | null;
  /** How many tables the draw produced. Zero until it has been drawn. */
  tables: number;
  /** Tables still eligible to move or cancel. */
  unplayed_tables: number;
  /** True once any table has been played, at which point redrawing is refused. */
  played: boolean;
  scored_tables: number;
  /** Recruitment remains on when a published table fills. */
  subs_open: number;
  subs_available: number;
  sub_location_preview: string | null;
};

export type LeagueStanding = {
  shared_player_ids?: string[] | null;
  shared_scores?: { label:string; first:number|null; second:number|null; combined:number }[];
  player_id: string;
  name: string | null;
  avatar_url: string | null;
  games_played: number;
  total_points: number;
  average_points: number | null;
  wins: number;
  average_placement: number | null;
  /** A closed account, kept in the standings for its results. See LeaderboardRow. */
  deleted: boolean;
  /** Who last changed this member's most recent score, and when. See LeaderboardRow. */
  score_updated_at: string | null;
  score_updated_by_name: string | null;
};

/**
 * Leagues the signed-in member belongs to, or every league there is when an admin
 * is reading the app in global view.
 *
 * Read through league_members rather than leagues, because the row that says
 * which of them you organize is there.
 */
export async function fetchMyLeagues(userId: string, globalView = false): Promise<MyLeague[]> {
  if (globalView) return fetchEveryLeague(userId);

  const { data, error } = await supabase
    .from('league_members')
    .select(
      'role, role_changed_at, role_ack_at, league:leagues (id, name, color, created_by, is_public, max_members, archived_at)'
    )
    .eq('profile_id', userId)
    .order('joined_at');

  if (error) throw error;

  return (data ?? [])
    .map((row) => {
      const league = row.league as League | null;
      return league
        ? {
            ...league,
            role: row.role as LeagueRelation,
            roleChangedAt: row.role_changed_at as string | null,
            roleAckAt: row.role_ack_at as string | null,
          }
        : null;
    })
    .filter((league): league is MyLeague => league !== null);
}

export type NextMeetup = { date_time: string; time_zone: string | null } | 'none' | 'no season';

/** What is next in each league, for the cards on the list. */
export async function fetchNextMeetups(leagueIds: string[]): Promise<Record<string, NextMeetup>> {
  if (!leagueIds.length) return {};
  const { data, error } = await supabase.from('seasons')
    .select('league_id, sessions:league_sessions(date_time, time_zone)')
    .in('league_id', leagueIds)
    .gte('sessions.date_time', new Date().toISOString())
    .is('sessions.canceled_at', null);
  if (error) throw error;
  const next: Record<string, NextMeetup> = Object.fromEntries(leagueIds.map((id) => [id, 'no season']));
  for (const season of data) {
    for (const meetup of [null, ...season.sessions]) {
      const known = next[season.league_id];
      if (!meetup) next[season.league_id] = known === 'no season' ? 'none' : known;
      else if (typeof known === 'string' || Date.parse(meetup.date_time) < Date.parse(known.date_time)) next[season.league_id] = meetup;
    }
  }
  return next;
}

/**
 * Every league in the app, for an admin in global view.
 *
 * Two reads rather than one: the leagues, and separately whatever the admin's own
 * memberships are. Merged so that a league they really are in keeps its real role
 * and behaves exactly as it always does — global view is meant to add leagues to
 * the list, not to change the ones already on it.
 *
 * Everything else comes back as `viewer`, which is not a role and is never
 * written anywhere. Looking at a league does not join it: there is no membership
 * row, no seat, and no way to get one from here, because the admin policies are
 * `for select` and nothing else. A viewer is simply someone the league does not
 * know about who can nonetheless read it.
 *
 * Ordered by name rather than by joined_at, which is meaningless for a list that
 * is mostly leagues this account never joined.
 */
async function fetchEveryLeague(userId: string): Promise<MyLeague[]> {
  const [all, mine] = await Promise.all([
    supabase
      .from('leagues')
      .select('id, name, color, created_by, is_public, max_members, archived_at')
      .order('name'),
    fetchMyLeagues(userId),
  ]);

  if (all.error) throw all.error;

  const byId = new Map(mine.map((league) => [league.id, league]));

  return (all.data ?? []).map(
    (league) =>
      byId.get(league.id) ?? {
        ...(league as League),
        role: 'viewer' as const,
        roleChangedAt: null,
        roleAckAt: null,
      }
  );
}

/**
 * Whether this member has been handed the league, or had it taken back, since
 * they last said they had seen it.
 *
 * A comparison rather than a flag so a second change re-announces itself, and
 * false for a membership that has never changed — joining as a member is not news
 * to the person who just joined.
 */
export function hasUnseenRoleChange(league: MyLeague) {
  if (!league.roleChangedAt) return false;
  if (!league.roleAckAt) return true;

  return new Date(league.roleChangedAt) > new Date(league.roleAckAt);
}

/**
 * Marks the notice as read.
 *
 * An RPC rather than an update, because the update policy on `league_members` is
 * organizer-only and widening it for this would let any member write their own
 * `role`. The function writes the one column instead. See 20260826190000.
 */
export async function acknowledgeRoleChange(leagueId: string) {
  const { error } = await supabase.rpc('acknowledge_league_role_change', {
    p_league: leagueId,
  });

  if (error) throw error;
}

/**
 * Create a league. The creator is made its organizer by a trigger, so there is
 * no second write here that could fail and leave a league nobody administers.
 */
export async function createLeague(
  userId: string,
  name: string,
  color: LeagueColor,
  visibility: { is_public: boolean; max_members: number | null } = {
    is_public: false,
    max_members: null,
  }
): Promise<string> {
  const { data, error } = await supabase
    .from('leagues')
    .insert({ name: name.trim(), color, created_by: userId, ...visibility })
    .select('id')
    .single();

  if (error) throw error;
  return data.id;
}

/** Turn discoverability on or off, and set or clear the cap. Organizers only. */
export async function updateLeagueVisibility(
  leagueId: string,
  changes: { is_public: boolean; max_members: number | null }
) {
  const { error } = await supabase.from('leagues').update(changes).eq('id', leagueId);
  if (error) throw error;
}

/**
 * Public leagues anyone signed in can find, with their next meetup.
 *
 * Read through a function rather than the table: the select policy on `leagues`
 * is membership-based and widening it would expose every public league's invite
 * token. See the migration for the full reasoning.
 */
export async function fetchPublicLeagues(): Promise<PublicLeague[]> {
  const { data, error } = await supabase.rpc('public_leagues');
  if (error) throw error;
  return (data ?? []) as PublicLeague[];
}

/**
 * Join a public league. Capacity is checked inside the same statement that
 * inserts, so a stale seat count on the client cannot overfill a league.
 */
export async function joinPublicLeague(leagueId: string, as: PlayAs) {
  const { error } = await supabase.rpc('join_public_league', { p_league_id: leagueId, p_as_substitute: as === 'substitute' });
  if (error) throw error;
}

/**
 * Put a league away, or bring it back. Organizers only — the update policy on
 * `leagues` enforces that, not this.
 *
 * Archiving is deliberately the reversible half of "I am done with this league":
 * it un-lists the league and closes both doors into it (see the migration) while
 * every season, table and score stays exactly where it was.
 */
export async function setLeagueArchived(leagueId: string, archived: boolean) {
  const { error } = await supabase
    .from('leagues')
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq('id', leagueId);

  if (error) throw error;
}

/**
 * What deleting a league would take with it.
 *
 * Read before offering the delete, because the honest confirmation is a count
 * rather than a warning. `matches` is world-readable and seasons are readable by
 * members, so this needs no privileged function of its own.
 */
export type LeagueFootprint = {
  seasons: number;
  /** In any season, canceled ones included. */
  meetups: number;
  /** Tables the draw produced, across every season. */
  tables: number;
  /** Of those, the ones with scores recorded — the part that cannot be rebuilt. */
  played: number;
};

export async function fetchLeagueFootprint(leagueId: string): Promise<LeagueFootprint> {
  const [seasons, meetups, matches] = await Promise.all([
    supabase.from('seasons').select('id').eq('league_id', leagueId),
    supabase.from('league_sessions').select('id, season:seasons!inner(league_id)', { count: 'exact', head: true })
      .eq('season.league_id', leagueId),
    // Only drawn tables count here. A match merely tagged with the league has no
    // session and survives a delete as a pick-up game, so counting it would
    // overstate the damage.
    supabase
      .from('matches')
      .select('id, status')
      .eq('league_id', leagueId)
      .not('session_id', 'is', null),
  ]);

  if (seasons.error) throw seasons.error;
  if (meetups.error) throw meetups.error;
  if (matches.error) throw matches.error;

  const drawn = matches.data ?? [];

  return {
    seasons: (seasons.data ?? []).length,
    meetups: meetups.count ?? 0,
    tables: drawn.length,
    played: drawn.filter((match) => match.status === 'completed').length,
  };
}

/**
 * Erase a league, its seasons, its meetups and the tables they were drawn into.
 *
 * Goes through a function rather than deleting the row, and not for permission
 * reasons: two referential actions on `matches` collide when a league row is
 * removed, so deleting one that had ever been drawn failed with a foreign key
 * error. The function fixes the order. See 20260815201500 for the full account.
 *
 * It also refuses once any table has been played — the same rule the UI applies,
 * enforced where it cannot be talked out of. Matches merely tagged with the league
 * survive as pick-up games.
 */
export async function deleteLeague(leagueId: string) {
  const { error } = await supabase.rpc('delete_league', { p_league_id: leagueId });
  if (error) throw error;
}

export async function updateLeague(leagueId: string, changes: { name: string; color: LeagueColor }) {
  const { error } = await supabase
    .from('leagues')
    .update({ name: changes.name.trim(), color: changes.color })
    .eq('id', leagueId);

  if (error) throw error;
}

export async function fetchLeagueMembers(leagueId: string): Promise<LeagueMember[]> {
  const { data, error } = await supabase
    .from('league_members')
    .select('profile_id, role, is_regular, is_substitute, profile:profiles (id, name, avatar_url)')
    .eq('league_id', leagueId)
    .order('joined_at');

  if (error) throw error;
  return (data ?? []) as LeagueMember[];
}

// Patch just the selected role. Organizer-only RLS and the role constraints
// apply even when two organizers edit the same membership concurrently.
export type MembershipChange = Partial<Pick<LeagueMember, 'role' | 'is_regular' | 'is_substitute'>>;

export async function updateLeagueMember(
  leagueId: string,
  profileId: string,
  changes: MembershipChange
) {
  const { error } = await supabase
    .from('league_members')
    .update(changes)
    .eq('league_id', leagueId)
    .eq('profile_id', profileId)
    .select('profile_id')
    .single();

  if (error) throw error;
}

export async function removeLeagueMember(leagueId: string, profileId: string): Promise<number> {
  const { data, error } = await supabase.rpc('remove_league_member', {
    p_league_id: leagueId, p_profile_id: profileId,
  });
  if (error) throw new Error(error.message);
  return data ?? 0;
}

export async function leaveLeague(leagueId: string, userId: string) {
  const { error } = await supabase
    .from('league_members')
    .delete()
    .eq('league_id', leagueId)
    .eq('profile_id', userId);

  if (error) throw error;
}

export async function fetchSeasons(leagueId: string): Promise<Season[]> {
  const { data, error } = await supabase
    .from('seasons')
    .select('id, name, status, count_substitutes')
    .eq('league_id', leagueId)
    .order('created_at', { ascending: false }).order('id', { ascending: false });

  if (error) throw error;
  return (data ?? []) as Season[];
}

export async function removeEmptySeason(season: Season, next: Season) {
  const { error } = await supabase.rpc('remove_empty_season', {
    p_season: season.id, p_name: season.name, p_next: next.id,
  });
  if (error) throw new Error(error.message);
}

export async function createSeason(leagueId: string, name: string, countSubstitutes: boolean): Promise<string> {
  const { data, error } = await supabase
    .from('seasons')
    .insert({ league_id: leagueId, name: name.trim(), count_substitutes: countSubstitutes })
    .select('id')
    .single();

  if (error) throw error;
  return data.id;
}

export async function updateSeason(seasonId: string, name: string, countSubstitutes: boolean) {
  const { error } = await supabase
    .from('seasons')
    .update({ name: name.trim(), count_substitutes: countSubstitutes })
    .eq('id', seasonId);

  if (error) throw error;
}

/**
 * The meetups in a season, each carrying how many tables it has been drawn into.
 * The count comes from the matches pointing back at the session, so it cannot
 * disagree with what was actually drawn.
 */
export async function fetchSessions(seasonId: string): Promise<LeagueSession[]> {
  const { data, error } = await supabase
    .from('league_sessions')
    .select('id, sequence, date_time, location, location_detail, latitude, longitude, time_zone, canceled_at, table_rule, sub_location_preview, matches (id, status, needs_sub)')
    .eq('season_id', seasonId)
    .order('sequence');

  if (error) throw error;

  return (data ?? []).map((row) => {
    const matches = (row.matches ?? []) as {
      id: string;
      status: string | null;
      needs_sub: boolean | null;
    }[];
    const scored = matches.filter((match) => match.status === 'completed').length;
    return {
      id: row.id,
      sequence: row.sequence,
      date_time: row.date_time,
      location: row.location,
      location_detail: row.location_detail,
      latitude: row.latitude,
      longitude: row.longitude,
      time_zone: row.time_zone,
      canceled_at: row.canceled_at,
      table_rule: row.table_rule,
      sub_location_preview: row.sub_location_preview,
      subs_available: matches.filter((match) => match.needs_sub && match.status === 'open').length,
      tables: matches.length,
      unplayed_tables: matches.filter((match) => match.status === 'open' || match.status === 'full').length,
      played: scored > 0,
      scored_tables: scored,
      subs_open: matches.filter((match) => match.needs_sub && (match.status === 'open' || match.status === 'full')).length,
    };
  });
}

export type NewSession = {
  sequence: number;
  date_time: string;
  location: string;
  location_detail: string | null;
  /** Written together or not at all; Browse measures a league's distance here. */
  latitude: number | null;
  longitude: number | null;
  /**
   * The venue's IANA zone, from the same Places lookup. Copied onto every table by
   * the draw, and read only when a meetup becomes email — see
   * `league_sessions.time_zone`.
   */
  time_zone: string | null;
};

export async function createSession(seasonId: string, session: NewSession): Promise<string> {
  const [id] = await createSessions(seasonId, [session]);
  return id;
}

/**
 * Adds a run of meetups in one statement — what a repeating schedule expands to.
 *
 * One insert rather than a loop of them, so a season is created whole or not at
 * all. `league_sessions` is unique on `(season_id, sequence)`, and a partial run
 * that failed halfway would leave the organizer to work out which half landed
 * before they could safely try again.
 */
export async function createSessions(
  seasonId: string,
  sessions: NewSession[]
): Promise<string[]> {
  const { data, error } = await supabase
    .from('league_sessions')
    .insert(sessions.map((session) => ({ season_id: seasonId, ...session })))
    .select('id');

  if (error) throw error;
  return (data ?? []).map((row) => row.id);
}

/**
 * Moves a meetup, and every table already drawn from it.
 *
 * Runs in the database because the two writes have to agree: the draw copies the
 * meetup's date and venue onto each match, and those copies are what players see
 * in My Matches — so changing the session alone would move the meetup on the
 * league screen and leave the tables pointing at the old room. Tables already
 * played or called off keep what they had.
 *
 * Returns how many tables moved, which is what the screen tells the organizer.
 */
export async function updateSession(
  sessionId: string,
  fields: {
    date_time: string;
    location: string;
    location_detail: string | null;
    latitude: number | null;
    longitude: number | null;
    time_zone: string | null;
  }
): Promise<number> {
  const { data, error } = await supabase.rpc('update_league_session', {
    p_session_id: sessionId,
    p_date_time: fields.date_time,
    p_location: fields.location,
    // Cast because the type generator marks every argument non-null: Postgres does
    // not record which parameters accept null, and all four of these do — a venue
    // typed by hand has no address, no coordinates and no zone.
    p_location_detail: fields.location_detail as string,
    p_latitude: fields.latitude as number,
    p_longitude: fields.longitude as number,
    p_time_zone: fields.time_zone as string,
  });

  if (error) throw error;
  return (data as number) ?? 0;
}

/** One drawn table, with who is sitting at it. */
export type SessionTable = {
  id: string;
  table_number: number | null;
  status: string | null;
  /** Offered to people outside the league by the organizer. */
  needs_sub: boolean;
  host_id: string;
  seats: {
    player_id: string;
    name: string | null;
    avatar_url: string | null;
    /** What is already recorded, so the score sheet opens on the card rather than on blanks. */
    score: number | null;
  }[];
};

/**
 * The seating for one meetup.
 *
 * Fetched when a meetup is expanded rather than alongside the meetups themselves:
 * a season is a dozen of them, each with a roster, and a screen that opens by
 * loading every face of every table would pay for a view almost nobody has asked
 * for yet.
 *
 * Needs no privileged function. `matches`, `match_players` and `profiles` are all
 * readable — the first two by everyone, and the profiles behind them under the
 * same `using (true)` policy the rest of the app reads names through.
 */
export async function fetchSessionTables(sessionId: string): Promise<SessionTable[]> {
  const { data, error } = await supabase
    .from('matches')
    .select(
      'id, table_number, status, needs_sub, host_id, players:match_players (player_id, score, profile:profiles!player_id (id, name, avatar_url))'
    )
    .eq('session_id', sessionId)
    .order('table_number');

  if (error) throw error;

  return (data ?? []).map((row) => ({
    id: row.id,
    table_number: row.table_number,
    status: row.status,
    needs_sub: row.needs_sub ?? false,
    host_id: row.host_id,
    seats: (
      (row.players ?? []) as {
        player_id: string;
        score: number | null;
        profile: { id: string; name: string | null; avatar_url: string | null } | null;
      }[]
    ).map((seat) => ({
      player_id: seat.player_id,
      name: seat.profile?.name ?? null,
      avatar_url: seat.profile?.avatar_url ?? null,
      score: seat.score,
    })),
  }));
}

/**
 * Write a meetup's seating as the organizer arranged it.
 *
 * Takes the whole arrangement rather than one move, because the organizer is
 * rearranging a room and a sequence of single moves has no valid state in the
 * middle: swapping two people is two moves, and between them somebody is at two
 * tables or at none. One call, one transaction.
 *
 * The order within a table matters — whoever is first hosts it, and the host is
 * who the scores hang off. The editor keeps positions across a swap for that
 * reason.
 *
 * Returns the number of tables that ended up in the meetup, which may be fewer
 * than were sent: tables nobody is at are dropped.
 */
export async function setSessionSeating(
  sessionId: string,
  before: SessionTable[],
  tables: string[][]
): Promise<number> {
  const { data, error } = await supabase.rpc('save_table_moves', {
    p_before: Object.fromEntries(before.map(t => [t.id, {
      host: t.host_id, public: t.needs_sub, players: t.seats.map(s => s.player_id).sort(),
    }])),
    p_session_id: sessionId,
    p_tables: tables,
  });

  if (error) throw new Error(error.message);
  return (data as number) ?? 0;
}

/** Resolve the season for a league table shortcut; RLS applies to this lookup. */
export async function fetchSessionSeasonId(sessionId: string): Promise<string> {
  const { data, error } = await supabase.from('league_sessions')
    .select('season_id').eq('id', sessionId).single();
  if (error) throw error;
  return data.season_id;
}

export async function cancelSession(sessionId: string): Promise<number> {
  const { data, error } = await supabase.rpc('cancel_league_session', { p_session_id: sessionId });
  if (error) throw error;
  return data ?? 0;
}

export async function deleteSession(sessionId: string) {
  const { error } = await supabase.rpc('remove_empty_league_session', { p_session_id: sessionId });
  if (error) throw error;
}

/**
 * Shuffle the roster and deal it across as many tables as it takes. Runs in the
 * database because seating other people is something no client is permitted to
 * do. Returns the number of tables.
 */
export async function drawSession(sessionId: string, rule: TableRule): Promise<number> {
  const { data, error } = await supabase.rpc('draw_session_with_rule', {
    p_session_id: sessionId, p_rule: rule,
  });

  if (error) throw new Error(error.message);
  return (data as number) ?? 0;
}

const cents = (value: unknown) => typeof value === 'number' ? value : null;

export async function previewLeagueInvite(token: string) {
  const { data, error } = await supabase.rpc('preview_league_invite', { p_token: token.trim() });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.name !== 'string') {
    throw new Error('That invite link is not valid. Ask your organizer for a new link.');
  }
  return {
    name: data.name,
    leagueId: typeof data.memberLeagueId === 'string' ? data.memberLeagueId : undefined,
    dues: data.hasDues === true ? { regular: cents(data.regularCents), substitute: cents(data.substituteCents) } : null,
  };
}

export async function joinLeagueWithToken(token: string, as: PlayAs): Promise<string> {
  const { data, error } = await supabase.rpc('join_league_with_token', {
    p_token: token.trim(),
    p_as_substitute: as === 'substitute',
  });

  if (error) throw new Error(error.message);
  return data as string;
}

export async function fetchLeagueStandings(leagueId: string, seasonId: string | null): Promise<LeagueStanding[]> {
  const query = supabase.from('season_competition_standings').select('*').eq('league_id', leagueId);
  const { data, error } = await (seasonId ? query.eq('season_id', seasonId) : query.is('season_id', null))
    .order('total_points', { ascending: false })
    .order('wins', { ascending: false })
    .order('name');

  if (error) throw error;

  const sharedIds = (data ?? []).filter(row=>row.shared_player_ids?.length).map(row=>row.player_id).filter((id):id is string=>!!id);
  const history = sharedIds.length ? await supabase.from('shared_registration_score_history').select('*').in('registration_id',sharedIds).order('sequence') : null;
  if (history?.error) throw new Error(history.error.message);
  return (data ?? []).map((row) => ({
    player_id: row.player_id ?? '',
    shared_player_ids: row.shared_player_ids,
    shared_scores: history?.data?.filter(score=>score.registration_id===row.player_id).map(score=>({label:`Meetup ${score.sequence}`,first:score.first_score,second:score.second_score,combined:score.combined_score})),
    name: row.name,
    avatar_url: row.avatar_url,
    games_played: row.games_played ?? 0,
    total_points: row.total_points ?? 0,
    average_points: row.average_points,
    wins: row.wins ?? 0,
    average_placement: row.average_placement,
    deleted: row.deleted ?? false,
    score_updated_at: row.score_updated_at,
    score_updated_by_name: row.score_updated_by_name,
  }));
}

/**
 * The link that adds someone to a league.
 *
 * The token rides as a query parameter on /leagues rather than as its own
 * /join/<token> route. `expo-router/ui` Tabs only routes what has a TabTrigger,
 * so a standalone route silently fell through to the first tab — the link
 * appeared to work and quietly did nothing.
 *
 * Built from the running origin on web, so a link copied from localhost points at
 * localhost and one copied from the deployed site points there. Native has no
 * origin to read and falls back to the production host, because a link shared
 * from a phone has to work for whoever receives it.
 */
export function inviteUrlFor(token: string) {
  const origin =
    Platform.OS === 'web' ? window.location.origin : 'https://tschusters-team-mahjong.expo.app';

  return `${origin}/leagues?invite=${encodeURIComponent(token)}`;
}

/** Scope the credential to organizers even if a member calls the API directly. */
export async function fetchLeagueInviteToken(leagueId: string): Promise<string> {
  const { data, error } = await supabase.rpc('league_invite_token', { p_league_id: leagueId });
  if (error) throw error;
  if (!data) throw new Error('Only organizers can share an active league invite.');
  return data;
}

export async function resetLeagueInvite(leagueId: string): Promise<void> {
  const { error } = await supabase.rpc('reset_league_invite', { p_league_id: leagueId });
  if (error) throw error;
}

/**
 * An invite token held over a sign-in.
 *
 * Google sends people back to the app's origin, not to the URL they started on,
 * so a signed-out person opening an invite link would otherwise land on Browse
 * with the token gone and no idea they had missed anything. Stashing it lets the
 * join finish itself once there is a session.
 */
const PendingInviteKey = 'pending-league-invite';

/** Reads an invite token off the current URL, where an invite link puts it. */
export function inviteTokenFromUrl(): string | null {
  if (Platform.OS !== 'web') return null;

  try {
    return new URL(window.location.href).searchParams.get('invite');
  } catch {
    return null;
  }
}

export async function rememberPendingInvite(token: string) {
  try {
    await AsyncStorage.setItem(PendingInviteKey, token);
    return true;
  } catch {
    return false;
  }
}

export async function takePendingInvite(): Promise<string | null> {
  try {
    const token = await AsyncStorage.getItem(PendingInviteKey);
    // Read once: a token that failed to redeem should not be retried forever.
    if (token) await AsyncStorage.removeItem(PendingInviteKey);
    return token;
  } catch {
    return null;
  }
}
