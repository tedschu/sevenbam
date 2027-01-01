import { useEffect, useState } from 'react';
import Svg, { Path } from 'react-native-svg';
import { Icon } from '@/components/kit/icons';
import { Pressable, Text, View } from 'react-native';
import { Button } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { InsetWell } from '@/components/kit/layout';
import { EmailGroupButton } from '@/components/email-group-button';
import { colors, text } from '@/constants/design';
import { openSupportEmail } from '@/lib/contact';
import { AppOrigin } from '@/lib/change-notice';
import { supabase } from '@/lib/supabase';
import type { Availability } from '@/lib/attendance';
import type { PoolBoard } from '@/lib/substitute-pool';

const steps = [
  ['Set up Members first', 'Turn on Substitute pool for each sub. If they only fill gaps, switch off Regular player next. These roles apply across seasons.'],
  ['Pair shared seats', 'Before either partner’s first draw, choose Create shared registration in Members and select two regulars. They alternate by date and combine points for this season. Either partner can confirm who plays each night. Check each meetup for changes or requests to play together.'],
  ['Collect replies', 'Ask players to open Leagues, choose this league and season, then tap Confirm going or Can’t make it on the date. No reply still puts them in the draw. Set up Automatic reminders once for the league. Use Attendance & reminders to check names or draft an extra email.'],
  ['Draw tables', 'Check the shared seats and replies first. Choose how to distribute players across tables of up to four. A decline may change the table count, so check the actual openings after drawing.'],
  ['Fill privately', 'In Substitute pool, seat an available sub directly or post one opening at a time to league subs. Close posts to withdraw unclaimed seats. A player dropping out after the draw releases their seat. Check the table again before play.'],
  ['Record scores', 'When play starts, open the meetup and add scores. Check Season standings afterward. Scoring locks the draw.'],
];

export function OrganizerGuide() {
  const [open, setOpen] = useState(false);
  return <View style={{ gap: 10 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={open ? 'Close organizer guide' : 'Organizer guide'}
      accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}
      style={({ pressed }) => ({
        backgroundColor: pressed ? '#08584F' : '#0B6A60', borderRadius: 18, padding: 16,
        flexDirection: 'row', alignItems: 'center', gap: 12,
      })}>
      <View style={{ backgroundColor: '#CCF6E7', padding: 9, borderRadius: 12 }}>
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"
            fill="none" stroke="#07594E" strokeWidth={1.9} strokeLinejoin="round" />
        </Svg>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[text.bodyStrong, { fontSize: 18, color: colors.white }]}>Organizer guide</Text>
        <Text style={[text.meta, { color: '#DCFFF4' }]}>Plan league night in 6 steps</Text>
      </View>
      <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
        <Icon name="chevronDown" color={colors.white} size={22} />
      </View>
    </Pressable>
    {open && <InsetWell style={{ gap: 14 }}>
      {steps.map(([title, body], i) => <View key={title} style={{ gap: 3 }}>
        <Text style={[text.bodyStrong, { color: colors.ink }]}>{i + 1}. {title}</Text>
        <Text style={[text.meta, { color: colors.ink }]}>{body}</Text>
      </View>)}
    </InsetWell>}
  </View>;
}

export function AttendanceChoice({ mine, owes = false, choose }: { mine: Availability | null; owes?: boolean; choose: (value: Availability) => void }) {
  return <View style={{ width: '100%', gap: 8 }}>
    {mine === null && <Text style={[text.meta, { color: colors.inkMuted }]}>{owes ? 'Please say whether you can make it.' : 'You’re in the draw by default. Please confirm or decline.'}</Text>}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <FilterChip label={mine === 'in' ? 'Going' : 'Confirm going'} selected={mine === 'in'} selectedTone="info" onPress={() => choose('in')} />
      <FilterChip label="Can't make it" selected={mine === 'out'} selectedTone="sub" onPress={() => choose('out')} />
    </View>
  </View>;
}

type Reply = { profile_id: string; status: string | null; shared: boolean };
type Props = {
  session: { id: string; pool?: PoolBoard | null };
  name: (id: string) => string;
  partner: (id: string) => string | undefined;
  league: string;
  when: string;
  userId: string;
};

