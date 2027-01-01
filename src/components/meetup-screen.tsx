import { type ReactNode, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { EmailGroupButton } from '@/components/email-group-button';
import { Pill, TextLink } from '@/components/kit/controls';
import { Avatar, Card, CardLine } from '@/components/kit/layout';
import { face } from '@/components/member-list';
import { StepMark } from '@/components/setup-step';
import { colors, radius, text } from '@/constants/design';
import { AppOrigin } from '@/lib/change-notice';
import { attendanceGroups, type StepState } from '@/lib/league-overview';
import type { LeagueMember, LeagueSession, SessionTable } from '@/lib/leagues';
import { SEATS_PER_MATCH } from '@/lib/matches';
import type { SharedRegistration } from '@/lib/shared-registration-api';
import { supabase } from '@/lib/supabase';

const muted = [text.meta, { color: colors.inkMuted }];
const strong = [text.bodyStrong, { color: colors.ink }];

/** One of a meetup's three parts, headed by its step. */
export function MeetupPart({ state, number, title, detail, children }: {
  state: StepState; number: number; title: string; detail: string; children: ReactNode;
}) {
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8, marginBottom: -4 }}>
        <StepMark state={state} number={number} />
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[text.sectionTitle, { color: colors.ink }]}>{title}</Text>
          <Text style={muted}>{detail}</Text>
        </View>
      </View>
      <Card gap={12}>{children}</Card>
    </>
  );
}

type Reply = { profile_id: string; status: string | null; shared: boolean };

