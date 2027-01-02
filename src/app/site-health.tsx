import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, Text, useWindowDimensions, View } from 'react-native';

import { Button, IconButton, SegmentedControl, TextLink } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { Card, CardLine, ScreenScaffold, SectionHeader, TitleBlock } from '@/components/kit/layout';
import { BarChart, HealthTile, ShareBars } from '@/components/site-health-charts';
import { colors, fonts, pillTones, text } from '@/constants/design';
import { dismissSiteCheck, fetchSiteHealth } from '@/lib/site-health';
import {
  chartBars, checkText, dayLabel, errorTimes, longChange, money, shortChange,
  type Range, type SiteCheck, type SiteHealth, type Totals,
} from '@/lib/site-health-math';

const Ranges = [
  { value: '7', label: '7 days' }, { value: '30', label: '30 days' },
  { value: '90', label: '90 days' }, { value: 'all', label: 'All' },
] as const;
const Groups = [{ value: 'day', label: 'By day' }, { value: 'week', label: 'By week' }] as const;
const Per: Record<Range, string> = { 7: 'w/w', 30: 'm/m', 90: 'vs prior', all: '' };

function Heading({ title, detail }: { title: string; detail?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text accessibilityRole="header" style={[text.bodyStrong, { color: colors.ink }]}>{title}</Text>
      {detail ? <Text style={[text.meta, { color: colors.inkMuted }]}>{detail}</Text> : null}
    </View>
  );
}

function Row({ label, detail, value, change }: { label: string; detail?: string; value: string | number; change?: string }) {
  return (
    <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 32 }}>
      <View style={{ flex: 1 }}>
        <Text style={[text.body, { color: colors.ink }]}>{label}</Text>
        {detail ? <Text style={[text.meta, { color: colors.inkMuted }]}>{detail}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={[text.cardTitle, { color: colors.ink }]}>{value}</Text>
        {change ? <Text style={[text.meta, { color: colors.inkMuted }]}>{change}</Text> : null}
      </View>
    </View>
  );
}

function Dot({ ok }: { ok: boolean }) {
  const tone = ok ? pillTones.info : pillTones.sub;
  return (
    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: tone.bg, alignItems: 'center', justifyContent: 'center' }}>
      {ok ? <Icon name="check" size={18} color={tone.fg} strokeWidth={2.4} />
        : <Text style={[text.cardTitle, { color: tone.fg }]}>!</Text>}
    </View>
  );
}

function NeedsAttention({ health, onDismiss }: { health: SiteHealth; onDismiss: (keys: SiteCheck['key'][], dismiss: boolean) => void }) {
  const open = health.checks.filter((check) => !check.dismissed);
  const dismissed = health.checks.filter((check) => check.dismissed);
  return (
    <>
      <SectionHeader title="Needs attention" count={open.length} />
      <Card>
        {open.map((check) => {
          const { title, detail } = checkText(check);
          return (
            <View key={check.key} style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Dot ok={false} />
                <View style={{ flex: 1 }}><Heading title={title} detail={detail} /></View>
                <IconButton icon="close" accessibilityLabel={`Dismiss: ${title}`} onPress={() => onDismiss([check.key], true)} />
              </View>
              {check.key === 'errors' ? health.errors.map((error) => (
                <View key={error.source + error.place + error.problem + error.version} style={{ paddingLeft: 48, gap: 2 }}>
                  <Text style={[text.meta, { color: colors.ink, fontFamily: fonts.semibold }]}>{`${error.place} · ${error.source}${error.version ? ` ${error.version}` : ''}`}</Text>
                  <Text selectable style={[text.meta, { color: colors.ink }]}>{error.problem}</Text>
                  <Text style={[text.meta, { color: colors.inkMuted }]}>{errorTimes(error)}</Text>
                </View>
              )) : null}
            </View>
          );
        })}
        {!open.length || dismissed.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {open.length ? null : <Dot ok />}
            <View style={{ flex: 1 }}>
              <Heading
                title={open.length ? `${dismissed.length} dismissed` : 'No open issues'}
                detail={dismissed.length ? `${open.length ? 'Returns' : `${dismissed.length} dismissed. Returns`} if there is a new one.` : undefined}
              />
            </View>
            {dismissed.length ? <TextLink label="Undo" onPress={() => onDismiss(dismissed.map((check) => check.key), false)} /> : null}
          </View>
        ) : null}
        <CardLine />
        <Row label="Open payment disputes" value={health.disputes} />
        <Row label="Stripe accounts ready" value={`${health.stripe_ready} of ${health.stripe_total}`} />
      </Card>
    </>
  );
}

