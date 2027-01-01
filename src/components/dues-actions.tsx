import { Text, View } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { colors, text } from '@/constants/design';
import { dollars } from '@/lib/dues-math';
import type { DuesPerson, recordDues } from '@/lib/season-dues-api';

const kinds: Record<string, string> = { regular: 'Regular', shared: 'Shared seat', substitute: 'Substitute' };
export const duesStates: Record<string, { label: string; tone: 'soon' | 'info' | 'neutral' }> = {
  unpaid: { label: 'Unpaid', tone: 'soon' },
  paid_directly: { label: 'Paid', tone: 'info' },
  paid_card: { label: 'Paid', tone: 'info' },
  waived: { label: 'Waived', tone: 'neutral' },
  no_fee: { label: 'No fee', tone: 'neutral' },
};
const muted = [text.body, { color: colors.inkMuted }];

export function duesDetail(person: DuesPerson) {
  if (!person.kind) return 'Not playing';
  const kind = kinds[person.kind];
  if (person.status === 'unpaid') return `${kind}, needs to pay ${dollars(person.amount_cents ?? 0)}`;
  if (person.status === 'paid_directly') return `${kind}, ${dollars(person.amount_cents ?? 0)} paid directly`;
  if (person.status === 'paid_card') return `${kind}, ${dollars(person.amount_cents ?? 0)} by card`;
  return kind;
}

/** What an organizer can do about one person's fee, in Season dues and in Members. */
export function DuesActions({ person, busy, act }: {
  person: DuesPerson; busy: boolean; act: (action: Parameters<typeof recordDues>[2]) => void;
}) {
  return (
    <>
      {person.paid_twice ? (
        <Text style={[text.body, { color: colors.danger }]}>
          {person.name ?? 'This player'} has another card payment for this season. Refund the extra one in Stripe.
        </Text>
      ) : null}
      {person.status === 'paid_card' ? (
        <Text style={muted}>Paid by card. To refund it, open your Stripe dashboard.</Text>
      ) : person.status === 'unpaid' ? (
        <>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GradientButton label="Mark as paid" size="md" busy={busy} onPress={() => act('paid_directly')} style={{ flex: 1 }} />
            <Button label="Waive fee" variant="outline" size="md" busy={busy} onPress={() => act('waived')} style={{ flex: 1 }} />
          </View>
          <Text style={[text.meta, { color: colors.inkMuted }]}>Mark cash, Venmo or a check as paid. Seven Bam takes no fee on these.</Text>
        </>
      ) : (
        <>
          <Text style={muted}>Undo this if it was a mistake. They will show as unpaid again.</Text>
          <Button label="Undo" variant="outline" busy={busy} onPress={() => act('undo')} />
        </>
      )}
    </>
  );
}
