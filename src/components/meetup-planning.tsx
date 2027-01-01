import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { InsetWell } from '@/components/kit/layout';
import { colors, pillTones, radius, text } from '@/constants/design';
import { openSupportEmail } from '@/lib/contact';
import { rsvpFor } from '@/lib/rsvp';
import type { Availability } from '@/lib/attendance';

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
