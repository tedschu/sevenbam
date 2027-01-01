import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { SeasonPrices } from '@/components/season-prices';
import { Button, GradientButton, IconButton, TextLink } from '@/components/kit/controls';
import { Card, CardLine, CardRow, PageSection, ScreenScaffold, TitleBlock } from '@/components/kit/layout';
import { DoneMark, SetupStep } from '@/components/setup-step';
import { colors, text } from '@/constants/design';
import { type DuesSetup, fetchDuesSetup, openDuesSetup, openStripeDashboard, refreshDuesSetup } from '@/lib/dues-setup';
import { nextCheck } from '@/lib/dues-check';
import { priceLines } from '@/lib/dues-math';
import type { DuesSettings } from '@/lib/season-dues-api';

const benefits = [
  'See who has paid at a glance',
  'Unpaid players can’t be drawn into a table',
  'You can still take cash or Venmo',
];

const stripeTips = [
  'Have your phone and your bank account details with you.',
  'Stripe sends a code to sign you in. There is no password to make.',
  'The league details are filled in for you. Just check them.',
  'You can stop partway. Come back here to finish.',
];

const small = [text.caption, { color: colors.inkMuted }];
const heading = [text.bodyStrong, { color: colors.ink }];

export const stripeLines = {
  not_started: 'Connect Stripe to take card payments',
  action_needed: 'Stripe needs more information',
  reviewing: 'Stripe is checking the details',
  ready: 'Stripe is ready',
} as const;

const stepOne = (setup: DuesSetup, someoneElse: boolean) => {
  const payee = setup.payee_name ?? 'Another organizer';
  if (someoneElse) return setup.status === 'ready' ? `${payee} receives this league’s dues.`
    : `${payee} receives this league’s dues and needs to finish the Stripe setup.`;
  return {
    not_started: 'Players pay by card when they join. The money goes to your own Stripe account.',
    action_needed: 'You’ve started, but Stripe needs more information before you can set prices.',
    reviewing: 'Stripe has your details and is reviewing them. There is nothing you need to do.',
    ready: 'Sign in there to see payouts and refunds.',
  }[setup.status];
};

/** Null until it loads, and when dues are not on for this league. */
export function useDuesSetup(leagueId: string) {
  const [setup, setSetup] = useState<DuesSetup | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    void (async () => {
      try {
        const next = await fetchDuesSetup(leagueId);
        if (active) setSetup(next);
        // A review can finish while nobody is on the dues screen.
        if (next?.is_payee && next.status === 'reviewing') {
          await refreshDuesSetup(leagueId);
          const fresh = await fetchDuesSetup(leagueId);
          if (active) setSetup(fresh);
        }
      } catch {
        // Keeps whatever loaded. Without a first answer there is nothing to draw.
      }
    })();
    return () => { active = false; };
  }, [leagueId]));
  return setup;
}

/** The dues section of the organizer's league page. Draws nothing unless dues are on for this league. */
export function SeasonDuesCard({ leagueId, settings, onOpen }: { leagueId: string; settings?: DuesSettings; onOpen: () => void }) {
  const setup = useDuesSetup(leagueId);
  if (!setup) return null;
  return (
    <>
      <PageSection title="Season dues" subtitle="What players pay, and where it goes" />
      <Card gap={10}>
        <CardRow {...priceLines(settings)} />
        <CardLine />
        <CardRow title={setup.status === 'not_started' ? 'Not taking payments yet' : `Paid out to ${setup.payee_name ?? 'an organizer'}`}
          detail={stripeLines[setup.status]}>
          {setup.status === 'ready' ? <DoneMark label="Stripe is connected" /> : null}
        </CardRow>
        <Button label="Open season dues" variant="plain" onPress={onOpen} />
        {setup.is_payee && setup.status === 'ready' ? (
          <TextLink label="Open Stripe dashboard" onPress={() => void openStripeDashboard(leagueId).catch(onOpen)} style={{ alignSelf: 'flex-start', paddingVertical: 6 }} />
        ) : null}
      </Card>
    </>
  );
}

