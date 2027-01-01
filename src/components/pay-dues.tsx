import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { Button, GradientButton, IconButton, Pill } from '@/components/kit/controls';
import { Card, ScreenScaffold, TitleBlock } from '@/components/kit/layout';
import { DateTile } from '@/components/kit/tiles';
import { colors, text } from '@/constants/design';
import { dollars } from '@/lib/dues-math';
import { fetchSessions, type LeagueSession } from '@/lib/leagues';
import { fetchMyDues, type MyDues, openCheckout } from '@/lib/pay-dues';

const places: Record<string, string> = { regular: 'Regular', shared: 'Shared seat', substitute: 'Substitute' };
const pills = {
  unpaid: { label: 'Unpaid', tone: 'sub' },
  paid_directly: { label: 'Paid', tone: 'info' },
  paid_card: { label: 'Paid', tone: 'info' },
  waived: { label: 'No fee to pay', tone: 'neutral' },
} as const;
const pillOf = ({ status, refunded_cents, disputed }: MyDues) =>
  status === 'unpaid' && refunded_cents > 0 ? { label: 'Refunded', tone: 'sub' } as const
  : status === 'paid_card' && disputed ? { label: 'Disputed', tone: 'sub' } as const
  : pills[status as keyof typeof pills] ?? pills.unpaid;

const muted = [text.body, { color: colors.inkMuted }];
const small = [text.caption, { color: colors.inkMuted }];
const heading = [text.bodyStrong, { color: colors.ink }];

// Stripe's message usually arrives within a few seconds of the payment.
const Checks = 12;
const CheckEveryMs = 2500;

const placeIn = (dues: MyDues) => `${places[dues.kind] ?? 'Place'}, ${dues.season_name}`;

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={[strong ? heading : muted, { flex: 1 }]}>{label}</Text>
      <Text style={strong ? heading : muted}>{value}</Text>
    </View>
  );
}

/** A player's own dues, on the league page. Draws nothing when there are none. */
export function MyDuesCard({ leagueId, onOpen }: { leagueId: string; onOpen: () => void }) {
  const [dues, setDues] = useState<MyDues[]>([]);
  useFocusEffect(useCallback(() => {
    let active = true;
    fetchMyDues(leagueId).then(
      (next) => { if (active) setDues(next); },
      () => { if (active) setDues([]); }
    );
    return () => { active = false; };
  }, [leagueId]));
  if (!dues.length) return null;
  const owing = dues.find((item) => item.status === 'unpaid');
  const shown = owing ?? dues[0];
  return (
    <Card gap={10}>
      <Text style={heading}>Your season dues</Text>
      <Pill {...pillOf(shown)} />
      <Text style={muted}>
        {placeIn(shown)}{shown.status === 'waived' ? '' : `, ${dollars(shown.amount_cents)}`}
      </Text>
      {owing ? <GradientButton label="Pay dues" onPress={onOpen} />
        : <Button label="View details" variant="outline" onPress={onOpen} />}
    </Card>
  );
}

function SeasonToPay({ dues, busy, onPay }: { dues: MyDues; busy: boolean; onPay: () => void }) {
  const payee = dues.payee_name ?? 'The league organizer';
  const early = dues.early_bird_until && dues.regular_cents ? dues.regular_cents - dues.amount_cents : 0;
  const unpaid = dues.status === 'unpaid';
  return (
    <>
      <Card gap={12}>
        <Pill {...pillOf(dues)} />
        {early > 0 && dues.regular_cents ? (
          <>
            <Row label={placeIn(dues)} value={dollars(dues.regular_cents)} />
            <Row label={`Early bird until ${new Date(dues.early_bird_until!).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`}
              value={`−${dollars(early)}`} />
            <Row strong label="You pay" value={dollars(dues.amount_cents)} />
          </>
        ) : (
          <Row strong label={placeIn(dues)} value={dues.status === 'waived' ? 'No fee' : dollars(dues.amount_cents)} />
        )}
        {dues.covers ? <Text style={small}>Covers: {dues.covers}</Text> : null}
        {unpaid ? <Text style={small}>Nothing is added at checkout.</Text> : null}
        {unpaid && dues.refunded_cents > 0 ? <Text style={small}>Your card payment was refunded. Pay again to keep playing.</Text> : null}
        {dues.status === 'paid_card' ? <Text style={small}>{dues.disputed ? 'Your bank has disputed this payment. Questions? Ask your organizer.'
          : `Paid by card${dues.refunded_cents > 0 ? `, ${dollars(dues.refunded_cents)} refunded` : ''}. For a refund, ask your organizer.`}</Text> : null}
        {dues.status === 'paid_directly' ? <Text style={small}>Your organizer marked this as paid.</Text> : null}
      </Card>
      {unpaid && dues.can_pay ? (
        <>
          <Card gap={8}>
            <Text style={heading}>Paying {payee}</Text>
            <Text style={small}>
              Your payment goes to the league organizer, who handles refunds. They can see your name, email
              and billing details in Stripe.
            </Text>
          </Card>
          <GradientButton label={`Pay ${dollars(dues.amount_cents)}`} busy={busy} onPress={onPay} />
          <Text style={small}>Paying in cash or Venmo? Your organizer can mark you as paid.</Text>
        </>
      ) : null}
      {unpaid && !dues.can_pay ? (
        <Card><Text style={muted}>Card payments are paused right now. Ask your organizer about paying another way.</Text></Card>
      ) : null}
    </>
  );
}

