import type { SessionAttendance } from './attendance';
import type { PoolBoard } from './substitute-pool';

/** Display counts only. The draw and RSVP controls still use the original answers. */
export function organizerAttendance(
  attendance: SessionAttendance | undefined,
  pool: PoolBoard | null | undefined,
  regulars: ReadonlySet<string>,
) {
  if (!attendance || !pool) return attendance;
  const seated = pool.people.filter(person => person.seated_at !== null);
  // The pool includes a regular only when they explicitly declined this meetup.
  const returning = seated.filter(person => regulars.has(person.id)).length;
  return {
    ...attendance,
    going: attendance.going + seated.length,
    confirmed: attendance.confirmed + seated.length,
    not_going: Math.max(0, attendance.not_going - returning),
  };
}
