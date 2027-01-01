import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { DuesActions, duesDetail, duesPill } from '@/components/dues-actions';
import { Button, GradientButton, Pill, TextLink } from '@/components/kit/controls';
import { DateField } from '@/components/kit/date-field';
import { FilterChip } from '@/components/kit/filters';
import { Card, SectionHeader } from '@/components/kit/layout';
import { Sheet, SheetHeader } from '@/components/kit/sheet';
import { SetupStep } from '@/components/setup-step';
import { colors, radius, text } from '@/constants/design';
import { dayOf, dollars, endOfDay, feeEstimate, parsePrice, parseSubstitutePrice } from '@/lib/dues-math';
import { fetchSeasons } from '@/lib/leagues';
import { type DuesPerson, type DuesSettings, fetchSeasonDues, recordDues, saveSeasonDues, turnOffSeasonDues } from '@/lib/season-dues-api';

const muted = [text.body, { color: colors.inkMuted }];
const small = [text.caption, { color: colors.inkMuted }];
const heading = [text.bodyStrong, { color: colors.ink }];
const messageOf = (cause: unknown, fallback: string) =>
  cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : fallback;

function Field({ label, value, onChange, placeholder, numeric = true }: {
  label: string; value: string; onChange: (next: string) => void; placeholder: string; numeric?: boolean;
}) {
  return (
    <View style={{ gap: 6, flexGrow: 1, flexBasis: numeric ? 130 : '100%' }}>
      <Text style={small}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange} placeholder={placeholder}
        placeholderTextColor={colors.placeholder} keyboardType={numeric ? 'decimal-pad' : 'default'} maxLength={numeric ? 8 : 200}
        style={[text.body, { color: colors.ink, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.track,
          borderRadius: radius.inset, paddingHorizontal: 14, height: 48 }]} />
    </View>
  );
}

function PriceForm({ season, settings, ready, onSaved }: {
  season: string; settings: DuesSettings; ready: boolean; onSaved: () => void;
}) {
  const start = (cents: number | null) => (cents === null ? '' : dollars(cents).slice(1));
  const [regular, setRegular] = useState(start(settings.regular_cents));
  const [early, setEarly] = useState(start(settings.early_bird_cents));
  const [until, setUntil] = useState(settings.early_bird_until ? dayOf(settings.early_bird_until) : '');
  const [shared, setShared] = useState(start(settings.shared_cents));
  const [sub, setSub] = useState(settings.is_on && settings.substitute_cents === null ? '0' : start(settings.substitute_cents));
  const [covers, setCovers] = useState(settings.covers ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const edit = (set: (next: string) => void) => (next: string) => { setError(null); set(next); };
  const regularCents = parsePrice(regular);
  const example = regularCents ?? parsePrice(shared) ?? parseSubstitutePrice(sub);
  const estimate = example ? feeEstimate(example) : null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); onSaved(); }
    catch (cause) { setError(messageOf(cause, 'Could not save. Please try again.')); }
    finally { setBusy(false); }
  };

  const save = () => {
    const [r, e, s] = [regular, early, shared].map(parsePrice);
    const b = parseSubstitutePrice(sub);
    if (r === undefined || e === undefined || s === undefined || b === undefined) return setError('Prices must be between $5 and $500. Substitutes can also be $0.');
    if (r === null && s === null && b === null) return setError('Set at least one price above $0.');
    if (e !== null && (r === null || e >= r)) return setError('The early bird price must be lower than the regular price.');
    const ends = e === null ? null : endOfDay(until);
    if (e !== null && !ends) return setError('Choose the last early bird day.');
    void run(() => saveSeasonDues(season, { p_regular: r, p_early_bird: e, p_early_bird_until: ends, p_shared: s, p_substitute: b, p_covers: covers }));
  };

  if (settings.has_started) {
    return <Card><Text style={muted}>{settings.is_on
      ? 'This season has started, so its prices can no longer change.'
      : 'This season has already started. Set dues before the first meetup of your next season.'}</Text></Card>;
  }
  return (
    <Card gap={14}>
      {!ready ? <Text style={muted}>Stripe needs attention, so prices can’t be changed right now. Finish the Stripe steps above first.</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Field label="Regular" value={regular} onChange={edit(setRegular)} placeholder="$100" />
        <Field label="Early bird" value={early} onChange={edit(setEarly)} placeholder="$85" />
        <Field label="Shared seat, per player" value={shared} onChange={edit(setShared)} placeholder="$60" />
        <Field label="Substitute, per season" value={sub} onChange={edit(setSub)} placeholder="$25" />
        {early.trim() ? (
          <View style={{ gap: 6, flexBasis: '100%' }}>
            <Text style={small}>Last early bird day</Text>
            <DateField label="Last early bird day" value={until} onChange={edit(setUntil)} min={dayOf(new Date().toISOString())} />
          </View>
        ) : null}
        <Field label="What it covers" value={covers} onChange={edit(setCovers)} placeholder="Venue and supplies" numeric={false} />
      </View>
      <Text style={small}>Leave a price blank if you don’t offer it. Enter 0 to let substitutes play free.</Text>
      {estimate && example ? <Text style={small}>
        For a {dollars(example)} card payment, Seven Bam takes {dollars(estimate.sevenBam)} and Stripe about {dollars(estimate.stripe)}. You keep about {dollars(estimate.keep)}.
      </Text> : null}
      {error ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>{error}</Text> : null}
      {ready ? <GradientButton label={settings.is_on ? 'Save prices' : 'Turn on dues'} busy={busy} onPress={save} /> : null}
      {settings.is_on ? <TextLink label="Turn off dues for this season" onPress={() => void run(() => turnOffSeasonDues(season))} /> : null}
    </Card>
  );
}