/** What comes next once a payment is in. Without a meetup to show, it says so. */
function NextMeetup({ season }: { season: string }) {
  const [next, setNext] = useState<LeagueSession | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fetchSessions(season).then((all) => {
      if (!active) return;
      const now = Date.now();
      setNext(all.filter((item) => !item.canceled_at && Date.parse(item.date_time) > now)
        .sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))[0] ?? null);
    }, () => {});
    return () => { active = false; };
  }, [season]);
  // Still loading, or it could not load. The payment is what matters here.
  if (next === undefined) return null;
  if (!next) {
    return <Card><Text style={muted}>No meetups are scheduled yet. They’ll show on the league page.</Text></Card>;
  }
  const at = new Date(next.date_time);
  const zone = next.time_zone ? { timeZone: next.time_zone } : {};
  return (
    <Card gap={12}>
      <Text style={heading}>Your next meetup</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <DateTile date={at} timeZone={next.time_zone} edgeColor={colors.teal} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={heading}>
            {at.toLocaleDateString(undefined, { ...zone, weekday: 'long', month: 'long', day: 'numeric' })}
          </Text>
          <Text style={muted}>{at.toLocaleTimeString(undefined, { ...zone, hour: 'numeric', minute: '2-digit' })}</Text>
          {next.location ? <Text style={small}>{next.location}</Text> : null}
        </View>
      </View>
    </Card>
  );
}

export function PayDuesScreen({ league, paidSeason, onBack }: {
  league: { id: string; name: string };
  /** The season Stripe has just sent them back from, saying the payment went through. */
  paidSeason: string | null;
  onBack: () => void;
}) {
  const [dues, setDues] = useState<MyDues[] | null>(null);
  const [waitingFor, setWaitingFor] = useState(paidSeason);
  const [checksLeft, setChecksLeft] = useState(paidSeason ? Checks : 0);
  const [late, setLate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await fetchMyDues(league.id);
      setDues(next);
      setError(null);
      return next;
    } catch {
      setError('Could not load your dues. Check your connection and try again.');
      return null;
    }
  }, [league.id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // Returning from Stripe proves nothing. The payment shows here once Stripe's
  // own message has reached the server, so look for it a few times.
  useEffect(() => {
    if (checksLeft <= 0) return;
    let active = true;
    const timer = setTimeout(async () => {
      const next = await load();
      if (!active) return;
      if (next && !next.some((item) => item.season_id === waitingFor && item.status === 'unpaid')) return setChecksLeft(0);
      if (checksLeft === 1) setLate(true);
      setChecksLeft(checksLeft - 1);
    }, checksLeft === Checks ? 0 : CheckEveryMs);
    return () => { active = false; clearTimeout(timer); };
  }, [checksLeft, load, waitingFor]);

  const pay = async (season: string) => {
    if (busy) return;
    setBusy(season);
    setError(null);
    try {
      const result = await openCheckout(season);
      if (result === 'leaving') return;
      if (result === 'maybe_paid') { setWaitingFor(season); setLate(false); setChecksLeft(Checks); }
      else await load();
      setBusy(null);
    } catch {
      await load();
      setError('Could not open the payment page. You have not been charged. Please try again.');
      setBusy(null);
    }
  };

  const confirming = checksLeft > 0;
  const justPaid = confirming ? undefined
    : dues?.find((item) => item.season_id === waitingFor && item.status !== 'unpaid');
  const owing = dues?.some((item) => item.status === 'unpaid') ?? false;
  return (
    <ScreenScaffold>
      <IconButton icon="chevronLeft" accessibilityLabel="Back to league" onPress={onBack} />
      <TitleBlock title={confirming ? 'Confirming payment' : justPaid ? 'You’re all set' : 'Your season dues'}
        subtitle={justPaid ? `Your ${justPaid.season_name} dues for ${league.name} are paid.` : league.name} />
      {error ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>{error}</Text> : null}
      {error ? <Button label="Refresh" variant="outline" onPress={() => void load()} /> : null}
      {confirming ? (
        <Card gap={12}>
          <ActivityIndicator color={colors.link} />
          <Text accessibilityLiveRegion="polite" style={heading}>Checking with Stripe</Text>
          <Text style={muted}>This usually takes a few seconds. You can close the app. Your payment won’t be lost.</Text>
        </Card>
      ) : null}
      {!confirming && late && dues?.some((item) => item.season_id === waitingFor && item.status === 'unpaid') ? (
        <Card gap={10}>
          <Text style={heading}>Still waiting to hear from Stripe</Text>
          <Text style={muted}>If you finished paying, it will show here soon. You don’t need to pay again.</Text>
          <Button label="Check again" variant="outline" onPress={() => { setLate(false); setChecksLeft(Checks); }} />
        </Card>
      ) : null}
      {!confirming && dues === null && !error ? <ActivityIndicator color={colors.link} /> : null}
      {!confirming && dues?.length === 0 ? <Card><Text style={muted}>You have no dues to pay in this league.</Text></Card> : null}
      {!confirming ? dues?.map((item) => (
        <SeasonToPay key={item.season_id} dues={item} busy={busy === item.season_id} onPay={() => void pay(item.season_id)} />
      )) : null}
      {justPaid ? <NextMeetup season={justPaid.season_id} /> : null}
      {!confirming && dues && !owing ? <GradientButton label="Go to the league" onPress={onBack} />
        : justPaid ? <Button label="Go to the league" variant="outline" onPress={onBack} /> : null}
    </ScreenScaffold>
  );
}
