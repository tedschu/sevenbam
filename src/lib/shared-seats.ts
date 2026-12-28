/** Pure shared-registration rules. The preview uses these rules with sample data;
 * a future database implementation must enforce the same rules under a session lock. */
export type SharedPair = readonly [string, string];
export type SharedAttendance = {
  primary: string | null;
  answered?: boolean;
  extra: 'none' | 'requested' | 'approved';
};
export const unassigned: SharedAttendance = { primary: null, extra: 'none' };
export type AttendanceChoice = string | 'both' | 'neither';

export function chooseAttendance(pair: SharedPair, current: SharedAttendance, choice: AttendanceChoice, organizer: boolean): SharedAttendance {
  if (choice === 'neither') return unassigned;
  if (choice === 'both') return {
    primary: current.primary && pair.includes(current.primary) ? current.primary : pair[0],
    extra: organizer || current.extra === 'approved' ? 'approved' : 'requested',
  };
  if (!pair.includes(choice)) throw new Error('Choose a member of this shared registration.');
  return { primary: choice, extra: 'none' };
}

export function resolveExtra(current: SharedAttendance, approve: boolean, organizer: boolean): SharedAttendance {
  if (!organizer || current.extra !== 'requested' || !current.primary) throw new Error('Only an organizer can resolve an extra-seat request.');
  return { ...current, extra: approve ? 'approved' : 'none' };
}

export function attendingPlayers(pair: SharedPair, attendance: SharedAttendance): string[] {
  if (!attendance.primary || !pair.includes(attendance.primary)) return [];
  return attendance.extra === 'approved' ? [...pair] : [attendance.primary];
}

/** Average the played scores within each meetup, not across the whole season.
 * Zero is a real score. Unscored meetups are not included. */
export function sharedMeetupPoints(scores: readonly (number | null)[]): number | null {
  const played = scores.filter((score): score is number => score !== null);
  return played.length ? played.reduce((sum, score) => sum + score, 0) / played.length : null;
}

export function sharedSeasonPoints(meetups: readonly (readonly (number | null)[])[]): number {
  return meetups.reduce((total, scores) => total + (sharedMeetupPoints(scores) ?? 0), 0);
}

/** A sample balanced draw: each player appears exactly once, at most four per table. */
export function balancedSharedDraw(players: readonly string[]): string[][] {
  if (new Set(players).size !== players.length) throw new Error('A player cannot occupy two seats.');
  const count = Math.ceil(players.length / 4);
  const tables = Array.from({ length: count }, () => [] as string[]);
  players.forEach((player, index) => tables[index % count].push(player));
  return tables;
}