export default function SiteHealthScreen() {
  const [health, setHealth] = useState<SiteHealth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<Range>('30');
  const [group, setGroup] = useState<'day' | 'week'>('day');
  const wide = useWindowDimensions().width >= 900;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setHealth(await fetchSiteHealth());
      setError(null);
    } catch (cause) {
      setError((cause as { code?: string }).code === '42501'
        ? 'This page is only for the people who run Seven Bam.'
        : 'We couldn’t load the numbers. Please try again.');
    }
    setLoading(false);
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function dismiss(keys: SiteCheck['key'][], on: boolean) {
    try {
      await Promise.all(keys.map((key) => dismissSiteCheck(key, on)));
      await load();
    } catch {
      setError('That didn’t save. Please try again.');
    }
  }

  const title = (
    <>
      <TextLink label="Back to Profile" onPress={() => router.navigate('/profile')} />
      <TitleBlock title="Site health" subtitle="Only the people who run Seven Bam can see this page." />
      {error ? (
        <Card>
          <Text accessibilityRole="alert" style={[text.body, { color: colors.ink }]}>{error}</Text>
          <Button variant="soft" label="Try again" onPress={load} />
        </Card>
      ) : null}
    </>
  );
  if (!health) {
    return <ScreenScaffold>{title}{error ? null : <ActivityIndicator color={colors.link} />}</ScreenScaffold>;
  }

  const now = health.now[range];
  const before = health.before[range];
  const weekly = group === 'week' && range !== '7';
  const span = range === 'all' ? `Since ${dayLabel(health.start)}` : `Past ${range} days`;
  const tile = (key: keyof Totals) => (range === 'all' ? 'All time' : shortChange(now[key], before?.[key], Per[range]));
  const row = (key: keyof Totals) => (range === 'all' ? undefined : longChange(now[key], before?.[key]));
  const compared = range === 'all' ? '' : before
    ? ` ${span} is compared with the ${range} days before.`
    : ` ${range} days can’t be compared yet, because the app opened ${dayLabel(health.start)}.`;

  const people = (
    <>
      <SectionHeader title="People" />
      <Card>
        <Heading title="Active people" detail="Different people who were signed in and used the site or the iPhone app. Each person counts once. Visitors who don’t sign in aren’t counted." />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HealthTile value={health.today} change={shortChange(health.today, health.yesterday_by_now, 'd/d')} label="Today so far" edgeColor={colors.teal} />
          <HealthTile value={now.active} change={tile('active')} label={span} edgeColor={colors.coral} />
        </View>
        <Text style={[text.meta, { color: colors.inkMuted }]}>{`Today is compared with yesterday at the same time.${compared}`}</Text>
        <CardLine />
        <Heading title="Active people over time" />
        {range === '7' ? null : (
          <SegmentedControl options={Groups} value={group} onChange={setGroup} accessibilityLabel="Group the charts" style={{ maxWidth: 220 }} />
        )}
        <BarChart key={`a${range}${group}`} bars={chartBars(health, 'active', range, weekly)} height={120} one="person" many="people" name="Active people over time" />
        <CardLine />
        <Heading title="Where they use it" detail={span} />
        <ShareBars rows={[{ label: 'Web only', count: now.web }, { label: 'Web and iPhone', count: now.both }, { label: 'iPhone only', count: now.app }]} />
        <CardLine />
        <Heading title="New accounts" detail={`${now.new} in this period.${row('new') ? ` ${row('new')}.` : ''} ${health.accounts} people have an account today.`} />
        <BarChart key={`n${range}${group}`} bars={chartBars(health, 'new', range, weekly)} height={72} one="new account" many="new accounts" name="New accounts over time" />
      </Card>
    </>
  );
  const rest = (
    <>
      <SectionHeader title="Leagues" />
      <Card>
        <Heading title={span} />
        <Row label="New leagues" value={now.new_leagues} change={row('new_leagues')} />
        <Row label="Meetups held" detail="Not counting canceled ones" value={now.held} change={row('held')} />
        <Row label="Tables scored" detail="At those meetups" value={now.scored} change={row('scored')} />
        <CardLine />
        <Heading title="Right now" />
        <Row label="Leagues" detail="Not archived. Includes test leagues." value={health.leagues} />
        <Row label="People in a league" detail="Members of at least one league" value={health.league_people} />
        <Row label="Meetups in the next 7 days" value={health.next7} />
        <Row label="Meetups in the next 30 days" value={health.next30} />
      </Card>
      <SectionHeader title="Money" />
      <Card>
        <Heading title={span} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <HealthTile value={money(now.paid)} change={tile('paid')} label="Dues paid" edgeColor={colors.teal} />
          <HealthTile value={money(now.fee)} change={tile('fee')} label="Our 5%" edgeColor={colors.yellow} />
          <HealthTile value={money(now.refunded)} change={tile('refunded')} label="Refunded" edgeColor={colors.coral} />
        </View>
        <Text style={[text.meta, { color: colors.inkMuted }]}>Dues paid is everything players have paid by card. Our 5% comes out of that. Stripe’s own fees aren’t shown.</Text>
      </Card>
      <SectionHeader title="Recent app changes" />
      <Card>
        {health.changes.map((change) => (
          <View key={change.on + change.note} style={{ flexDirection: 'row', gap: 12 }}>
            <Text style={[text.meta, { width: 48, lineHeight: 22, color: colors.inkMuted }]}>{dayLabel(change.on)}</Text>
            <Text style={[text.body, { flex: 1, color: colors.ink }]}>{change.note}</Text>
          </View>
        ))}
        <Text style={[text.meta, { color: colors.inkMuted }]}>If a number moves suddenly, check what changed around then.</Text>
      </Card>
    </>
  );

  return (
    <ScreenScaffold wide refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor={colors.link} />}>
      {title}
      <NeedsAttention health={health} onDismiss={dismiss} />
      <SegmentedControl options={Ranges} value={range} onChange={setRange} accessibilityLabel="Date range" style={{ maxWidth: 420, width: '100%' }} />
      {wide ? (
        <View style={{ flexDirection: 'row', gap: 24, alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 20 }}>{people}</View>
          <View style={{ flex: 1, gap: 20 }}>{rest}</View>
        </View>
      ) : <>{people}{rest}</>}
    </ScreenScaffold>
  );
}
