import { Pressable, Text } from 'react-native';

import { CardHeading } from '@/components/kit/cards';
import { Button, GradientButton } from '@/components/kit/controls';
import { Card, InsetWell } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import type { SessionAttendance } from '@/lib/attendance';
import type { LeagueSession } from '@/lib/leagues';
import { unpaidLine } from '@/lib/league-overview';
import { formatWhen, SEATS_PER_MATCH } from '@/lib/matches';

export function OrganizerDashboard({
  next, attendance, scoresDue, tint, manage, draw, scoring, busy, schedule,
}: {
  next: LeagueSession | null;
  attendance?: SessionAttendance;
  scoresDue: LeagueSession[];
  tint: string;
  manage: () => void;
  draw: (session: LeagueSession) => void;
  scoring: (session: LeagueSession) => void;
  busy: string | null;
  schedule?: () => void;
}) {
  const drawn = !!next?.tables;
  const subs = next?.pool?.people.filter(person => person.seated_at !== null).length;
  const going = attendance && (!drawn || subs !== undefined)
    ? attendance.going : undefined;
  const openings = drawn
    ? next?.pool?.tables.reduce((sum, table) => sum + table.free, 0)
    : attendance && attendance.expected_tables * SEATS_PER_MATCH - attendance.going;
  const remaining = scoresDue.reduce((sum, session) => sum + session.unplayed_tables, 0);
  const due = scoresDue[0];
  // Before a draw, silence counts as going, so say how many have not answered.
  const replies = attendance && [
    attendance.not_going ? `${attendance.not_going} can’t make it.` : null,
    attendance.no_answer ? `${attendance.no_answer} ${attendance.no_answer === 1 ? 'hasn’t' : 'haven’t'} replied and ${attendance.no_answer === 1 ? 'counts' : 'count'} as going.` : 'Everyone has replied.',
    unpaidLine(next?.unpaid?.filter(person => person.would_play).map(person => person.name) ?? []),
  ].filter(Boolean).join(' ');

  return (
    <Card gap={14}>
      <Text style={[text.buttonSm, { color: colors.inkMuted }]}>Next meetup</Text>
      {next ? (
        <>
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ${next.location}, ${formatWhen(next.date_time, next.time_zone)}`} onPress={manage}>
            <CardHeading pills={[]} date={new Date(next.date_time)} timeZone={next.time_zone} title={next.location}
              meta={formatWhen(next.date_time, next.time_zone)} edgeColor={tint} />
          </Pressable>
          <Text style={[text.meta, { color: colors.inkMuted }]}>
            {going === undefined || openings === undefined
              ? 'Some counts are unavailable. Check the meetup details.'
              : drawn
                ? [next.tables === 1 ? '1 table drawn' : `${next.tables} tables drawn`,
                    subs ? `${subs} ${subs === 1 ? 'substitute' : 'substitutes'} seated` : null,
                    openings ? `${openings} open ${openings === 1 ? 'seat' : 'seats'}` : 'All seats filled'].filter(Boolean).join(' · ')
                : going ? replies : 'A regular player must be going before you can draw tables.'}
          </Text>
          {!drawn && !!going ? (
            <GradientButton label="Draw tables" icon="shuffle" busy={busy === next.id} onPress={() => draw(next)} />
          ) : null}
          {drawn ? <GradientButton label="Manage tables and substitutes" onPress={manage} /> : null}
        </>
      ) : (
        <>
          <Text style={[text.bodyStrong, { color: colors.ink }]}>No upcoming meetups</Text>
          {schedule ? <GradientButton label="Schedule a meetup" icon="plus" onPress={schedule} /> : null}
        </>
      )}
      {due ? (
        <InsetWell style={{ gap: 8 }}>
          <Text style={[text.bodyStrong, { color: colors.ink }]}>
            {remaining === 1 ? '1 table needs scores' : `${remaining} tables need scores`}
            {scoresDue.length > 1 ? ` across ${scoresDue.length} meetups` : ''}
          </Text>
          <Text style={[text.meta, { color: colors.inkMuted }]}>{due.location} · {formatWhen(due.date_time, due.time_zone)}</Text>
          <Button variant="soft" size="sm" icon="scores" label={due.played ? 'Finish scoring' : 'Add scores'}
            busy={busy === `scores-${due.id}`} onPress={() => scoring(due)} />
        </InsetWell>
      ) : null}
    </Card>
  );
}