export function SeasonDuesScreen({ league, onBack }: {
  league: { id: string; name: string };
  onBack: () => void;
}) {
  const [setup, setSetup] = useState<DuesSetup | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checks, setChecks] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // Stripe is asked every time, because returning from its page does not say
  // whether setup was finished. If it cannot answer, the last known state stays.
  const load = useCallback(async () => {
    try {
      let next = await fetchDuesSetup(league.id);
      setSetup(next);
      setError(next ? null : 'Season dues are not available for this league.');
      if (next?.is_payee) {
        setChecking(true);
        try {
          await refreshDuesSetup(league.id);
          next = await fetchDuesSetup(league.id);
          setSetup(next);
        } catch {
          setError('Could not check with Stripe. This may be out of date.');
        } finally {
          setChecking(false);
        }
      }
    } catch {
      setError('Could not load season dues. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [league.id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const wait = checking ? null : nextCheck(setup?.status, setup?.is_payee, checks);
  useEffect(() => {
    if (wait === null) return;
    const timer = setTimeout(() => { setChecks((n) => n + 1); void load(); }, wait);
    return () => clearTimeout(timer);
  }, [wait, load]);

  const start = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await openDuesSetup(league.id);
      await load();
    } catch {
      setError('Could not open Stripe. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const openStripe = async () => {
    setError(null);
    try { await openStripeDashboard(league.id); }
    catch { setError('Could not open Stripe. Please try again.'); }
  };

  const someoneElse = setup && setup.status !== 'not_started' && !setup.is_payee;

  return (
    <ScreenScaffold>
      <IconButton icon="chevronLeft" accessibilityLabel="Back to league" onPress={onBack} />
      <TitleBlock title="Season dues" subtitle={league.name} />
      {error ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>{error}</Text> : null}
      {loading ? <ActivityIndicator color={colors.link} /> : null}
      {!loading && !setup ? <Button label="Try again" onPress={() => void load()} /> : null}

      {setup ? (
        <SetupStep number={1} title={setup.status === 'ready' ? 'Stripe is ready' : 'Connect Stripe'}
          state={setup.status === 'ready' ? 'done' : 'now'} detail={stepOne(setup, !!someoneElse)}
          action={setup.status === 'ready' && setup.is_payee ? <TextLink label="Open Stripe" onPress={() => void openStripe()} /> : undefined}>
          {!someoneElse && (setup.status === 'not_started' || setup.status === 'action_needed') ? (
            <View style={{ gap: 8 }}>
              <Text style={heading}>To make it easy</Text>
              {stripeTips.map((tip) => (
                <View key={tip} style={{ flexDirection: 'row', gap: 10 }}>
                  <Text style={small}>•</Text>
                  <Text style={[small, { flex: 1 }]}>{tip}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {someoneElse || setup.status === 'ready' ? null
            : checking || wait !== null ? (
              <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                <ActivityIndicator color={colors.link} />
                <Text style={[text.body, { color: colors.ink, flex: 1 }]}>
                  {setup.status === 'reviewing' ? 'Checking with Stripe. This page updates by itself.' : 'Checking with Stripe'}
                </Text>
              </View>
            ) : setup.status === 'reviewing' ? (
              <>
                <Text style={small}>Stripe is still reviewing. You can leave this page and come back later.</Text>
                <Button label="Check again" onPress={() => { setChecks(0); void load(); }} />
              </>
            )
            : <GradientButton label={setup.status === 'not_started' ? 'Set up payments' : 'Finish in Stripe'} busy={busy} onPress={start} />}
        </SetupStep>
      ) : null}
      {setup ? <SeasonPrices leagueId={league.id} ready={setup.status === 'ready'} /> : null}

      {setup?.status === 'not_started' ? (
        <>
          <Card gap={10}>
            <Text style={heading}>What it costs</Text>
            <Text style={small}>
              Seven Bam keeps 5% to cover the cost of maintaining this app. Stripe’s card fee is about
              2.9% + 30¢. Both come out of the dues.
            </Text>
            <Text style={small}>
              Fees collected through Seven Bam pay for running the league.
            </Text>
          </Card>
          <Card gap={12}>
            <Text style={heading}>What you get</Text>
            {benefits.map((benefit) => (
              <View key={benefit} style={{ flexDirection: 'row', gap: 10 }}>
                <Text style={[text.body, { color: colors.link }]}>✓</Text>
                <Text style={[text.body, { color: colors.ink, flex: 1 }]}>{benefit}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}
    </ScreenScaffold>
  );
}
