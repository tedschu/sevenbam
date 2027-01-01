/** The short lines on a league page that say where things stand. */

export type StepState = 'done' | 'now' | 'next';

/** Naming the league is always done by the time anyone sees this. */
export function setupSteps(hasMeetup: boolean, hasPlayers: boolean): { meetups: StepState; players: StepState; finished: boolean } {
  return {
    meetups: hasMeetup ? 'done' : 'now',
    players: hasPlayers ? 'done' : hasMeetup ? 'now' : 'next',
    finished: hasMeetup && hasPlayers,
  };
}

/** Inviting is the organizer's part. Waiting for somebody to join is not, so it never holds up setup. */
export function hasInvited(members: number, outreach: { sent: readonly unknown[]; linkShared: boolean } | null): boolean {
  return members > 1 || !!outreach && (outreach.sent.length > 0 || outreach.linkShared);
}

type Dated = { id: string; date_time: string; time_zone: string | null; canceled_at: string | null };

/** "January to March, 8 meetups". Canceled meetups are left out. */
export function seasonSpan(meetups: readonly Dated[]): string {
  const on = meetups.filter((meetup) => !meetup.canceled_at).sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time));
  if (!on.length) return 'No meetups yet';
  const month = (meetup: Dated) => new Date(meetup.date_time)
    .toLocaleDateString(undefined, { month: 'long', timeZone: meetup.time_zone ?? undefined });
  const [first, last] = [month(on[0]), month(on[on.length - 1])];
  return `${first === last ? first : `${first} to ${last}`}, ${on.length} ${on.length === 1 ? 'meetup' : 'meetups'}`;
}

/**
 * The meetups to list, soonest first: the next two, or the last two once a
 * season is over. Whichever one is open always stays in the list.
 */
export function meetupsToShow<T extends Dated>(meetups: readonly T[], now: number, all: boolean, open: string | null): T[] {
  const sorted = [...meetups].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time));
  if (all) return sorted;
  const coming = sorted.filter((meetup) => !meetup.canceled_at && Date.parse(meetup.date_time) > now).slice(0, 2);
  const short = coming.length ? coming : sorted.slice(-2);
  return sorted.filter((meetup) => short.includes(meetup) || meetup.id === open);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SeatsPerTable = 4;

/** "Two steps done, one to go", for the three things a new league needs. */
export function setupProgress(done: number): string {
  return ['Three steps and you’re ready to play', 'One step done, two to go', 'Two steps done, one to go'][done] ?? 'All set';
}

export type MeetupFacts = Dated & {
  tables: number; unplayed_tables: number; played: boolean;
  pool?: { tables: readonly { free: number }[] } | null;
  unpaid?: readonly { would_play: boolean }[];
};
export type Tally = { playing: number; out: number; unpaid: number; seats: number; open: number };

/** Who is really playing. Before a draw that is everyone going who can be drawn. After it, the seats taken. */
export function meetupTally(meetup: MeetupFacts, counts: { going: number; not_going: number } | undefined): Tally | null {
  if (!counts) return null;
  const unpaid = meetup.unpaid?.filter((player) => player.would_play).length ?? 0;
  if (meetup.tables) {
    if (!meetup.pool) return null;
    const open = meetup.pool.tables.reduce((sum, table) => sum + table.free, 0);
    const seats = meetup.pool.tables.length * SeatsPerTable;
    return { playing: seats - open, out: counts.not_going, unpaid, seats, open };
  }
  const playing = Math.max(0, counts.going - unpaid);
  const seats = Math.ceil(playing / SeatsPerTable) * SeatsPerTable;
  return { playing, out: counts.not_going, unpaid, seats, open: seats - playing };
}

/**
 * Who goes under which heading. Once tables are drawn the seats decide, so somebody
 * who owes dues but has a seat is playing, and a regular without one is not.
 */