export function SeasonPrices({ leagueId, ready }: { leagueId: string; ready: boolean }) {
  const [seasons, setSeasons] = useState<{ id: string; name: string }[] | null>(null);
  const [season, setSeason] = useState<string | null>(null);
  const [data, setData] = useState<(Awaited<ReturnType<typeof fetchSeasonDues>> & { season: string }) | null>(null);
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<DuesPerson | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    fetchSeasons(leagueId).then((all) => {
      if (!active) return;
      const current = all.filter((item) => item.status === 'active');
      setSeasons(current);
      setSeason((was) => was ?? current[0]?.id ?? null);
    }, () => { if (active) setError('Could not load seasons.'); });
    return () => { active = false; };
  }, [leagueId, revision]);

  useEffect(() => {
    if (!season) return;
    let active = true;
    fetchSeasonDues(season).then(
      (next) => { if (active) { setData({ ...next, season }); setError(null); } },
      (cause) => { if (active) setError(messageOf(cause, 'Could not load dues.')); }
    );
    return () => { active = false; };
  }, [season, revision]);

  const act = async (action: Parameters<typeof recordDues>[2]) => {
    if (!season || !open || busy) return;
    setBusy(true);
    try { await recordDues(season, open.profile_id, action); setError(null); }
    catch (cause) { setError(messageOf(cause, 'Could not save. Please try again.')); }
    finally { setBusy(false); setOpen(null); refresh(); }
  };

  const shown = data?.season === season ? data : null;
  const owing = shown?.people.filter((person) => person.status !== 'no_fee') ?? [];
  const settled = owing.filter((person) => person.status !== 'unpaid').length;

  // Prices cannot be saved until Stripe is ready, so show a locked step and no form.
  const on = shown?.settings?.is_on;
  if (!ready && !on && !shown?.settings?.has_started) {
    return <SetupStep number={2} title="Set your prices" state="next" detail="This opens once step 1 is finished and Stripe is ready." />;
  }

  return (
    <>
      {on ? <SectionHeader title="Season prices" />
        : <SetupStep number={2} title="Set your prices" state="now" detail="Choose what players pay, then tap Turn on dues." />}
      {error ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>{error}</Text> : null}
      {error ? <Button label="Try again" onPress={refresh} /> : null}
      {seasons?.length === 0 ? <Card><Text style={muted}>Create a season in your league first, then set its prices here.</Text></Card> : null}
      {seasons && seasons.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {seasons.map((item) => <FilterChip key={item.id} label={item.name} selected={item.id === season}
            onPress={() => { setSeason(item.id); setEditing(false); }} />)}
        </View>
      ) : null}
      {season && !shown && !error ? <ActivityIndicator color={colors.link} /> : null}

      {shown?.settings && season && (editing || !shown.settings.is_on) ? (
        <PriceForm key={`${season}-${shown.settings.is_on}`} season={season} settings={shown.settings} ready={ready}
          onSaved={() => { setEditing(false); refresh(); }} />
      ) : null}

      {shown?.settings?.is_on ? (
        <>
          {!editing ? <Button label="View or change prices" variant="outline" onPress={() => setEditing(true)} /> : null}
          <SectionHeader title="Who has paid" />
          <Text style={muted}>{settled} of {owing.length} paid or waived</Text>
          <Card gap={4}>
            {shown.people.map((person) => (
              <Pressable key={person.profile_id} accessibilityRole="button" disabled={person.status === 'no_fee'}
                accessibilityLabel={`${person.name ?? 'Player'}, ${duesDetail(person)}, ${duesPill(person).label}${person.paid_twice ? ', also paid by card' : ''}`}
                onPress={() => setOpen(person)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
                <View style={{ flex: 1 }}>
                  <Text style={heading}>{person.name ?? 'Player'}</Text>
                  <Text style={small}>{duesDetail(person)}</Text>
                  {person.paid_twice ? <Text style={[text.caption, { color: colors.danger }]}>Also paid by card</Text> : null}
                </View>
                <View><Pill {...duesPill(person)} /></View>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}

      <Sheet visible={open !== null} onClose={() => setOpen(null)}>
        {open ? (
          <View style={{ gap: 14 }}>
            <SheetHeader title={open.name ?? 'Player'} eyebrow={<Text style={small}>{duesDetail(open)}</Text>} onClose={() => setOpen(null)} />
            <DuesActions leagueId={leagueId} person={open} busy={busy} act={(action) => void act(action)} />
          </View>
        ) : null}
      </Sheet>
    </>
  );
}
