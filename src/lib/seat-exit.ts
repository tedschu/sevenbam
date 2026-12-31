import type { SessionAttendance } from './attendance';

/**
 * How the viewer can give up a seat at an upcoming league table.
 *
 * Null attendance means the read failed. Undefined means it succeeded without a
 * row, because the viewer is outside the league. The attendance RPC rejects
 * outside substitutes, so they leave the table directly.
 */
export function seatExit(
  attendance: SessionAttendance | null | undefined,
  seat: { seated: boolean; isHost: boolean; finished: boolean }
): 'decline' | 'release' | 'leave' | null {
  if (!seat.seated || seat.finished || attendance === null || attendance?.isShared) return null;
  if (attendance === undefined) return seat.isHost ? null : 'leave';
  return attendance.isRegular && attendance.mine !== 'out' ? 'decline' : 'release';
}
