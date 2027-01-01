import { InterestInbox } from '@/components/league-interest';
import { ProfileSetupBanner } from '@/components/profile-setup-banner';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';

import { Notifications } from '@/components/notifications';
import { notificationCount, usePoolUpdates, type PoolUpdate } from '@/components/pool-updates';
import { LeagueDetail } from '@/components/league-detail';
import { PayDuesScreen } from '@/components/pay-dues';
import { SeasonDuesScreen } from '@/components/season-dues';
import { initialsOf } from '@/components/match-card';
import { LeagueRowCard } from '@/components/kit/cards';
import { Button, GradientButton, TextLink, Toggle } from '@/components/kit/controls';
import {
  Card,
  ScreenHeader,
  ScreenScaffold,
  SectionHeader,
  TitleBlock,
} from '@/components/kit/layout';
import { colors, radius, text } from '@/constants/design';
import { LeagueColorNames, LeagueColors, type LeagueColor } from '@/constants/theme';
import { useGlobalView } from '@/hooks/use-global-view';
import { useNeedsProfileSetup } from '@/hooks/use-profile-setup';
import { nextMeetupLine } from '@/lib/league-overview';
import { createLeague, fetchMyLeagues, fetchNextMeetups, type MyLeague, type NextMeetup } from '@/lib/leagues';
import { fetchMyBearings } from '@/lib/profile';
import { supabase } from '@/lib/supabase';

const AppMark = require('@/assets/images/app-mark.png');

/**
 * Creating a league: what it is called, what colour it is, and whether anyone can
 * find it.
 */
