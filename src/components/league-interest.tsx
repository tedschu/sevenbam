import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Button, TextLink } from '@/components/kit/controls';
import { Card, SectionHeader } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import { dismissNote, type LeagueNote, readNotes, replyToNote, sendNote, withdrawNote } from '@/lib/league-interest';

export function useLeagueNotes() {
  const [notes, setNotes] = useState<LeagueNote[]>([]);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  useFocusEffect(useCallback(() => {
    let active = true;
    if (revision > 0) setFailed(false);
    readNotes().then(rows => {
      if (active) { setNotes(rows); setFailed(false); }
    }).catch(() => {
      if (active) { setFailed(true); setNotes([]); }
    });
    return () => { active = false; };
  }, [revision]));
  return { notes, failed, refresh };
}

export function NoteEditor({ leagueId, inquiry, onDone }: {
  leagueId: string;
  inquiry?: LeagueNote;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async () => {
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      if (inquiry) await replyToNote(inquiry.id, draft);
      else await sendNote(leagueId, draft);
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ gap: 10 }}>
      <Text style={[text.meta, { color: colors.inkMuted }]}>
        {inquiry
          ? 'The player and other organizers can see your reply. You can reply once.'
          : 'Only league organizers see your name and note. Check My Leagues for a reply. Sending a note does not reserve a seat. Notes clear when you join or the listing closes.'}
      </Text>
      <TextInput
        accessibilityLabel={inquiry ? 'Reply to player' : 'Note to organizers'}
        placeholder={inquiry ? 'Write your reply' : 'I’d love to join. When does the next season start?'}
        placeholderTextColor={colors.inkMuted}
        multiline maxLength={500} editable={!busy} value={draft} onChangeText={setDraft}
        style={[text.body, { color: colors.ink, borderColor: colors.dashed, borderWidth: 1,
          borderRadius: 12, padding: 12, minHeight: 96, textAlignVertical: 'top' }]}
      />
      <Text style={[text.caption, { color: colors.inkMuted }]}>{draft.length}/500</Text>
      {failed && <Text accessibilityRole="alert" style={{ color: colors.danger }}>Could not send. Refresh to check for an existing note or reply.</Text>}
      <Button label={inquiry ? 'Send reply' : 'Send note'} variant="dark" disabled={!draft.trim() || busy} busy={busy} onPress={send} />
    </View>
  );
}

function InboxItem({ item, refresh }: { item: LeagueNote; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [dismissFailed, setDismissFailed] = useState(false);
  const close = () => { setOpen(false); refresh(); };
  const dismiss = async () => {
    if (dismissing) return;
    setDismissing(true);
    setDismissFailed(false);
    try { await dismissNote(item.id); refresh(); } catch { setDismissFailed(true); } finally { setDismissing(false); }
  };
  return (
    <Card gap={10}>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>{item.league_name}</Text>
      <Text style={[text.meta, { color: colors.link }]}>
        {item.sent ? 'Your note' : item.player_name || 'Interested player'}
      </Text>
      <Text style={[text.body, { color: colors.ink }]}>{item.note}</Text>
      {item.reply && <>
        <Text style={[text.meta, { color: colors.link }]}>Organizer reply</Text>
        <Text style={[text.body, { color: colors.ink }]}>{item.reply}</Text>
      </>}
      {item.sent && !item.reply && <Text style={[text.meta, {color: colors.inkMuted}]}>Waiting for a reply</Text>}
      {open && item.sent && <>
        <Text style={[text.meta, { color: colors.ink }]}>Remove this note and any reply for both sides?</Text>
        <Button label="Confirm withdrawal" variant="danger" onPress={async () => {
          try { await withdrawNote(item.id); close(); } catch { setFailed(true); }
        }} />
        {failed && <Text style={{color: colors.danger}}>Could not withdraw. Refresh to try again.</Text>}
      </>}
      {open && !item.sent && <NoteEditor leagueId={item.league_id} inquiry={item} onDone={close} />}
      {confirming && <>
        <Text style={[text.meta, { color: colors.ink }]}>Dismiss without replying? This hides the note for all organizers. The player is not told.</Text>
        <Button label="Confirm dismiss" variant="outline" busy={dismissing} onPress={dismiss} />
      </>}
      {dismissFailed && <Text accessibilityRole="alert" style={{ color: colors.danger }}>Could not dismiss. Refresh to try again.</Text>}
      <View style={{ flexDirection: 'row', gap: 20 }}>
        {!confirming && (item.sent || !item.reply) && <TextLink label={open ? 'Cancel' : item.sent ? 'Withdraw note' : 'Reply'} onPress={() => setOpen(!open)} />}
        {!item.sent && !open && <TextLink label={confirming ? 'Cancel' : 'Dismiss'} color={colors.inkMuted}
          onPress={() => { if (item.reply) void dismiss(); else setConfirming(!confirming); }} />}
      </View>
    </Card>
  );
}

export function InterestInbox() {
  const { notes, failed, refresh } = useLeagueNotes();
  if (failed) return <Button label="Retry loading league notes" onPress={refresh} />;
  if (!notes.length) return null;
  return <>
    <SectionHeader title="League notes" count={notes.length} />
    {notes.map(item => <InboxItem key={item.id} item={item} refresh={refresh} />)}
  </>;
}
