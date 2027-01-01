import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { JoinChoice } from '@/components/join-choice';
import { Button, GradientButton } from '@/components/kit/controls';
import { Card, SectionHeader } from '@/components/kit/layout';
import { Sheet, SheetFooter, SheetHeader } from '@/components/kit/sheet';
import { usePoolUpdates } from '@/components/pool-updates';
import { colors, text } from '@/constants/design';
import type { JoiningDues, PlayAs } from '@/lib/joining';
import { answerInvite, type LeagueInvite } from '@/lib/league-invites';

const duesOf = (invite: LeagueInvite): JoiningDues => invite.has_dues ? { regular: invite.dues_cents, substitute: invite.sub_dues_cents } : null;
const muted = [text.meta, { color: colors.inkMuted }];

/** Leagues waiting for this person's answer. Draws nothing when there are none. */
export function MyInvites({ titled = true }: { titled?: boolean }) {
  const { invites, refresh } = usePoolUpdates();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState<LeagueInvite | null>(null);
  const [as, setAs] = useState<PlayAs | null>(null);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const answer = async (invite: LeagueInvite, choice: PlayAs | null) => {
    if (busy) return;
    setBusy(invite.id);
    setError(null);
    try {
      await answerInvite(invite.id, choice);
      if (choice) router.navigate({ pathname: '/leagues', params: { joinedLeague: invite.league_id } });
    } catch {
      setError('That invite is no longer available. Ask the organizer for a new one.');
    }
    setJoining(null);
    await refresh();
    setBusy(null);
  };

  if (!invites.length && !error) return null;
  return (
    <>
      {titled ? <SectionHeader title="You’re invited" /> : null}
      {error ? <Text accessibilityRole="alert" style={[text.meta, { color: colors.danger }]}>{error}</Text> : null}
      {invites.map((invite) => (
        <Card key={invite.id} gap={12}>
          <View style={{ gap: 4 }}>
            <Text style={[text.caption, { color: colors.inkMuted }]}>League invite</Text>
            <Text style={[text.sectionTitle, { color: colors.ink }]}>{invite.league_name}</Text>
            <Text style={muted}>Invited by {invite.organizer_name ?? 'the organizer'}</Text>
            {invite.next_meetup ? <Text style={muted}>
              Next meetup: {new Date(invite.next_meetup).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            </Text> : null}
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="No thanks" variant="plain" disabled={!!busy} onPress={() => void answer(invite, null)} />
            <GradientButton label="Join" busy={busy === invite.id} onPress={() => { setAs(null); setJoining(invite); }} style={{ flex: 1 }} />
          </View>
        </Card>
      ))}
      <Sheet visible={!!joining} onClose={() => { if (!busy) setJoining(null); }}>
        {joining ? <>
          <SheetHeader title={`Join ${joining.league_name}?`} onClose={() => { if (!busy) setJoining(null); }} />
          <JoinChoice dues={duesOf(joining)} value={as} onChange={setAs} disabled={!!busy} />
          <SheetFooter>
            <Button label="Not now" variant="plain" disabled={!!busy} onPress={() => setJoining(null)} />
            <GradientButton label="Join league" busy={!!busy} disabled={!as} onPress={() => { if (as) void answer(joining, as); }} style={{ flex: 1 }} />
          </SheetFooter>
        </> : null}
      </Sheet>
    </>
  );
}
