import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Button, GradientButton, TextLink, Toggle } from '@/components/kit/controls';
import { Card, CardLine, CardRow } from '@/components/kit/layout';
import { colors, radius, text } from '@/constants/design';
import type { LeagueFootprint } from '@/lib/leagues';

const danger = [text.meta, { color: colors.danger }];

/** One field with Cancel and Save, in place of the thing it changes. */
export function Editor({ label, value, numeric = false, placeholder, save, close }: {
  label: string; value: string; numeric?: boolean; placeholder?: string;
  save: (next: string) => Promise<boolean>; close: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    setSaving(true);
    setFailed(false);
    const saved = await save(draft.trim());
    setSaving(false);
    if (saved) close(); else setFailed(true);
  };
  return (
    <View style={{ gap: 10, paddingVertical: 4 }}>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>{label}</Text>
      <TextInput accessibilityLabel={label} value={draft} autoFocus maxLength={numeric ? 4 : 60}
        onChangeText={(next) => setDraft(numeric ? next.replace(/[^0-9]/g, '') : next)}
        keyboardType={numeric ? 'number-pad' : 'default'} placeholder={placeholder} placeholderTextColor={colors.placeholder}
        style={[text.body, { color: colors.ink, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.track,
          borderRadius: radius.inset, paddingHorizontal: 14, height: 48 }]} />
      {failed ? <Text accessibilityRole="alert" style={danger}>Couldn’t save that. Please try again.</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button size="md" label="Cancel" disabled={saving} onPress={close} style={{ flex: 1 }} />
        <GradientButton size="md" label="Save" busy={saving} disabled={!numeric && !draft.trim()} onPress={() => void submit()} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/** Who can find and join the league. Its name is changed beside the title. */
export function LeagueSettings({ flat, isPublic, maxMembers, archived, busy, onVisibility }: {
  flat?: boolean;
  isPublic: boolean; maxMembers: string; archived: boolean; busy: boolean;
  onVisibility: (isPublic: boolean, maxMembers: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <Card gap={8} flat={flat}>
      <Toggle value={isPublic} disabled={busy || archived} label="Open to join"
        onValueChange={(next) => void onVisibility(next, maxMembers)}
        description={archived ? 'Archived leagues are never listed'
          : isPublic ? 'Listed in Find a League, with the next meetup’s address' : 'Only people with your invite link can join'} />
      {isPublic ? (
        <>
          <CardLine />
          {editing ? (
            <Editor label="Member limit" value={maxMembers} numeric placeholder="No limit"
              save={(next) => onVisibility(true, Number(next) ? next : '')} close={() => setEditing(false)} />
          ) : (
            <CardRow title="Member limit" detail={maxMembers ? `${maxMembers} ${maxMembers === '1' ? 'regular' : 'regulars'}. Subs are extra.` : 'No limit'}>
              {archived ? null : <TextLink label="Change" onPress={() => setEditing(true)} />}
            </CardRow>
          )}
        </>
      ) : null}
    </Card>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Archiving leads because it can be undone. Deleting is only offered while there is nothing to lose. */
export function CloseLeague({ flat, archived, busy, members, footprint, paidByCard, onArchive, onDelete }: {
  flat?: boolean;
  archived: boolean; busy: string | null; members: number; footprint: LeagueFootprint | null; paidByCard: boolean;
  onArchive: () => void;
  /** Says why when the league could not be deleted. */
  onDelete: () => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const blocked = footprint === null ? 'Checking what this league holds…'
    : paidByCard ? 'Not available after a card payment'
    : footprint.played ? 'Not available once scores are in' : null;
  return (
    <Card gap={8} flat={flat}>
      <CardRow title={archived ? 'Unarchive' : 'Archive'}
        detail={archived ? 'Brings the league back as it was.' : 'Keeps every score. You can undo it.'}>
        <TextLink label={busy === 'archive' ? 'Saving…' : archived ? 'Unarchive' : 'Archive'} onPress={() => { if (!busy) onArchive(); }} />
      </CardRow>
      <CardLine />
      <CardRow title="Delete" detail={blocked ?? 'Erases the league for everyone. You can’t undo it.'}>
        {blocked || confirming ? null : <TextLink label="Delete" color={colors.danger} onPress={() => { setProblem(null); setConfirming(true); }} />}
      </CardRow>
      {problem ? <Text accessibilityRole="alert" style={danger}>{problem}</Text> : null}
      {confirming && !blocked && footprint ? (
        <View style={{ gap: 10 }}>
          <Text style={[text.meta, { color: colors.ink }]}>
            Delete this league for {count(members, 'member')}
            {footprint.seasons ? `, with ${count(footprint.seasons, 'season')}` : ''}
            {footprint.tables ? ` and ${count(footprint.tables, 'drawn table')}` : ''}? Matches tagged with it stay, as pick-up games.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button size="md" label="Keep it" disabled={busy === 'delete'} onPress={() => setConfirming(false)} style={{ flex: 1 }} />
            <Button size="md" variant="danger" label="Yes, delete" busy={busy === 'delete'} style={{ flex: 1 }}
              onPress={async () => { setProblem(await onDelete()); setConfirming(false); }} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}
