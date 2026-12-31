import { Text, View } from 'react-native';

import { CardHeading } from '@/components/kit/cards';
import { Button, GradientButton, TextLink } from '@/components/kit/controls';
import { Card, InsetWell } from '@/components/kit/layout';
import { StatTile } from '@/components/kit/tiles';
import { colors, text } from '@/constants/design';
import type { SessionAttendance } from '@/lib/attendance';
import type { LeagueSession } from '@/lib/leagues';
import { formatWhen, SEATS_PER_MATCH } from '@/lib/matches';

export function OrganizerDashboard({
  season, next, attendance, scoresDue, tint, manage, draw, scoring, busy, schedule, standings,
}: {
  season: string;
  next: LeagueSession | null;
  attendance?: SessionAttendance;
  scoresDue: LeagueSession[];
  tint: string;
  manage: () => void;
  draw: (session: LeagueSession) => void;
  scoring: (session: LeagueSession) => void;
  busy: string | null;
  schedule?: () => void;
  standings: () => void;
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

  return (
    <Card gap={14}>
      <Text style={[text.caption, { color: colors.inkMuted, letterSpacing: 0.8 }]}>
        {next ? 'NEXT MEETUP' : 'SCHEDULE'} · {season}
      </Text>
      {next ? (
        <>
          <CardHeading pills={[]} date={new Date(next.date_time)} title={next.location}
            meta={formatWhen(next.date_time, next.time_zone)} edgeColor={tint} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <StatTile label="Going" value={going ?? '—'} edgeColor={colors.teal} />
            <StatTile label="Out" value={attendance?.not_going ?? '—'} edgeColor={colors.coral} />
            <StatTile label={drawn ? 'Open seats' : 'Est. open'} value={openings ?? '—'} edgeColor={colors.yellow} />
          </View>
          <Text style={[text.meta, { color: colors.inkMuted }]}>
            {going === undefined || openings === undefined
              ? 'Some counts are unavailable. Check the meetup details.'
              : drawn
                ? [next.tables === 1 ? '1 table drawn' : `${next.tables} tables drawn`,
                    subs ? `${subs} ${subs === 1 ? 'substitute' : 'substitutes'} seated` : null,
                    openings ? 'Check the substitute pool' : 'All seats filled'].filter(Boolean).join(' · ')
                : going ? 'Open seats are estimated until you draw tables.' : 'A regular player must be going before you can draw tables.'}
          </Text>
          {attendance && (
            <Text style={[text.meta, { color: colors.inkMuted }]}>
              {attendance.confirmed} confirmed · {attendance.no_answer} awaiting reply (included)
            </Text>
          )}
          {!drawn && !!going ? (
            <GradientButton label="Draw tables" icon="shuffle" busy={busy === next.id} onPress={() => draw(next)} />
          ) : null}
          <Button variant={drawn ? 'dark' : 'soft'} label={drawn ? 'Manage tables & substitutes' : 'Attendance & meetup details'} onPress={manage} />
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
      <TextLink icon="bars" label="Season standings" onPress={standings} style={{ alignSelf: 'flex-start', paddingVertical: 6 }} />
    </Card>
  );
}
