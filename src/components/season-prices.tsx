import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { Button, GradientButton, Pill, TextLink } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Card, SectionHeader } from '@/components/kit/layout';
import { Sheet, SheetHeader } from '@/components/kit/sheet';
import { colors, radius, text } from '@/constants/design';
import { dayOf, dollars, endOfDay, feeEstimate, parsePrice } from '@/lib/dues-math';
import { fetchSeasons } from '@/lib/leagues';
import { type DuesPerson, type DuesSettings, fetchSeasonDues, recordDues, saveSeasonDues, turnOffSeasonDues } from '@/lib/season-dues-api';

const kinds: Record<string, string> = { regular: 'Regular', shared: 'Shared seat', substitute: 'Substitute' };
const states: Record<string, { label: string; tone: 'sub' | 'info' | 'neutral' }> = {
  unpaid: { label: 'Unpaid', tone: 'sub' },
  paid_directly: { label: 'Paid', tone: 'info' },
  paid_card: { label: 'Paid', tone: 'info' },
  waived: { label: 'Waived', tone: 'neutral' },
  no_fee: { label: 'No fee', tone: 'neutral' },
};
const muted = [text.body, { color: colors.inkMuted }];
const small = [text.caption, { color: colors.inkMuted }];
const heading = [text.bodyStrong, { color: colors.ink }];
const messageOf = (cause: unknown, fallback: string) =>
  cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : fallback;

function detail(person: DuesPerson) {
  if (!person.kind) return 'Not playing';
  const kind = kinds[person.kind];
  if (person.status === 'unpaid') return `${kind}, needs to pay ${dollars(person.amount_cents ?? 0)}`;
  if (person.status === 'paid_directly') return `${kind}, ${dollars(person.amount_cents ?? 0)} paid directly`;
  if (person.status === 'paid_card') return `${kind}, ${dollars(person.amount_cents ?? 0)} by card`;
  return kind;
}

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
  const [sub, setSub] = useState(start(settings.substitute_cents));
  const [covers, setCovers] = useState(settings.covers ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const edit = (set: (next: string) => void) => (next: string) => { setError(null); set(next); };
  const regularCents = parsePrice(regular);
  const example = regularCents ?? parsePrice(shared) ?? parsePrice(sub);
  const estimate = example ? feeEstimate(example) : null;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await work(); onSaved(); }
    catch (cause) { setError(messageOf(cause, 'Could not save. Please try again.')); }
    finally { setBusy(false); }
  };

  const save = () => {
    const [r, e, s, b] = [regular, early, shared, sub].map(parsePrice);
    if (r === undefined || e === undefined || s === undefined || b === undefined) return setError('Prices must be between $5 and $500.');
    if (r === null && s === null && b === null) return setError('Set at least one price.');
    if (e !== null && (r === null || e >= r)) return setError('The early bird price must be lower than the regular price.');
    const ends = e === null ? null : endOfDay(until);
    if (e !== null && !ends) return setError('Enter the last early bird day as YYYY-MM-DD.');
    void run(() => saveSeasonDues(season, { p_regular: r, p_early_bird: e, p_early_bird_until: ends, p_shared: s, p_substitute: b, p_covers: covers }));
  };

  if (settings.has_started) {
    return <Card><Text style={muted}>{settings.is_on
      ? 'This season has started, so its prices can no longer change.'
      : 'This season has already started. Set dues before the first meetup of your next season.'}</Text></Card>;
  }
  return (
    <Card gap={14}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Field label="Regular" value={regular} onChange={edit(setRegular)} placeholder="$100" />
        <Field label="Early bird" value={early} onChange={edit(setEarly)} placeholder="$85" />
        <Field label="Shared seat, per player" value={shared} onChange={edit(setShared)} placeholder="$60" />
        <Field label="Substitute, per season" value={sub} onChange={edit(setSub)} placeholder="$25" />
        {early.trim() ? <Field label="Last early bird day" value={until} onChange={edit(setUntil)} placeholder="YYYY-MM-DD" numeric={false} /> : null}
        <Field label="What it covers" value={covers} onChange={edit(setCovers)} placeholder="Venue and supplies" numeric={false} />
      </View>
      <Text style={small}>Leave a price blank if you don’t offer it.</Text>
      {estimate && example ? <Text style={small}>
        For a {dollars(example)} card payment, Seven Bam takes {dollars(estimate.sevenBam)} and Stripe about {dollars(estimate.stripe)}. You keep about {dollars(estimate.keep)}.
      </Text> : null}
      {error ? <Text accessibilityRole="alert" style={[text.body, { color: colors.danger }]}>{error}</Text> : null}
      {ready ? <GradientButton label={settings.is_on ? 'Save prices' : 'Turn on dues'} busy={busy} onPress={save} />
        : <Text style={muted}>Prices can be set once Stripe is ready.</Text>}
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

  return (
    <>
      <SectionHeader title="Season prices" />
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
                accessibilityLabel={`${person.name ?? 'Player'}, ${detail(person)}, ${states[person.status].label}${person.paid_twice ? ', also paid by card' : ''}`}
                onPress={() => setOpen(person)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
                <View style={{ flex: 1 }}>
                  <Text style={heading}>{person.name ?? 'Player'}</Text>
                  <Text style={small}>{detail(person)}</Text>
                  {person.paid_twice ? <Text style={[text.caption, { color: colors.danger }]}>Also paid by card</Text> : null}
                </View>
                <View><Pill {...states[person.status]} /></View>
              </Pressable>
            ))}
          </Card>
        </>
      ) : null}

      <Sheet visible={open !== null} onClose={() => setOpen(null)}>
        {open ? (
          <View style={{ gap: 14 }}>
            <SheetHeader title={open.name ?? 'Player'} eyebrow={<Text style={small}>{detail(open)}</Text>} onClose={() => setOpen(null)} />
            {open.paid_twice ? (
              <Text style={[text.body, { color: colors.danger }]}>
                {open.name ?? 'This player'} has another card payment for this season. Refund the extra one in Stripe.
              </Text>
            ) : null}
            {open.status === 'paid_card' ? (
              <Text style={muted}>Paid by card. To refund it, open your Stripe dashboard.</Text>
            ) : open.status === 'unpaid' ? (
              <>
                <Text style={muted}>Mark cash, Venmo or a check as paid. Seven Bam takes no fee on these.</Text>
                <GradientButton label="Mark as paid" busy={busy} onPress={() => void act('paid_directly')} />
                <Text style={muted}>Letting {open.name ?? 'them'} play for free?</Text>
                <Button label="Waive fee" variant="outline" busy={busy} onPress={() => void act('waived')} />
              </>
            ) : (
              <>
                <Text style={muted}>Undo this if it was a mistake. They will show as unpaid again.</Text>
                <Button label="Undo" variant="outline" busy={busy} onPress={() => void act('undo')} />
              </>
            )}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}
