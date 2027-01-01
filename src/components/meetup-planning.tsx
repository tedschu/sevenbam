import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { InsetWell } from '@/components/kit/layout';
import { EmailGroupButton } from '@/components/email-group-button';
import { colors, pillTones, radius, text } from '@/constants/design';
import { openSupportEmail } from '@/lib/contact';
import { AppOrigin } from '@/lib/change-notice';
import { rsvpFor } from '@/lib/rsvp';
import { supabase } from '@/lib/supabase';
import type { Availability } from '@/lib/attendance';
import type { PoolBoard } from '@/lib/substitute-pool';

/** Says whether this regular is going, with the one button that changes it. */
export function AttendanceChoice({ mine, owes = false, choose }: { mine: Availability | null; owes?: boolean; choose: (value: Availability) => void }) {
  const { title, detail, action, next } = rsvpFor(mine, owes);
  const going = next === 'out';
  const tone = going ? pillTones.info : pillTones.sub;
  return <View style={{ width: '100%', gap: 12, padding: 14, borderRadius: radius.inset, backgroundColor: tone.bg }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name={going ? 'check' : 'close'} size={22} color={tone.fg} strokeWidth={2.6} />
      <View style={{ flex: 1 }}>
        <Text style={[text.sectionTitle, { color: tone.fg }]}>{title}</Text>
        {detail ? <Text style={[text.meta, { color: colors.ink }]}>{detail}</Text> : null}
      </View>
    </View>
    <Button label={action} variant="outline" onPress={() => choose(next)} />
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
    ['Going', answers.filter(r => !r.shared && r.status !== 'out').map(r => name(r.profile_id))],
    ['Shared seats · not confirmed yet', waiting.filter(r => r.shared).map(r => name(r.profile_id))],
    ['Shared seats · confirmed', answers.filter(r => r.shared && r.status === 'in').map(r => name(r.profile_id))],
    ['Seated substitutes', seated.map(p => p.name)],
  ] as const;
  const body = `You’re down as going to ${league} on ${when}. If you can’t make it, open Leagues, select ${league}, find the meetup and tap Can’t make it so we can plan tables. Thank you!\n\n${AppOrigin}/leagues`;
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
            <Text style={[text.meta, { color: colors.inkMuted }]}>Draft an email asking regulars to say if they can’t make it. Review and send it in your mail app.</Text>
              <EmailGroupButton label="Draft reminder" subject={`Can you play? ${league} · ${when}`} body={body}
                emptyMessage="No other players with email addresses to remind."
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

export function RoleSummary({ subs, pairs, manage, contact, memberRole }: {
  subs: string[]; pairs: string[]; manage: () => void;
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
    {memberRole && <>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>{memberRole}</Text>
      <Button size="sm" variant="soft" label={expanded ? 'Hide league roles' : 'Members & roles'} onPress={() => setExpanded(!expanded)} />
    </>}
    {(!memberRole || expanded) && <>
    <Text style={[text.bodyStrong, { color: colors.ink }]}>League subs ({subs.length})</Text>
    <Text style={[text.meta, { color: colors.ink }]}>{subs.join(', ') || 'None yet'}</Text>
    <Text style={[text.bodyStrong, { color: colors.ink }]}>Shared seats this season ({pairs.length})</Text>
    <Text style={[text.meta, { color: colors.ink }]}>{pairs.join(' · ') || 'None yet'}</Text>
    <Text style={[text.meta, { color: colors.inkMuted }]}>Ask your organizer to add you as a sub or pair you with another regular. Include your partner’s name.</Text>
    {contact && <>
      <Button size="sm" label="Email to join the sub pool" onPress={() => requestRole(false)} />
      <Button size="sm" label="Email to share a seat" onPress={() => requestRole(true)} />
      {failed && <Text style={text.meta}>Couldn’t open mail. Contact your organizer at {contact.email}.</Text>}
    </>}
    <Button label="View members" variant="soft" onPress={manage} />
    </>}
  </InsetWell>;
}