function NewLeagueForm({
  onCreate,
  onCancel,
  busy,
}: {
  onCreate: (
    name: string,
    color: LeagueColor,
    visibility: { is_public: boolean; max_members: number | null }
  ) => void;
  onCancel: () => void;
  busy: boolean;
}) {
  const [name, setName] = useState('');
  const [customize, setCustomize] = useState(false);
  const [color, setColor] = useState<LeagueColor>('blue');
  // Private by default. Making a group of people discoverable is a choice someone
  // should make on purpose, not one they get by leaving a switch alone.
  const [isPublic, setIsPublic] = useState(false);
  const [maxMembers, setMaxMembers] = useState('');

  const field = {
    ...text.body,
    fontSize: 16,
    color: colors.ink,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.track,
    borderRadius: radius.inset,
    paddingHorizontal: 14,
    height: 48,
  } as const;
  const label = [text.caption, { color: colors.inkMuted, letterSpacing: 0.6 }];

  return (
    <Card gap={16}>
      <View style={{ gap: 6 }}>
        <Text style={label}>LEAGUE NAME</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Fox Valley League"
          placeholderTextColor={colors.placeholder}
          style={field}
        />
      </View>

      <Text style={[text.meta, { color: colors.inkMuted }]}>
        {isPublic ? 'Open to join' : 'Invite-only'} · {color} · Add your first season next
      </Text>
      <TextLink icon="sliders" label={customize ? 'Hide options' : 'Change colour or access'}
        onPress={() => setCustomize(!customize)} style={{ alignSelf: 'flex-start', paddingVertical: 6 }} />
      {customize ? (
        <>
          <View style={{ gap: 8 }}>
            <Text style={label}>COLOUR</Text>
            {/* The colour is the league's identity everywhere else — its dot in a meta
                line, the edge under every one of its date tiles — so it is picked as
                the colour itself rather than from a list of names. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {LeagueColorNames.map((option) => (
                <Pressable
                  key={option}
                  onPress={() => setColor(option)}
                  accessibilityRole="button"
                  accessibilityLabel={option}
                  accessibilityState={{ selected: color === option }}
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      backgroundColor: LeagueColors[option],
                      borderWidth: color === option ? 3 : 0,
                      borderColor: colors.ink,
                    }}
                  />
                </Pressable>
              ))}
            </View>
          </View>

          <Toggle
            value={isPublic}
            onValueChange={setIsPublic}
            label="Open to join"
            description={
              isPublic
                ? 'Anyone signed in can find this league in Find a League and join it.'
                : 'Invite-only. Only people you send the link to can join.'
            }
          />

          {/* Only relevant once the league is discoverable — a private league's size
              is governed by who you send the link to. */}
          {isPublic ? (
            <View style={{ gap: 6 }}>
              <Text style={label}>MEMBER LIMIT</Text>
              <TextInput
                value={maxMembers}
                onChangeText={(next) => setMaxMembers(next.replace(/[^0-9]/g, ''))}
                placeholder="No limit"
                keyboardType="number-pad"
                placeholderTextColor={colors.placeholder}
                style={field}
              />
              <Text style={[text.caption, { color: colors.inkMuted }]}>
                Counts regular players. Subs are extra. Leave blank for no limit, and players can still send a note when the league is full.
              </Text>
            </View>
          ) : null}
        </>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button variant="soft" size="md" label="Cancel" onPress={onCancel} style={{ flex: 1 }} />
        <GradientButton
          size="md"
          label="Create league"
          busy={busy}
          disabled={name.trim().length === 0}
          onPress={() =>
            onCreate(name, color, {
              is_public: isPublic,
              // Blank means no cap. Parsed here rather than stored as a number so
              // the field can be genuinely empty rather than showing a 0.
              max_members: isPublic && maxMembers ? Number(maxMembers) : null,
            })
          }
          style={{ flex: 1 }}
        />
      </View>
    </Card>
  );
}

/**
 * One league in the list. An archived one is dimmed rather than hidden — the
 * standings are still worth reading, and its line says so, since the Organizer
 * label on its own would suggest there is still something to organize.
 */
function LeagueRow({ league, next, onPress }: { league: MyLeague; next: NextMeetup | undefined; onPress: () => void }) {
  const isArchived = league.archived_at !== null;

  return (
    <LeagueRowCard
      name={league.name}
      tile={{ color: LeagueColors[league.color] ?? colors.teal, initials: initialsOf(league.name) }}
      muted={isArchived}
      /* A viewer is an admin in global view looking at a league they are not in.
         Said plainly, because a list that mixes leagues you belong to with
         leagues you are only reading has to tell them apart. */
      badge={
        league.role === 'organizer'
          ? { label: 'Organizer', tone: 'you' }
          : league.role === 'viewer'
            ? { label: 'Not a member, viewing', tone: 'neutral' }
            : { label: 'Member', tone: 'neutral' }
      }
      meta={isArchived ? 'Archived · standings still count' : nextMeetupLine(next)}
      onPress={onPress}
    />
  );
}

export default function LeaguesScreen() {
  const globalView = useGlobalView();
  const { updates, invites, refresh } = usePoolUpdates();
  const [poolTarget, setPoolTarget] = useState<PoolUpdate | null>(null);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  const { editLeague, editMeetup, poolSession, joinedLeague, dues, payDues, paid } = useLocalSearchParams<{
    editLeague?: string;
    editMeetup?: string;
    poolSession?: string;
    joinedLeague?: string;
    dues?: string;
    payDues?: string;
    paid?: string;
  }>();
  const needsSetup = useNeedsProfileSetup();
  const [leagues, setLeagues] = useState<MyLeague[]>([]);
  const [next, setNext] = useState<Record<string, NextMeetup>>({});
  const [me, setMe] = useState<{ name: string | null; avatarUrl: string | null }>({
    name: null,
    avatarUrl: null,
  });
  const [userId, setUserId] = useState<string | null>(null);
  const [openLeagueId, setOpenLeagueId] = useState<string | null>(null);
  const [requestedMeetup, setRequestedMeetup] = useState<string | null>(null);
  const [showDues, setShowDues] = useState(false);
  const [paying, setPaying] = useState<{ paidSeason: string | null } | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setError('You are signed out.');
        return;
      }

      setUserId(user.id);
      setMe(await fetchMyBearings(user.id));
      const found = await fetchMyLeagues(user.id, globalView);
      setLeagues(found);
      setError(null);
      // Only the cards' second line depends on this, so it never holds up the list.
      setNext(await fetchNextMeetups(found.map((league) => league.id)).catch(() => ({})));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your leagues.');
    }
  }, [globalView]);

  // Refetch on focus, so a league joined from an invite link on another screen
  // is here when you come back.
  useFocusEffect(
    useCallback(() => {
      let active = true;

      (async () => {
        await load();
        if (active) setIsLoading(false);
      })();

      return () => {
        active = false;
      };
    }, [load])
  );

  const openUpdate = useCallback((update: PoolUpdate) => {
    setPoolTarget(update);
    setOpenLeagueId(update.league_id);
    setRequestedMeetup(null);
    if (!leagues.some(l => l.id === update.league_id)) load();
  }, [leagues, load]);

  // Email links outlive the badge. Resolve the recipient's latest notice
  // even after it was acknowledged on another device.
  useFocusEffect(useCallback(() => {
    if (!poolSession || isLoading || !userId) return;
    let active = true;
    void supabase.rpc('unread_pool_updates', { p_linked_session: poolSession }).then(({ data, error }) => {
      if (!active) return;
      if (data?.[0]) openUpdate(data[0]);
      else setError(error ? 'Could not load this meetup. Please try again.' : 'This meetup is no longer available.');
      router.setParams({ poolSession: '' });
    });
    return () => { active = false; };
  }, [poolSession, isLoading, userId, openUpdate]));

  // Both id parameters identify the exact meetup, even in a different season.
  // Clear the URL request once captured so returning to this tab won't reopen it.
  useFocusEffect(useCallback(() => {
    if (typeof editLeague === 'string' && editLeague && typeof editMeetup === 'string' && editMeetup) {
      setPoolTarget(null);
      setOpenLeagueId(editLeague);
      setRequestedMeetup(editMeetup);
      router.setParams({ editLeague: '', editMeetup: '' });
    }
  }, [editLeague, editMeetup]));

  useFocusEffect(useCallback(() => {
    if (!joinedLeague || typeof joinedLeague !== 'string') return;
    setPoolTarget(null);
    setRequestedMeetup(null);
    setIsCreating(false);
    setOpenLeagueId(joinedLeague);
    router.setParams({ joinedLeague: '' });
    void load();
  }, [joinedLeague, load]));

  // Stripe sends an organizer back here after its setup page.
  useFocusEffect(useCallback(() => {
    if (!dues || typeof dues !== 'string') return;
    setPoolTarget(null);
    setRequestedMeetup(null);
    setOpenLeagueId(dues);
    setPaying(null);
    setShowDues(true);
    router.setParams({ dues: '' });
  }, [dues]));

  // And a player back here after its payment page, whether they paid or not.
  useFocusEffect(useCallback(() => {
    if (!payDues || typeof payDues !== 'string') return;
    setPoolTarget(null);
    setRequestedMeetup(null);
    setShowDues(false);
    setOpenLeagueId(payDues);
    setPaying({ paidSeason: typeof paid === 'string' && paid ? paid : null });
    router.setParams({ payDues: '', paid: '' });
  }, [payDues, paid]));

  const handleMeetupRequest = useCallback(() => setRequestedMeetup(null), []);

  const create = async (
    name: string,
    color: LeagueColor,
    visibility: { is_public: boolean; max_members: number | null }
  ) => {
    if (!userId) return;

    setBusy(true);
    try {
      const id = await createLeague(userId, name, color, visibility);
      await load();
      setIsCreating(false);
      // Straight into the new league, because the next thing anyone wants is the
      // invite link.
      setOpenLeagueId(id);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create that league.');
    } finally {
      setBusy(false);
    }
  };

  const openLeague = leagues.find((league) => league.id === openLeagueId) ?? null;

  // Archived leagues stay reachable — their standings are still worth reading —
  // but they go below the live ones under a heading, rather than sitting in the
  // list looking like something you could still turn up to.
  const live = leagues.filter((league) => league.archived_at === null);
  const archived = leagues.filter((league) => league.archived_at !== null);

  if (openLeague && userId && paying) {
    return <PayDuesScreen key={openLeague.id} league={openLeague} paidSeason={paying.paidSeason}
      onBack={() => setPaying(null)} />;
  }

  if (openLeague && userId && showDues) {
    return <SeasonDuesScreen key={openLeague.id} league={openLeague} onBack={() => setShowDues(false)} />;
  }

  if (openLeague && userId) {
    const back = () => {
      setPoolTarget(null);
      setRequestedMeetup(null);
      setOpenLeagueId(null);
    };
    const waiting = notificationCount(updates.filter(item => item.notice_id !== poolTarget?.notice_id), invites);
    return (
      <>
        {waiting > 0 && (
          <Button variant="soft" label={`View ${waiting} ${waiting === 1 ? 'notification' : 'notifications'}`} onPress={back} />
        )}
        <LeagueDetail
          key={poolTarget?.notice_id ?? openLeague.id}
          league={openLeague}
          userId={userId}
          poolTarget={poolTarget}
          requestedMeetup={requestedMeetup}
          onMeetupRequestHandled={handleMeetupRequest}
          onBack={back}
          onChanged={load}
          onOpenDues={() => setShowDues(true)}
          onPayDues={() => setPaying({ paidSeason: null })}
        />
      </>
    );
  }

  return (
    <ScreenScaffold>
      <ScreenHeader
        logo={AppMark}
        initials={initialsOf(me.name)}
        photoUrl={me.avatarUrl}
        badge={needsSetup}
        onProfilePress={() => router.push('/profile')}
      />

      <TitleBlock
        eyebrow={
          leagues.length === 0
            ? 'Not in a league'
            : `${leagues.length} ${leagues.length === 1 ? 'league' : 'leagues'}`
        }
        title="Leagues"
        subtitle="Meetups, attendance and season standings"
      />

      {error ? <Text style={[text.meta, { color: colors.danger }]}>{error}</Text> : null}

      {isLoading ? <ActivityIndicator style={{ marginTop: 40 }} /> : null}

      <ProfileSetupBanner />
      <Notifications onOpen={openUpdate} />
      <InterestInbox />

      {live.map((league) => (
        <LeagueRow key={league.id} league={league} next={next[league.id]} onPress={() => { setPoolTarget(null); setRequestedMeetup(null); setOpenLeagueId(league.id); }} />
      ))}

      {archived.length > 0 ? (
        <>
          <SectionHeader title="Archived" />
          {archived.map((league) => (
            <LeagueRow key={league.id} league={league} next={next[league.id]} onPress={() => { setPoolTarget(null); setRequestedMeetup(null); setOpenLeagueId(league.id); }} />
          ))}
        </>
      ) : null}

      {!isCreating && <Button variant="soft" label="Find a League" icon="search" onPress={() => router.navigate('/find-league')} />}
      {isCreating ? (
        <NewLeagueForm onCreate={create} onCancel={() => setIsCreating(false)} busy={busy} />
      ) : (
        <GradientButton icon="plus" label="Create a league" onPress={() => setIsCreating(true)} />
      )}

      {!isLoading && leagues.length === 0 && !isCreating ? (
        <Text style={[text.meta, { color: colors.inkMuted, textAlign: 'center' }]}>
          Open a league invitation, find a public league or start your own.
        </Text>
      ) : null}
    </ScreenScaffold>
  );
}
