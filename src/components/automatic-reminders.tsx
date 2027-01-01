import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, GradientButton, Toggle } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Card } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import { supabase } from '@/lib/supabase';

export function AutomaticReminders({ leagueId }: { leagueId: string }) {
  const [hours, setHours] = useState<number | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!leagueId) return;
    let active = true;
    supabase.from('league_reminders').select('hours_before').eq('league_id', leagueId).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setError('Couldn’t load player reminders.');
        else setHours(data?.hours_before ?? 0);
      });
    return () => { active = false; };
  }, [leagueId, retry]);

  async function save() {
    if (choice === null || busy) return;
    setBusy(true);
    setError('');
    try {
      const { error } = await supabase.from('league_reminders')
        .upsert({ league_id: leagueId, hours_before: choice });
      if (error) throw error;
      setHours(choice);
      setChoice(null);
    } catch {
      setError('Couldn’t save reminders. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const muted = [text.meta, { color: colors.inkMuted }];
  return <Card gap={8}>
    <Text style={[text.bodyStrong, { color: colors.ink }]}>Email players who haven’t replied</Text>
    {hours === null ? (!error ? <Text style={muted}>Loading…</Text> :
      <Button label="Retry" onPress={() => { setError(''); setRetry(retry + 1); }} />) : <>
      <Text style={muted}>{hours
        ? `On · ${hours} hours before each league night. Each regular or sub who hasn’t said whether they can play gets one email. So do partners on an unconfirmed shared seat.`
        : 'Off · Turn this on once and it covers every league night, including future seasons.'}</Text>
      {choice === null ? <Button size="sm" variant="outline"
        label={hours ? 'Change reminders' : 'Set up reminders'} onPress={() => setChoice(hours || 48)} /> : <>
        <Text style={muted}>Remind regulars and subs who haven’t replied, plus both partners on unconfirmed shared seats. One partner’s response covers both. Players who turned off table updates are skipped.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {[24, 48, 72, 0].map(h => <FilterChip key={h} label={h ? h + ' hours' : 'Off'}
            selected={choice === h} onPress={() => { if (!busy) setChoice(h); }} />)}
        </View>
        {!!choice && <Text style={muted}>If a meetup is already within {choice} hours, reminders can go out right away. We skip the final hour.</Text>}
        <GradientButton label={choice ? 'Save reminders' : 'Turn off reminders'} busy={busy} onPress={save} />
        <Button label="Cancel" disabled={busy} onPress={() => { setChoice(null); setError(''); }} />
      </>}
    </>}
    {!!error && <Text accessibilityRole="alert" style={muted}>{error}</Text>}
  </Card>;
}

export function TableEmailPreference({ value, onValueChange }: {
  value: boolean; onValueChange: (next: boolean) => void;
}) {
  return <Toggle label="Table and substitute updates"
    description="Availability reminders, full tables, substitute openings and seat confirmations."
    value={value} onValueChange={onValueChange} />;
}