export function attendanceGroups(regulars: { id: string; out: boolean }[], owes: string[], seated: string[] | null) {
  const out = regulars.filter((player) => player.out && !seated?.includes(player.id)).map((player) => player.id);
  if (seated) {
    return {
      out,
      unpaid: owes.filter((id) => !seated.includes(id) && !out.includes(id)),
      unseated: regulars.map((player) => player.id).filter((id) => !seated.includes(id) && !out.includes(id) && !owes.includes(id)),
      going: seated,
    };
  }
  return { out, unpaid: owes, unseated: [], going: regulars.map((player) => player.id).filter((id) => !out.includes(id) && !owes.includes(id)) };
}

export function attendanceLine(tally: Tally | null): string {
  if (!tally) return 'Open it to see who is going';
  return [`${tally.playing} going`, tally.out ? `${tally.out} can’t make it` : null,
    tally.unpaid ? `${tally.unpaid} ${tally.unpaid === 1 ? 'hasn’t' : 'haven’t'} paid` : null].filter(Boolean).join(', ');
}

export function tablesLine(meetup: MeetupFacts, tally: Tally | null): string {
  if (meetup.tables) return `${plural(meetup.tables, 'table')} drawn${tally?.open ? `, ${plural(tally.open, 'seat')} open` : ''}`;
  if (!tally) return 'Not drawn yet';
  if (!tally.playing) return 'Nobody can be drawn yet';
  const tables = tally.seats / SeatsPerTable;
  return tally.open ? `${tally.open} more needed for ${plural(tables, 'full table')}` : `Enough for ${plural(tables, 'full table')}`;
}

export function meetupSteps(meetup: MeetupFacts, tally: Tally | null): { attendance: StepState; tables: StepState; scores: StepState } {
  const drawn = meetup.tables > 0;
  const someone = drawn || !tally || tally.playing > 0;
  return {
    attendance: someone ? 'done' : 'now',
    tables: drawn ? 'done' : someone ? 'now' : 'next',
    scores: !drawn ? 'next' : meetup.played && !meetup.unplayed_tables ? 'done' : 'now',
  };
}

/** One line for a meetup that is not the next one. */
export function otherMeetupLine(meetup: MeetupFacts, tally: Tally | null, now: number): string {
  const day = new Date(meetup.date_time).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: meetup.time_zone ?? undefined });
  if (meetup.canceled_at) return `${day}, canceled`;
  if (Date.parse(meetup.date_time) <= now) {
    return !meetup.tables ? `${day}, no tables drawn` : !meetup.unplayed_tables ? `${day}, scores are in`
      : meetup.played ? `${day}. Some scores are missing.` : `${day}. Scores are missing.`;
  }
  return [day, tally ? `${tally.playing} going` : null, tally?.open ? `${plural(tally.open, 'seat')} open` : null].filter(Boolean).join(', ');
}

/** Everything but the next meetup. Ones still owed scores lead, then the two that follow it. */
export function otherMeetups<T extends MeetupFacts>(meetups: readonly T[], now: number, next: string | null, all: boolean): { due: T[]; rest: T[]; hidden: number } {
  const others = meetups.filter((meetup) => meetup.id !== next).sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time));
  const due = others.filter((meetup) => !meetup.canceled_at && Date.parse(meetup.date_time) <= now && meetup.unplayed_tables > 0);
  const quiet = others.filter((meetup) => !due.includes(meetup));
  const coming = quiet.filter((meetup) => !meetup.canceled_at && Date.parse(meetup.date_time) > now).slice(0, 2);
  const rest = all ? quiet : coming.length || due.length || next ? coming : quiet.slice(-2);
  return { due, rest, hidden: quiet.length - rest.length };
}

/** A league card's second line. Undefined means the schedule could not be read. */
export function nextMeetupLine(next: { date_time: string; time_zone: string | null } | 'none' | 'no season' | undefined): string {
  if (next === undefined) return 'Seasons, meetups and standings';
  if (next === 'no season') return 'No season yet';
  if (next === 'none') return 'No meetups coming up';
  return `Next: ${new Date(next.date_time).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: next.time_zone ?? undefined })}`;
}
