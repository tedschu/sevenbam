import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Button, TextLink } from '@/components/kit/controls';
import { colors, radius, text } from '@/constants/design';
import { cancelInvite, invitePlayer, type SentInvite } from '@/lib/league-invites';

const small = [text.caption, { color: colors.inkMuted }];

export type InviteNote = { text: string; bad?: boolean } | null;
const problem = (cause: unknown) => ({
  text: cause && typeof cause === 'object' && 'message' in cause && cause.message ? String(cause.message) : 'Something went wrong. Please try again.',
  bad: true,
});

/** Invite by email. The note lives with the page, since a first invite swaps the checklist for the full page. */
export function InvitePlayers({ leagueId, note, onNote, onSent }: {
  leagueId: string; note: InviteNote; onNote: (note: InviteNote) => void; onSent: () => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  const invite = async () => {
    if (busy) return;
    const to = email.trim();
    if (!to) return onNote({ text: 'Enter an email address.', bad: true });
    setBusy(true);
    try {
      const emailed = await invitePlayer(leagueId, to);
      setEmail('');
      onNote(emailed ? { text: `Invited ${to}.` }
        : { text: `${to} is invited, but the email didn’t send. Invite them again to retry, or send the link.`, bad: true });
      await onSent();
    } catch (cause) { onNote(problem(cause)); }
    finally { setBusy(false); }
  };

  return (
    <View style={{ gap: 8 }}>
      <Text style={small}>Invite by email</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TextInput accessibilityLabel="Player’s email address" value={email} onChangeText={(next) => { onNote(null); setEmail(next); }}
          placeholder="name@example.com" placeholderTextColor={colors.placeholder} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} maxLength={254} onSubmitEditing={() => void invite()}
          style={[text.body, { flex: 1, minWidth: 0, color: colors.ink, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.track,
            borderRadius: radius.inset, paddingHorizontal: 14, height: 48 }]} />
        <Button label="Invite" variant="outline" busy={busy} onPress={() => void invite()} />
      </View>
      {note ? <Text accessibilityRole="alert" style={[text.caption, { color: note.bad ? colors.danger : colors.ink }]}>{note.text}</Text> : null}
    </View>
  );
}

/** Everyone invited by email who has not joined, listed with the members. For organizers. */
export function PendingInvites({ sent, onChanged }: { sent: SentInvite[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<InviteNote>(null);
  const cancel = async (item: SentInvite) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      await cancelInvite(item.id);
      setNote({ text: `Canceled the invite to ${item.email}.` });
    } catch (cause) { setNote(problem(cause)); }
    // Refreshed either way: a failed cancel usually means they have just joined.
    await onChanged();
    setBusy(false);
  };
  if (!sent.length && !note) return null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 12, gap: 4 }}>
      {sent.length ? <Text accessibilityRole="header" style={[text.bodyStrong, { color: colors.ink }]}>Invited, not joined yet</Text> : null}
      {sent.map((item) => (
        <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={[text.body, { color: colors.ink }]}>{item.email}</Text>
            <Text style={small}>Invited {new Date(item.invited_at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}</Text>
          </View>
          <TextLink label="Cancel" accessibilityLabel={`Cancel the invite to ${item.email}`} onPress={() => void cancel(item)} />
        </View>
      ))}
      {note ? <Text accessibilityRole="alert" style={[text.caption, { color: note.bad ? colors.danger : colors.ink }]}>{note.text}</Text> : null}
    </View>
  );
}
