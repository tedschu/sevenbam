import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { Card, SectionHeader } from '@/components/kit/layout';
import { usePoolUpdates } from '@/components/pool-updates';
import { colors, text } from '@/constants/design';
import { dollars } from '@/lib/dues-math';
import { answerInvite, type LeagueInvite } from '@/lib/league-invites';

const muted = [text.meta, { color: colors.inkMuted }];

/** Leagues waiting for this person's answer. Draws nothing when there are none. */
export function MyInvites({ titled = true }: { titled?: boolean }) {
  const { invites, refresh } = usePoolUpdates();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const answer = async (invite: LeagueInvite, join: boolean) => {
    if (busy) return;
    setBusy(invite.id);
    setError(null);
    try {
      await answerInvite(invite.id, join);
      if (join) router.navigate({ pathname: '/leagues', params: { joinedLeague: invite.league_id } });
    } catch {
      setError('That invite is no longer available. Ask the organizer for a new one.');
    }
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
            {invite.dues_cents !== null ? <Text style={muted}>Season dues: {dollars(invite.dues_cents)}. You can pay after you join.</Text> : null}
          </View>
          <Text style={[text.caption, { color: colors.inkMuted }]}>If you join, the league’s organizers can see your email address.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="No thanks" variant="plain" disabled={!!busy} onPress={() => void answer(invite, false)} />
            <GradientButton label="Join" busy={busy === invite.id} onPress={() => void answer(invite, true)} style={{ flex: 1 }} />
          </View>
        </Card>
      ))}
    </>
  );
}
