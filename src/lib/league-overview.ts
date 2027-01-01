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

/** "Lena and Ruth haven’t paid, so they’re not in the draw." Past three names it is a count. */
export function unpaidLine(names: readonly (string | null)[]): string | null {
  if (!names.length) return null;
  const first = names.map((name) => name?.trim().split(/\s+/)[0]);
  const who = names.length > 3 || first.some((name) => !name) ? `${names.length} ${names.length === 1 ? 'player' : 'players'}`
    : first.length === 1 ? first[0] : `${first.slice(0, -1).join(', ')} and ${first[first.length - 1]}`;
  return names.length === 1 ? `${who} hasn’t paid, so isn’t in the draw.` : `${who} haven’t paid, so they’re not in the draw.`;
}

/** A league card's second line. Undefined means the schedule could not be read. */
export function nextMeetupLine(next: { date_time: string; time_zone: string | null } | 'none' | 'no season' | undefined): string {
  if (next === undefined) return 'Seasons, meetups and standings';
  if (next === 'no season') return 'No season yet';
  if (next === 'none') return 'No meetups coming up';
  return `Next: ${new Date(next.date_time).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: next.time_zone ?? undefined })}`;
}
