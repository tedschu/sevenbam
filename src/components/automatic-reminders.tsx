import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, GradientButton, TextLink, Toggle } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Card, CardLine } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import { supabase } from '@/lib/supabase';

/** How long before each meetup reminders go out. Zero is off, and null is not known yet. */
export function useReminderHours(leagueId: string) {
  const [hours, setHours] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    supabase.from('league_reminders').select('hours_before').eq('league_id', leagueId).maybeSingle()
      .then(({ data, error }) => { if (active && !error) setHours(data?.hours_before ?? 0); });
    return () => { active = false; };
  }, [leagueId]);
  return [hours, setHours] as const;
}

export function AutomaticReminders({ leagueId, onSaved }: { leagueId: string; onSaved?: (hours: number) => void }) {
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

  async function save(next: number) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { error } = await supabase.from('league_reminders')
        .upsert({ league_id: leagueId, hours_before: next });
      if (error) throw error;
      setHours(next);
      onSaved?.(next);
      setChoice(null);
    } catch {
      setError('Couldn’t save reminders. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const muted = [text.meta, { color: colors.inkMuted }];
  return <Card gap={8} flat>
    {hours === null ? (!error ? <Text style={muted}>Loading…</Text> :
      <Button label="Retry" onPress={() => { setError(''); setRetry(retry + 1); }} />) : <>
      {/* Turning it on asks when first, because emails can go out as soon as it is saved. */}
      <Toggle label="Email players before each meetup" value={!!hours || choice !== null} disabled={busy}
        description={hours ? `Emailed ${hours} hours before each meetup` : 'Off'}
        onValueChange={on => { setError(''); if (on) setChoice(48); else if (hours) { setChoice(null); void save(0); } else setChoice(null); }} />
      <CardLine />
      <Text style={muted}>Regulars are asked to say if they can’t make it, and subs whether they can play. Partners on an unconfirmed shared membership are asked who is coming. Anyone who turned off table updates is skipped.</Text>
      {choice === null ? (hours ? <TextLink label="Change timing" onPress={() => setChoice(hours)} style={{ alignSelf: 'flex-start' }} /> : null) : <>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {[24, 48, 72].map(h => <FilterChip key={h} label={h + ' hours'}
            selected={choice === h} onPress={() => { if (!busy) setChoice(h); }} />)}
        </View>
        <Text style={muted}>If a meetup is already within {choice} hours, emails can go out right away. We skip the final hour.</Text>
        <GradientButton label="Save reminders" size="md" busy={busy} onPress={() => void save(choice)} />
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
