import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { Sheet, SheetFooter, SheetHeader } from '@/components/kit/sheet';
import { colors, text } from '@/constants/design';
import { emailInviteProblem, forgetEmailInvite } from '@/lib/league-invites';
import { signOut } from '@/lib/profile';

const body = [text.body, { color: colors.ink }];

/** Opened from an invite email by someone who cannot see that invite. Says why, instead of showing nothing. */
export function EmailInviteSheet({ email }: { email: string | undefined }) {
  const [problem, setProblem] = useState<'other_address' | 'gone' | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void emailInviteProblem().then((found) => { if (active) setProblem(found); });
    return () => { active = false; };
  }, []);

  if (!problem) return null;
  const close = () => {
    if (busy) return;
    setProblem(null);
    void forgetEmailInvite();
  };
  // The invite is kept, so it is checked again for whoever signs in next.
  const switchAccount = async () => {
    setBusy(true);
    setFailed(false);
    try { await signOut(); }
    catch { setFailed(true); setBusy(false); }
  };

  return (
    <Sheet visible onClose={close}>
      {problem === 'gone' ? (
        <>
          <SheetHeader title="This invite is no longer available" onClose={close} />
          <Text style={body}>It may have been canceled or already answered. Ask the organizer to invite you again.</Text>
          <SheetFooter><GradientButton label="Done" onPress={close} style={{ flex: 1 }} /></SheetFooter>
        </>
      ) : (
        <>
          <SheetHeader title="This invite went to a different email address" onClose={close} />
          <Text style={body}>You’re signed in{email ? ` as ${email}` : ''}. To see the invite, sign out, then sign in with the address the email was sent to.</Text>
          <Text style={body}>Want to use this account? Ask the organizer to invite this address instead.</Text>
          {failed ? <Text accessibilityRole="alert" style={[text.meta, { color: colors.danger }]}>Could not sign out. Please try again.</Text> : null}
          <SheetFooter>
            <Button label="Not now" variant="plain" disabled={busy} onPress={close} />
            <GradientButton label="Sign out" busy={busy} onPress={() => void switchAccount()} style={{ flex: 1 }} />
          </SheetFooter>
        </>
      )}
    </Sheet>
  );
}
