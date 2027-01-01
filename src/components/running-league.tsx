import { Pressable, Text, View } from 'react-native';

import { Button, GradientButton, TextLink } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { Card, CardLine } from '@/components/kit/layout';
import { DateTile, StatTile } from '@/components/kit/tiles';
import { StepRow } from '@/components/setup-step';
import { colors, text } from '@/constants/design';
import { attendanceLine, meetupSteps, otherMeetupLine, otherMeetups, type Tally, tablesLine } from '@/lib/league-overview';
import type { LeagueSession } from '@/lib/leagues';
import { formatTimeWithZone } from '@/lib/matches';

const muted = [text.meta, { color: colors.inkMuted }];
const edges = [colors.lime, colors.yellow, colors.coral, colors.violet];
type Count = { value: number; of?: number | null };

/** "January 21, 7:00 pm CST" */
export function dayAndTime(meetup: { date_time: string; time_zone: string | null }) {
  const date = new Date(meetup.date_time);
  return `${date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: meetup.time_zone ?? undefined })}, ${formatTimeWithZone(date, meetup.time_zone)}`;
}

export function SectionTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={{ marginTop: 6, marginBottom: -4 }}>
      <Text accessibilityRole="header" style={[text.sectionTitle, { color: colors.ink }]}>{title}</Text>
      {subtitle ? <Text style={muted}>{subtitle}</Text> : null}
    </View>
  );
}

/** How a league is doing, for its organizer. Each number opens where it comes from. */
export function LeagueNumbers({ regulars, subs, paid, seats, onPlayers, onPaid, onSeats }: {
  regulars: Count;
  subs: number;
  /** Left out when nobody owes dues. */
  paid: Count | null;
  /** Left out when no meetup is coming up. */
  seats: Count | null;
  onPlayers: () => void; onPaid: () => void; onSeats: () => void;
}) {
  const tile = (label: string, count: Count, edgeColor: string, onPress: () => void, note?: string) => (
    <StatTile label={label} value={count.value} detail={count.of ? `of ${count.of}` : undefined} note={note} edgeColor={edgeColor} onPress={onPress} />
  );
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {tile(regulars.value === 1 ? 'Regular' : 'Regulars', regulars, colors.teal, onPlayers, subs ? `${subs} ${subs === 1 ? 'sub' : 'subs'}` : undefined)}
      {paid ? tile('Paid', paid, colors.yellow, onPaid) : null}
      {seats ? tile('Seats filled', seats, colors.coral, onSeats) : null}
    </View>
  );
}

function MeetupHead({ meetup, edge, detail }: { meetup: LeagueSession; edge: string; detail: string }) {
  return (
    <>
      <DateTile date={new Date(meetup.date_time)} timeZone={meetup.time_zone} edgeColor={edge} />
      <View style={{ flex: 1 }}>
        <Text style={[text.bodyStrong, { color: colors.ink }]}>{meetup.location}</Text>
        <Text style={muted}>{detail}</Text>
      </View>
    </>
  );
}
const row = { flexDirection: 'row', alignItems: 'center', gap: 12 } as const;

/** While a league is being set up, its first meetup is only something to look forward to. */
export function FirstMeetup({ meetup, tint, onOpen }: { meetup: LeagueSession; tint: string; onOpen: () => void }) {
  return (
    <Card gap={10}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${meetup.location}, ${dayAndTime(meetup)}`} onPress={onOpen} style={row}><MeetupHead meetup={meetup} edge={tint} detail={dayAndTime(meetup)} /></Pressable>
      <Text style={muted}>Attendance and tables open up here once players join.</Text>
    </Card>
  );
}

/** The next meetup as its three steps, in the order they happen. */
export function NextMeetup({ meetup, tally, tint, busy, onOpen, onEdit, onDraw, onAdd }: {
  meetup: LeagueSession | null; tally: Tally | null; tint: string; busy: boolean;
  onOpen: () => void; onEdit: () => void; onDraw: () => void; onAdd: () => void;
}) {
  if (!meetup) return (
    <Card gap={12}>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>No meetups coming up</Text>
      <GradientButton label="Add a meetup" onPress={onAdd} />
    </Card>
  );
  const steps = meetupSteps(meetup, tally);
  return (
    <Card gap={6}>
      <View style={row}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${meetup.location}, ${dayAndTime(meetup)}`} onPress={onOpen} style={[row, { flex: 1 }]}>
          <MeetupHead meetup={meetup} edge={tint} detail={dayAndTime(meetup)} />
        </Pressable>
        <TextLink label="Edit" accessibilityLabel="Edit the next meetup" onPress={onEdit} />
      </View>
      <View style={{ marginTop: 8 }}><CardLine /></View>
      <StepRow state={steps.attendance} number={1} title="Attendance" detail={attendanceLine(tally)}
        action={<TextLink label="Review" accessibilityLabel="Review attendance" onPress={onOpen} />} />
      <StepRow state={steps.tables} number={2} title="Tables" detail={tablesLine(meetup, tally)}
        action={steps.tables === 'done' ? <TextLink label="Open" accessibilityLabel="Open the tables" onPress={onOpen} /> : undefined}>
        {steps.tables === 'now' ? <GradientButton size="md" label="Draw tables" busy={busy} onPress={onDraw} /> : null}
      </StepRow>
      <StepRow state={steps.scores === 'done' ? 'done' : 'next'} number={3} title="Scores" detail="Add these after you play" />
    </Card>
  );
}

/** Every other meetup on one line each, starting with any still owed scores. */
export function OtherMeetups({ flat, meetups, now, next, tallies, busy, all, onAll, onOpen, onScores, onStandings, onAdd }: {
  flat?: boolean;
  meetups: LeagueSession[]; now: number; next: string | null; tallies: (meetup: LeagueSession) => Tally | null;
  busy: string | null; all: boolean; onAll: () => void;
  onOpen: (meetup: LeagueSession) => void; onScores: (meetup: LeagueSession) => void; onStandings: () => void;
  /** Left out while a meetup is being added. */
  onAdd?: () => void;
}) {
  const { due, rest, hidden } = otherMeetups(meetups, now, next, all);
  const shown = [...due, ...rest];
  return (
    <Card gap={12} flat={flat}>
      {shown.map((meetup, index) => {
        const detail = otherMeetupLine(meetup, tallies(meetup), now);
        return (
          <View key={meetup.id} style={[row, index ? { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12 } : null]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Open ${meetup.location}, ${detail}`} onPress={() => onOpen(meetup)} style={[row, { flex: 1 }]}>
              <MeetupHead meetup={meetup} edge={due.includes(meetup) ? colors.orange : edges[index % edges.length]} detail={detail} />
              {due.includes(meetup) ? null : <Icon name="chevronRight" size={18} color={colors.inkMuted} />}
            </Pressable>
            {due.includes(meetup) ? <TextLink label={busy === `scores-${meetup.id}` ? 'Opening…' : meetup.played ? 'Finish scores' : 'Add scores'} onPress={() => onScores(meetup)} /> : null}
          </View>
        );
      })}
      {shown.length ? null : <Text style={muted}>No other meetups yet.</Text>}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 32, alignItems: 'center' }}>
        {hidden || all ? <TextLink label={all ? 'Show fewer' : `See all ${meetups.length} meetups`} onPress={onAll} /> : <View />}
        <TextLink label="Standings" onPress={onStandings} />
      </View>
      {onAdd ? <Button variant="plain" label="Add a meetup" onPress={onAdd} /> : null}
    </Card>
  );
}
