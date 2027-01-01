import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/kit/controls';
import { colors, text } from '@/constants/design';

export function RemoveSeason({ name, next, empty, disabled, remove }: {
  name: string; next?: string; empty: boolean; disabled: boolean; remove: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  if (!next || !empty) return <Text style={[text.meta, { color: colors.inkMuted }]}>
    Only empty seasons with another active season can be removed. Meetups and shared registrations are protected.
  </Text>;
  return <View style={{ gap: 8 }}>
    {confirm ? <>
      <Text style={[text.bodyStrong, { color: colors.ink }]}>Remove {name}?</Text>
      <Text style={[text.meta, { color: colors.ink }]}>This permanently removes the empty season for everyone in the league. {next} will open by default. All other seasons stay intact.</Text>
      <Button variant="danger" label="Confirm removal" disabled={disabled} onPress={async () => {
        setError('');
        try { await remove(); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not remove this season.'); }
      }} />
      <Button label="Keep season" disabled={disabled} onPress={() => { setConfirm(false); setError(''); }} />
    </> : <Button variant="danger" label="Remove empty season" disabled={disabled} onPress={() => setConfirm(true)} />}
    {!!error && <Text accessibilityRole="alert" style={[text.meta, { color: colors.danger }]}>{error}</Text>}
  </View>;
}
