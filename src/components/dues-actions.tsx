import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, GradientButton } from '@/components/kit/controls';
import { colors, text } from '@/constants/design';
import { dollars } from '@/lib/dues-math';
import { type DuesSetup, fetchDuesSetup, openStripeDashboard } from '@/lib/dues-setup';
import type { DuesPerson, recordDues } from '@/lib/season-dues-api';

const kinds: Record<string, string> = { regular: 'Regular', shared: 'Shared seat', substitute: 'Substitute' };
export const duesStates: Record<string, { label: string; tone: 'soon' | 'info' | 'neutral' }> = {
  unpaid: { label: 'Unpaid', tone: 'soon' },
  paid_directly: { label: 'Paid', tone: 'info' },
  paid_card: { label: 'Paid', tone: 'info' },
  waived: { label: 'Waived', tone: 'neutral' },
  no_fee: { label: 'No fee', tone: 'neutral' },
};
type Card = Pick<DuesPerson, 'status' | 'refunded_cents' | 'disputed'>;

/** What the pill says. A refund or dispute is shown on top of the plain status. */
export function duesPill(person: Card) {
  if (person.status === 'unpaid' && person.refunded_cents > 0) return { label: 'Refunded', tone: 'soon' } as const;
  if (person.status === 'paid_card' && person.disputed) return { label: 'Disputed', tone: 'soon' } as const;
  return duesStates[person.status];
}

const muted = [text.body, { color: colors.inkMuted }];

export function duesDetail(person: DuesPerson) {
  if (!person.kind) return 'Not playing';
  const kind = kinds[person.kind];
  if (person.status === 'unpaid' && person.refunded_cents > 0) return `${kind}, refunded, needs to pay ${dollars(person.amount_cents ?? 0)}`;
  if (person.status === 'unpaid') return `${kind}, needs to pay ${dollars(person.amount_cents ?? 0)}`;
  if (person.status === 'paid_directly') return `${kind}, ${dollars(person.amount_cents ?? 0)} paid directly`;
  if (person.status === 'paid_card') {
    return `${kind}, ${dollars(person.amount_cents ?? 0)} by card${person.refunded_cents > 0 ? `, ${dollars(person.refunded_cents)} refunded` : ''}`;
  }
  return kind;
}

/** The way into Stripe, for the organizer whose account it is. Anyone else is told who to ask. */
function StripeAccess({ leagueId }: { leagueId: string }) {
  const [setup, setSetup] = useState<DuesSetup | null>(null);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    // Without an answer there is no button. Season dues still has one.
    fetchDuesSetup(leagueId).then((next) => { if (active) setSetup(next); }, () => undefined);
    return () => { active = false; };
  }, [leagueId]);

  if (!setup) return null;
  if (!setup.is_payee) return <Text style={muted}>{setup.payee_name ?? 'Another organizer'} receives these dues and can open this payment in Stripe.</Text>;
  const open = async () => {
    setOpening(true);
    setFailed(false);
    try { await openStripeDashboard(leagueId); }
    catch { setFailed(true); }
    finally { setOpening(false); }
  };
  return (
    <>
      <Button label="Open Stripe" variant="outline" busy={opening} onPress={() => void open()} />
      {failed ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>Could not open Stripe. Please try again.</Text> : null}
    </>
  );
}

/** What an organizer can do about one person's fee, in Season dues and in Members. */
export function DuesActions({ leagueId, person, busy, act }: {
  leagueId: string; person: DuesPerson; busy: boolean; act: (action: Parameters<typeof recordDues>[2]) => void;
}) {
  return (
    <>
      {person.paid_twice ? (
        <Text style={[text.body, { color: colors.danger }]}>
          {person.name ?? 'This player'} has another card payment for this season. Refund the extra one in Stripe.
        </Text>
      ) : null}
      {person.status === 'paid_card' ? (
        <Text style={muted}>{person.disputed
          ? 'Their bank has disputed this payment. It can be answered in Stripe. They can still play.'
          : 'Paid by card. Refunds are made in Stripe.'}</Text>
      ) : person.status === 'unpaid' ? (
        <>
          {person.refunded_cents > 0 ? <Text style={muted}>Their card payment was refunded in full, so they can’t play until this is settled.</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <GradientButton label="Mark as paid" size="md" busy={busy} onPress={() => act('paid_directly')} style={{ flex: 1 }} />
            <Button label="Waive fee" variant="plain" size="md" busy={busy} onPress={() => act('waived')} style={{ flex: 1 }} />
          </View>
          <Text style={[text.meta, { color: colors.inkMuted }]}>Mark cash, Venmo or a check as paid. Seven Bam takes no fee on these.</Text>
        </>
      ) : (
        <>
          <Text style={muted}>Undo this if it was a mistake. They will show as unpaid again.</Text>
          <Button label="Undo" variant="outline" busy={busy} onPress={() => act('undo')} />
        </>
      )}
      {person.status === 'paid_card' || person.paid_twice ? <StripeAccess leagueId={leagueId} /> : null}
    </>
  );
}
