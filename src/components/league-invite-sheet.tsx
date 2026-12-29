import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { Sheet, SheetFooter, SheetHeader } from '@/components/kit/sheet';
import { colors, text } from '@/constants/design';
import { offerHomeScreenPrompt } from '@/hooks/use-home-screen-prompt';
import { joinLeagueWithToken, previewLeagueInvite, takePendingInvite } from '@/lib/leagues';

type Invitation = { token: string; name?: string; error?: string; leagueId?: string; existing?: boolean };

export function LeagueInviteSheet({ userId, landingToken, clearLandingToken }: {
  userId: string;
  landingToken: string | null;
  clearLandingToken: () => void;
}) {
  const started = useRef(false);
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);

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
    if (busy) return;
    setBusy(true);
    try {
      const leagueId = await joinLeagueWithToken(invite.token);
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
        <Text style={[text.body, { color: colors.ink }]}>{invite.name} is now in your Leagues. Check the schedule and let your organizer know if you can’t attend.</Text>
      ) : invite.error ? (
        <Text accessibilityRole="alert" style={[text.body, { color: colors.ink }]}>{invite.error}</Text>
      ) : (
        <Text style={[text.body, { color: colors.ink }]}>
          Regular players are assumed to be attending each meetup unless they indicate otherwise. The league organizers can see your email address so they can send you updates. Other players do not see it.
        </Text>
      )}
      <SheetFooter>
        {invite.leagueId ? <GradientButton label="View league" onPress={openLeague} style={{ flex: 1 }} />
          : invite.error ? <GradientButton label="Done" onPress={close} style={{ flex: 1 }} />
          : <>
            <Button label="Not now" variant="plain" disabled={busy} onPress={close} />
            <GradientButton label="Join league" busy={busy} onPress={join} style={{ flex: 1 }} />
          </>}
      </SheetFooter>
    </Sheet>
  );
}