/** Who is missing and who is filling in. Everyone else is going, so they are one tap away. */
export function MeetupAttendance({ meetup, seats, members, pairs, league, when, upcoming, onSettle }: {
  meetup: LeagueSession;
  /** Everyone at a table, null before the draw, and undefined while they load. */
  seats: { id: string; name: string | null }[] | null | undefined;
  members: LeagueMember[]; pairs: SharedRegistration[]; league: string; when: string; upcoming: boolean;
  onSettle: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ meetup: LeagueSession; rows: Reply[] | null }>();
  useEffect(() => {
    let active = true;
    supabase.from('effective_session_regulars').select('profile_id,status,shared').eq('session_id', meetup.id).eq('counts_seat', true)
      .then(({ data, error }) => { if (active) setResult({ meetup, rows: error ? null : data as Reply[] }); });
    return () => { active = false; };
  }, [meetup, attempt]);

  if (!result || result.meetup.id !== meetup.id || seats === undefined) return <Text style={muted}>Loading who’s going…</Text>;
  if (!result.rows) return (
    <View style={{ gap: 6, alignItems: 'flex-start' }}>
      <Text style={muted}>Couldn’t load who’s going.</Text>
      <TextLink label="Try again" onPress={() => setAttempt(attempt + 1)} />
    </View>
  );
  const name = (id: string) => members.find((member) => member.profile_id === id)?.profile?.name
    ?? seats?.find((seat) => seat.id === id)?.name ?? 'Former member';
  const both = (id: string) => {
    const pair = pairs.find((item) => item.first_player === id || item.second_player === id);
    return pair ? `${name(pair.first_player)} & ${name(pair.second_player)}` : name(id);
  };
  const subs = meetup.pool?.people.filter((person) => person.seated_at !== null) ?? [];
  const rows = result.rows.filter((reply) => !subs.some((sub) => sub.id === reply.profile_id));
  const owing = meetup.unpaid?.filter((player) => player.would_play) ?? [];
  const groups = attendanceGroups(rows.map((reply) => ({ id: reply.profile_id, out: reply.status === 'out' })),
    owing.map((player) => player.profile_id), seats?.map((seat) => seat.id) ?? null);
  const out = rows.filter((reply) => groups.out.includes(reply.profile_id));
  const unpaid = owing.filter((player) => groups.unpaid.includes(player.profile_id));
  const undecided = rows.filter((reply) => reply.shared && reply.status === null && groups.going.includes(reply.profile_id)).map((reply) => both(reply.profile_id));
  const person = (id: string, title: string, detail: string, action?: ReactNode) => (
    <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
      <Avatar player={face(members.find((member) => member.profile_id === id), id, title)} size={34} />
      <View style={{ flex: 1 }}><Text style={strong}>{title}</Text><Text style={muted}>{detail}</Text></View>
      {action}
    </View>
  );
  const names = [...groups.going.filter((id) => !subs.some((sub) => sub.id === id)).map(name), ...subs.map((sub) => `${sub.name} (sub)`)].sort();
  return (
    <>
      {out.length || unpaid.length || groups.unseated.length ? <>
        <Text style={[text.meta, { color: colors.inkMuted }]}>Not playing</Text>
        {out.map((reply) => person(reply.profile_id, reply.shared ? both(reply.profile_id) : name(reply.profile_id), 'Can’t make it'))}
        {unpaid.map((player) => person(player.profile_id, player.name ?? name(player.profile_id), 'Hasn’t paid, so not in the draw',
          <TextLink label="Settle" accessibilityLabel={`Settle dues for ${player.name ?? name(player.profile_id)}`} onPress={() => onSettle(player.profile_id)} />))}
        {groups.unseated.map((id) => person(id, name(id), 'Going, but not at a table'))}
      </> : <Text style={strong}>{names.length ? 'Everyone is playing' : 'Nobody is going yet'}</Text>}
      {subs.length ? <>
        <CardLine />
        <Text style={muted}>Filling in</Text>
        {subs.map((sub) => person(sub.id, sub.name, 'Substitute'))}
      </> : null}
      {undecided.length && upcoming ? <>
        <CardLine />
        <Text style={muted}>{undecided.join(', ')} haven’t said who is playing. The one whose turn it is counts as going.</Text>
      </> : null}
      {all ? <><CardLine /><Text style={[text.body, { color: colors.ink }]}>{names.join(', ')}</Text></> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
        {names.length ? <TextLink label={all ? 'Hide who’s going' : `See all ${names.length} going`} onPress={() => setAll(!all)} /> : null}
        {upcoming ? <EmailGroupButton link label="Email a reminder" subject={`Can you play? ${league} · ${when}`}
          body={`You’re down as going to ${league} on ${when}. If you can’t make it, open Leagues, select ${league}, find the meetup and tap Can’t make it so we can plan tables. Thank you!\n\n${AppOrigin}/leagues`}
          emptyMessage="No other players with email addresses to remind."
          gather={async () => {
            const { data, error } = await supabase.rpc('availability_reminder_contacts', { p_session_id: meetup.id });
            if (error) throw error;
            return data;
          }} /> : null}
      </View>
    </>
  );
}

/** The drawn tables, two names to a line. */
export function TableGrid({ tables, role, emptySeat }: {
  tables: SessionTable[]; role: (id: string) => string; emptySeat: (table: SessionTable, seat: number) => string;
}) {
  const box = { flexBasis: '47%', flexGrow: 1, minHeight: 58, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.inset, borderWidth: 1 } as const;
  return tables.map((table) => (
    <View key={table.id} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={strong}>Table {table.table_number ?? ''}</Text>
        {table.status === 'completed' ? <Pill label="Scored" tone="info" /> : table.status === 'canceled' ? <Pill label="Canceled" tone="sub" /> : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {table.seats.map((seat) => (
          <View key={seat.player_id} style={[box, { backgroundColor: colors.tileFace, borderColor: colors.tileBorder }]}>
            <Text numberOfLines={1} style={strong}>{seat.name ?? 'Unnamed member'}</Text>
            <Text numberOfLines={1} style={muted}>{role(seat.player_id)}</Text>
          </View>
        ))}
        {Array.from({ length: Math.max(0, SEATS_PER_MATCH - table.seats.length) }, (_, seat) => (
          <View key={`open-${seat}`} style={[box, { borderStyle: 'dashed', borderColor: colors.dashed }]}>
            <Text style={strong}>Open seat</Text>
            <Text numberOfLines={1} style={muted}>{emptySeat(table, seat)}</Text>
          </View>
        ))}
      </View>
    </View>
  ));
}
