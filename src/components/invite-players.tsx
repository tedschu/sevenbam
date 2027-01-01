import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Button, TextLink } from '@/components/kit/controls';
import { colors, radius, text } from '@/constants/design';
import { cancelInvite, fetchSentInvites, invitePlayer, type SentInvite } from '@/lib/league-invites';

const small = [text.caption, { color: colors.inkMuted }];

/** Invite by email, and everyone invited who has not joined. For organizers. */
export function InvitePlayers({ leagueId }: { leagueId: string }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<SentInvite[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    fetchSentInvites(leagueId).then((next) => { if (active) setSent(next); },
      () => { if (active) setNote({ text: 'Could not load the invites you’ve sent.', bad: true }); });
    return () => { active = false; };
  }, [leagueId, revision]);

  const run = async (work: () => Promise<{ text: string; bad?: boolean }>) => {
    if (busy) return;
    setBusy(true);
    try { setNote(await work()); }
    catch (cause) {
      const message = cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : '';
      setNote({ text: message || 'Something went wrong. Please try again.', bad: true });
    } finally { setBusy(false); setRevision((n) => n + 1); }
  };
  const invite = () => void run(async () => {
    const to = email.trim();
    if (!to) return { text: 'Enter an email address.', bad: true };
    const emailed = await invitePlayer(leagueId, to);
    setEmail('');
    return emailed ? { text: `Invited ${to}.` }
      : { text: `${to} is invited, but the email didn’t send. Invite them again to retry, or send the link.`, bad: true };
  });

  return (
    <View style={{ gap: 8 }}>
      <Text style={small}>Invite by email</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TextInput accessibilityLabel="Player’s email address" value={email} onChangeText={(next) => { setNote(null); setEmail(next); }}
          placeholder="name@example.com" placeholderTextColor={colors.placeholder} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} maxLength={254} onSubmitEditing={invite}
          style={[text.body, { flex: 1, minWidth: 0, color: colors.ink, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.track,
            borderRadius: radius.inset, paddingHorizontal: 14, height: 48 }]} />
        <Button label="Invite" variant="outline" busy={busy} onPress={invite} />
      </View>
      {note ? <Text accessibilityRole="alert" style={[text.caption, { color: note.bad ? colors.danger : colors.ink }]}>{note.text}</Text> : null}
      {sent.map((item) => (
        <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[text.body, { color: colors.ink }]}>{item.email}</Text>
            <Text style={small}>Invited {new Date(item.invited_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</Text>
          </View>
          <TextLink label="Cancel" accessibilityLabel={`Cancel the invite to ${item.email}`}
            onPress={() => void run(async () => { await cancelInvite(item.id); return { text: `Canceled the invite to ${item.email}.` }; })} />
        </View>
      ))}
    </View>
  );
}
