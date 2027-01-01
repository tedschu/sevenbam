import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { JoinChoice } from '@/components/join-choice';
import { Button, GradientButton } from '@/components/kit/controls';
import { Sheet, SheetFooter, SheetHeader } from '@/components/kit/sheet';
import { colors, text } from '@/constants/design';
import { offerHomeScreenPrompt } from '@/hooks/use-home-screen-prompt';
import type { JoiningDues, PlayAs } from '@/lib/joining';
import { joinLeagueWithToken, previewLeagueInvite, takePendingInvite } from '@/lib/leagues';

type Invitation = { token: string; name?: string; dues?: JoiningDues; error?: string; leagueId?: string; existing?: boolean };

export function LeagueInviteSheet({ userId, landingToken, clearLandingToken }: {
  userId: string;
  landingToken: string | null;
  clearLandingToken: () => void;
}) {
  const started = useRef(false);
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const [as, setAs] = useState<PlayAs | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const stored = await takePendingInvite();
      const token = landingToken ?? stored;
      clearLandingToken();
      if (!token) return;
      try {
        const preview = await previewLeagueInvite(token);
        setInvite({ token, ...preview, existing: !!preview.leagueId });
      } catch (cause) {
        setInvite({ token, error: cause instanceof Error ? cause.message : 'Could not open this invitation. Ask the organizer for a new link.' });
      }
    })();
  }, [landingToken, clearLandingToken]);

  if (!invite) return null;
  const close = () => {
    if (busy) return;
    setInvite(null);
    if (invite.leagueId && !invite.existing) void offerHomeScreenPrompt(userId);
  };
  const join = async () => {
    if (busy || !as) return;
    setBusy(true);
    try {
      const leagueId = await joinLeagueWithToken(invite.token, as);
      setInvite({ ...invite, leagueId, error: undefined });
    } catch (cause) {
      setInvite({ ...invite, error: cause instanceof Error ? cause.message : 'Could not join the league. Please open the invitation again.' });
    } finally {
      setBusy(false);
    }
  };
  const openLeague = () => {
    if (!invite.leagueId) return;
    router.navigate({ pathname: '/leagues', params: { joinedLeague: invite.leagueId } });
    close();
  };

  return (
    <Sheet visible onClose={close}>
      <SheetHeader title={invite.existing ? "Already a member" : invite.leagueId ? "You're in!" : invite.error ? 'Invitation could not be opened' : `Join ${invite.name}?`} onClose={close} />
      {invite.existing ? (
        <Text style={[text.body, { color: colors.ink }]}>You’re already a member of {invite.name}. Open the league to see your schedule.</Text>
      ) : invite.leagueId ? (
        <Text style={[text.body, { color: colors.ink }]}>{invite.name} is now in your Leagues. {as === 'substitute' ? 'You’ll see open seats there when the league needs a substitute.' : 'You’re down for every meetup. Open one to say you can’t make it.'}</Text>
      ) : invite.error ? (
        <Text accessibilityRole="alert" style={[text.body, { color: colors.ink }]}>{invite.error}</Text>
      ) : (
        <JoinChoice dues={invite.dues ?? null} value={as} onChange={setAs} disabled={busy} />
      )}
      <SheetFooter>
        {invite.leagueId ? <GradientButton label="View league" onPress={openLeague} style={{ flex: 1 }} />
          : invite.error ? <GradientButton label="Done" onPress={close} style={{ flex: 1 }} />
          : <>
            <Button label="Not now" variant="plain" disabled={busy} onPress={close} />
            <GradientButton label="Join league" busy={busy} disabled={!as} onPress={join} style={{ flex: 1 }} />
          </>}
      </SheetFooter>
    </Sheet>
  );
}
