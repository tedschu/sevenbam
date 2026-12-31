import { useState } from 'react';
import { View } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { InsetWell } from '@/components/kit/layout';
import { ThemedText } from '@/components/themed-text';
import type { LeagueSession, TableRule } from '@/lib/leagues';
import { SEATS_PER_MATCH } from '@/lib/matches';

const choices = [
  ['balanced', 'Balance tables', 'Spread players as evenly as possible.'],
  ['pack', 'Fill first', 'Fill each table before starting another, even if one player sits alone.'],
  ['full', 'Full tables only', 'Wait for groups of four. Nobody is left out of the draw.'],
] as const;

export function DrawOptions({ session, going, busy, cancel, draw }: {
  session: LeagueSession;
  going?: number;
  busy: boolean;
  cancel: () => void;
  draw: (rule: TableRule) => Promise<void>;
}) {
  const [rule, setRule] = useState(session.table_rule);
  const [error, setError] = useState('');
  // Nobody who owes dues is drawn, including a substitute who already has a seat.
  const unpaid = session.unpaid ?? [];
  const count = (going ?? 0) - unpaid.filter(p => p.would_play).length
    + (session.pool?.people.filter(p => p.seated_at !== null && !unpaid.some(u => u.profile_id === p.id)).length ?? 0);
  const n = Math.ceil(count / SEATS_PER_MATCH);
  const missing = n * SEATS_PER_MATCH - count;
  const sizes = Array.from({ length: n }, (_, i) => rule === 'pack'
    ? Math.min(SEATS_PER_MATCH, count - i * SEATS_PER_MATCH)
    : Math.ceil((count - i) / n));
  return (
    <InsetWell style={{ gap: 10 }}>
      <ThemedText type="defaultSemiBold">Table rule for this meetup</ThemedText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {choices.map(([value, label]) =>
          <FilterChip key={value} label={label} selected={rule === value}
            onPress={() => { setRule(value); setError(''); }} />
        )}
      </View>
      <ThemedText type="small">{choices.find(([value]) => value === rule)?.[2]}</ThemedText>
      {going !== undefined && count > 0 && <ThemedText type="smallBold">
        {rule === 'full' && missing ? `Estimated shortfall · ${missing} more needed`
          : `Estimated players per table · ${sizes.join(' / ')}`}
      </ThemedText>}
      {session.tables > 0 && <ThemedText type="small">
        Reshuffling replaces manual moves, keeps seated substitutes and closes pool posts.
        {session.subs_open > 0 ? ' All remaining openings will appear on Find a League until the meetup starts.' : ' Open seats stay private.'}
      </ThemedText>}
      {going !== undefined && count === 0 && !session.tables && <ThemedText type="small">{going ? 'Nobody who is going has paid their dues yet.' : 'No players are going yet.'}</ThemedText>}
      {!!error && <ThemedText accessibilityRole="alert" type="smallBold">{error}</ThemedText>}
      <GradientButton label={session.tables ? 'Confirm reshuffle' : 'Confirm draw'} busy={busy} disabled={!session.tables && (going === undefined || count === 0)}
        onPress={() => draw(rule).catch(e => setError(e instanceof Error ? e.message : 'Could not draw tables.'))} />
      <Button variant="plain" label="Cancel" onPress={cancel} disabled={busy} />
    </InsetWell>
  );
}
