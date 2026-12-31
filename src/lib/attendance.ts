import { supabase } from './supabase';

/**
 * Who is coming to which meetup.
 *
 * Kept against the meetup rather than against a table, because it has to be
 * answerable before there is a table — that ordering is what lets the draw skip
 * people who are away and produce three tables of three instead of four tables
 * with a hole in one of them. See the migration for the full reasoning.
 */

export type Availability = 'in' | 'out';

export type SessionAttendance = {
  /** What the signed-in member has said, or null if they have not answered. */
  mine: Availability | null;
  /** Only regular players have a standing commitment to this meetup. */
  isRegular: boolean;
  isShared?: boolean;
  roster: number;
  /** Regular players who have not opted out. */
  going: number;
  not_going: number;
  confirmed: number;
  no_answer: number;
  /** What a draw would produce right now. */
  expected_tables: number;
};

export const EmptyAttendance: SessionAttendance = {
  mine: null,
  isRegular: false,
  roster: 0,
  going: 0,
  not_going: 0,
  confirmed: 0,
  no_answer: 0,
  expected_tables: 0,
};

/**
 * Availability for every meetup in a season, keyed by meetup.
 *
 * Two reads rather than one: the counts come from a view that aggregates the whole
 * roster, and "what did I say" is a single row of the underlying table. Joining
 * them in the database would mean a function taking the caller's id, which is
 * exactly the sort of thing RLS already answers for free.
 */
export async function fetchSessionAttendance(
  sessionIds: string[],
  userId: string
): Promise<Record<string, SessionAttendance>> {
  if (sessionIds.length === 0) return {};

  const [summary, mine] = await Promise.all([
    supabase
      .from('session_attendance_summary')
      .select('session_id, is_regular, roster, going, not_going, expected_tables, confirmed, no_answer')
      .in('session_id', sessionIds),
    supabase
      .from('effective_session_regulars')
      .select('session_id, status, shared')
      .eq('profile_id', userId)
      .in('session_id', sessionIds),
  ]);

  if (summary.error) throw summary.error;
  if (mine.error) throw mine.error;

  const answers = new Map(
    (mine.data ?? []).map((row) => [row.session_id, row])
  );

  const byId: Record<string, SessionAttendance> = {};
  for (const row of summary.data ?? []) {
    if (!row.session_id) continue;
    byId[row.session_id] = {
      isRegular: !!row.is_regular,
      isShared: !!answers.get(row.session_id)?.shared,
      mine: row.is_regular ? (answers.get(row.session_id)?.status as Availability | null) ?? null : null,
      roster: row.roster ?? 0,
      going: row.going ?? 0,
      not_going: row.not_going ?? 0,
      confirmed: row.confirmed ?? 0,
      no_answer: row.no_answer ?? 0,
      expected_tables: row.expected_tables ?? 0,
    };
  }

  return byId;
}

/**
 * Say whether you are coming.
 *
 * Runs in the database because saying no after the tables are drawn also has to
 * give the seat up — and that means writing a match hosted by somebody else, which
 * the host-only update policy refuses. Returns how many tables the member has just
 * left, so the screen can say what happened rather than assume.
 */
export async function setAttendance(sessionId: string, status: Availability): Promise<number> {
  const { data, error } = await supabase.rpc('set_session_attendance', {
    p_session_id: sessionId,
    p_status: status,
  });

  if (error) throw error;
  return (data as number) ?? 0;
}

/**
 * Offer a meetup's short tables to people outside the league, or stop.
 *
 * Organizers only, and only tables with an empty chair — flagging a full one would
 * put a table in Browse that nobody can join. Returns how many were opened.
 */
export async function openSessionToSubs(sessionId: string, open: boolean): Promise<number> {
  const { data, error } = await supabase.rpc('open_session_to_subs', {
    p_session_id: sessionId,
    p_open: open,
  });

  if (error) throw error;
  return (data as number) ?? 0;
}


/** Publish only the organizer-provided general area, never the private venue. */
export async function publishSessionSubs(sessionId: string, area: string): Promise<number> {
  const { data, error } = await supabase.rpc('publish_session_subs', {
    p_session_id: sessionId,
    p_location_preview: area.trim(),
  });
  if (error) throw error;
  return data ?? 0;
}