export function AttendanceList({ session, name, partner, league, when, userId }: Props) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ session: Props['session']; rows: Reply[] | null }>();
  const rows = result?.session === session ? result.rows : undefined;
  const failed = rows === null;
  useEffect(() => {
    if (!open) return;
    let current = true;

    supabase.from('effective_session_regulars').select('profile_id,status,shared')
      .eq('session_id', session.id).eq('counts_seat', true)
      .then(({ data, error }) => {
        if (!current) return;
        setResult({ session, rows: error ? null : data });
      });
    return () => { current = false; };
  }, [session, open]);
  const seated = session.pool?.people.filter(p => p.seated_at !== null) ?? [];
  const answers = (rows ?? []).filter(r => !seated.some(p => p.id === r.profile_id));
  const waiting = answers.filter(r => r.status === null);
  const groups = [
    ['Can’t make it', answers.filter(r => r.status === 'out').map(r =>
      r.shared ? [name(r.profile_id), partner(r.profile_id)].filter(Boolean).join(' & ') : name(r.profile_id))],
    ['No reply · included in draw', waiting.map(r => r.shared ? name(r.profile_id) + ' (shared)' : name(r.profile_id))],
    ['Confirmed', answers.filter(r => !r.shared && r.status === 'in').map(r => name(r.profile_id))],
    ['Shared seats · confirmed', answers.filter(r => r.shared && r.status === 'in').map(r => name(r.profile_id))],
    ['Seated substitutes', seated.map(p => p.name)],
  ] as const;
  const body = `Please update your availability for ${league} on ${when}. Open Leagues, select ${league} and find the meetup. Tap Confirm going or Can’t make it so we can plan tables. Thank you!\n\n${AppOrigin}/leagues`;
  return <View style={{ gap: 8 }}>
    <Button variant="soft" label={open ? 'Hide attendance' : 'Attendance & reminders'} onPress={() => { setResult(undefined); setOpen(!open); }} />
    {open && <InsetWell style={{ gap: 10 }}>
      {failed ? <Text>Couldn’t load replies. Close and reopen attendance to retry.</Text>
        : !(rows) ? <Text>Loading replies…</Text> : <>
          {!session.pool && <Text>Substitute seats unavailable. Showing regular replies only.</Text>}
          {groups.map(([title, names], i) => (names.length || i < 2) ? <View key={title}>
            <Text style={[text.bodyStrong, { color: colors.ink }]}>{title} ({names.length})</Text>
            <Text style={[text.meta, { color: colors.ink }]}>{names.sort().join(', ') || 'None'}</Text>
          </View> : null)}
          {waiting.some(r => !r.shared && r.profile_id !== userId) && <>
            <Text style={[text.meta, { color: colors.inkMuted }]}>Draft an email to other regulars who haven’t replied. Review and send it in your mail app.</Text>
              <EmailGroupButton label="Draft reminder" subject={`Can you play? ${league} · ${when}`} body={body}
                emptyMessage="No other unanswered players with email addresses."
                gather={async () => {
                  const { data, error } = await supabase.rpc('availability_reminder_contacts', { p_session_id: session.id });
                  if (error) throw error;
                  return data;
                }} />
          </>}
        </>}
    </InsetWell>}
  </View>;
}

export function RoleSummary({ subs, pairs, organizer, manage, contact, memberRole }: {
  subs: string[]; pairs: string[]; organizer: boolean; manage: () => void;
  memberRole?: string;
  contact?: { email: string; league: string; season: string; player: string };
}) {
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  async function requestRole(shared: boolean) {
    if (!contact) return;
    setFailed(false);
    try {
      await openSupportEmail({
        to: contact.email,
        subject: contact.league + (shared ? ' · Shared seat request' : ' · Substitute request'),
        body: shared
          ? `Could you pair me with [partner name] for a shared seat in ${contact.season}? Thanks, ${contact.player}`
          : `Could you add me to the substitute pool for ${contact.league}? Thanks, ${contact.player}`,
      });
    } catch { setFailed(true); }
  }
  return <InsetWell style={{ gap: 6 }}>
    {!organizer && memberRole && <>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>{memberRole}</Text>
      <Button size="sm" variant="soft" label={expanded ? 'Hide league roles' : 'Members & roles'} onPress={() => setExpanded(!expanded)} />
    </>}
    {(organizer || !memberRole || expanded) && <>
    <Text style={[text.bodyStrong, { color: colors.ink }]}>League subs ({subs.length})</Text>
    <Text style={[text.meta, { color: colors.ink }]}>{subs.join(', ') || 'None yet'}</Text>
    <Text style={[text.bodyStrong, { color: colors.ink }]}>Shared seats this season ({pairs.length})</Text>
    <Text style={[text.meta, { color: colors.ink }]}>{pairs.join(' · ') || 'None yet'}</Text>
    {!organizer && <Text style={[text.meta, { color: colors.inkMuted }]}>Ask your organizer to add you as a sub or pair you with another regular. Include your partner’s name.</Text>}
    {!organizer && contact && <>
      <Button size="sm" label="Email to join the sub pool" onPress={() => requestRole(false)} />
      <Button size="sm" label="Email to share a seat" onPress={() => requestRole(true)} />
      {failed && <Text style={text.meta}>Couldn’t open mail. Contact your organizer at {contact.email}.</Text>}
    </>}
    <Button label={organizer ? 'Manage members & roles' : 'View members'} variant="soft" onPress={manage} />
    </>}
  </InsetWell>;
}
