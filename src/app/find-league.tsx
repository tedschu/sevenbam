import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, Text } from 'react-native';

import { CardHeading } from '@/components/kit/cards';
import { Button, SegmentedControl } from '@/components/kit/controls';
import { Card, ScreenHeader, ScreenScaffold, TitleBlock } from '@/components/kit/layout';
import { MyInvites } from '@/components/my-invites';
import { LeagueCard } from '@/components/league-card';
import { useLeagueNotes } from '@/components/league-interest';
import { initialsOf } from '@/components/match-card';
import { colors, text } from '@/constants/design';
import { useNeedsProfileSetup } from '@/hooks/use-profile-setup';
import { offerHomeScreenPrompt } from '@/hooks/use-home-screen-prompt';
import type { PlayAs } from '@/lib/joining';
import { fetchPublicLeagues, joinPublicLeague, type PublicLeague } from '@/lib/leagues';
import { fetchSubstituteOpenings, fetchUpcomingMatches, formatWhen, isSeated,
  joinSubstituteOpening, SEATS_PER_MATCH, type SubstituteOpening } from '@/lib/matches';
import { fetchMyBearings } from '@/lib/profile';
import { supabase } from '@/lib/supabase';

const AppMark = require('@/assets/images/app-mark.png');

export default function FindLeague() {
  const [mode, setMode] = useState<'leagues' | 'subs'>('leagues');
  const [profile, setProfile] = useState({ id: '', name: '', photo: '' });
  const [directory, setDirectory] = useState<PublicLeague[]>([]);
  const [openings, setOpenings] = useState<SubstituteOpening[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [loadedAt, setLoadedAt] = useState(0);
  const [version, reload] = useState(0);
  const { notes, failed, refresh } = useLeagueNotes();
  const needsSetup = useNeedsProfileSetup();
  const retry = () => { reload(n => n + 1); refresh(); };

  useFocusEffect(useCallback(() => {
    let active = true;
    // Retry requests reload the same mode without changing tabs.
    const isRetry = version > 0;
    setLoading(true);
    setError('');
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Signed out');
      const me = await fetchMyBearings(user.id);
      if (!active) return;
      setLoadedAt(Date.now());
      setProfile({ id: user.id, name: me.name ?? '', photo: me.avatarUrl ?? '' });
      if (mode === 'leagues') {
        const rows = await fetchPublicLeagues();
        if (active) setDirectory(rows.filter(l => !l.is_member));
      } else {
        // Members can see their own tables. Outside players receive only the public projection.
        const [publicSeats, tables] = await Promise.all([fetchSubstituteOpenings(), fetchUpcomingMatches()]);
        const rows = new Map(publicSeats.map(o => [o.match_id, o]));
        for (const m of tables) {
          if (!m.session_id || !m.needs_sub || m.status !== 'open' || m.host_id === user.id ||
              isSeated(m, user.id) || rows.has(m.id) || m.players.length >= SEATS_PER_MATCH) continue;
          rows.set(m.id, {
            match_id: m.id, date_time: m.date_time, time_zone: m.time_zone,
            location_preview: [m.league?.name, m.location].filter(Boolean).join(' · '),
            seats_left: SEATS_PER_MATCH - m.players.length, supplies_provided: m.supplies_provided,
          });
        }
        if (active) setOpenings([...rows.values()].sort((a,b) => a.date_time.localeCompare(b.date_time)));
      }
    }
    load().catch(() => {
      if (active) setError(isRetry ? 'Still unable to load this list. Check your connection.' : 'Could not load this list. Please try again.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [mode, version]));

  async function join(id: string, as: PlayAs | 'seat') {
    const sub = as === 'seat';
    if (busy) return;
    setBusy(id);
    try {
      if (as === 'seat') await joinSubstituteOpening(id);
      else await joinPublicLeague(id, as);
      retry();
      router.navigate(sub ? '/matches' : '/leagues');
      void offerHomeScreenPrompt(profile.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not join. Refresh and try again.');
    } finally { setBusy(''); }
  }

  return (
    <ScreenScaffold refreshControl={<RefreshControl refreshing={false} onRefresh={retry} />}>
      <ScreenHeader logo={AppMark} initials={initialsOf(profile.name)} photoUrl={profile.photo || null}
        badge={needsSetup} onProfilePress={() => router.push('/profile')} />
      <TitleBlock eyebrow="Discover" title="Find a League"
        subtitle={mode === 'leagues' ? 'Join a public league or send the organizers a note.' : 'Fill a seat for one league meetup without joining the season.'} />
      <MyInvites />
      <SegmentedControl accessibilityLabel="Find opportunities" value={mode} onChange={setMode}
        options={[{ value: 'leagues', label: 'Leagues' }, { value: 'subs', label: 'Substitute seats' }]} />
      {loading ? <ActivityIndicator /> : error ? (
        <Card>
          <Text style={[text.meta, { color: colors.danger }]}>{error}</Text>
          <Button label="Try again" onPress={retry} />
        </Card>
      ) : mode === 'leagues' ? (
        <>
          {failed && <Button label="Retry loading league notes" onPress={refresh} />}
          {directory.length === 0 && <Card>
            <Text style={[text.body, { color: colors.ink }]}>No other public leagues are listed. To join a private league, open its invitation link.</Text>
          </Card>}
          {directory.map(league => (
            <LeagueCard key={league.id} league={league} now={loadedAt} busy={busy === league.id}
              noteSent={notes.some(n => n.sent && n.league_id === league.id)} onSent={refresh}
              onJoin={(as) => join(league.id, as)} />
          ))}
        </>
      ) : openings.length === 0 ? (
        <Card><Text style={[text.body, {color: colors.ink}]}>No substitute seats are posted. Check My Leagues for offers from your own league.</Text></Card>
      ) : openings.map(o => (
        <Card key={o.match_id} gap={12}>
          <CardHeading size="lg" date={new Date(o.date_time)} timeZone={o.time_zone} edgeColor={colors.link}
            title={o.location_preview || 'League meetup'} meta={formatWhen(o.date_time, o.time_zone)}
            pills={[{ label: 'Needs a sub', tone: 'sub' }]} />
          <Text style={[text.meta, {color: colors.inkMuted}]}>
            {o.seats_left} {o.seats_left === 1 ? 'seat' : 'seats'} available. Private venue details appear after you join.
          </Text>
          <Button label="Take a substitute seat" variant="dark" busy={busy === o.match_id}
            disabled={!!busy} onPress={() => join(o.match_id, 'seat')} />
        </Card>
      ))}
    </ScreenScaffold>
  );
}
