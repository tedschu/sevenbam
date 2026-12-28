import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, Text, View } from 'react-native';

import { AttendanceRetry } from '@/components/attendance-retry';
import { AllKinds, keepKind, type MatchKinds } from '@/components/browse-filters';
import { initialsOf, MatchCard } from '@/components/match-card';
import { MatchSheet } from '@/components/match-sheet';
import { ScoreEntrySheet } from '@/components/score-entry-sheet';
import { Button, GradientButton, IconButton, SegmentedControl } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Icon } from '@/components/kit/icons';
import {
  DashedCard,
  ScreenHeader,
  ScreenScaffold,
  SectionHeader,
  TitleBlock,
} from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import { useGlobalView } from '@/hooks/use-global-view';
import { useNeedsProfileSetup } from '@/hooks/use-profile-setup';
import { fetchMyBearings } from '@/lib/profile';

import { fetchSessionAttendance, setAttendance, type Availability, type SessionAttendance } from '@/lib/attendance';
import {
  addMatchToCalendar,
  loadCalendarSent,
  recordCalendarSent,
} from '@/lib/calendar';
import {
  enterMatchScores,
  fetchMyMatches,
  formatWhen,
  hasFinished,
  isSeated,
  leaveMatch,
  type Match,
} from '@/lib/matches';
import { supabase } from '@/lib/supabase';
import { fetchMyLeagues, type MyLeague } from '@/lib/leagues';

const AppMark = require('@/assets/images/app-mark.png');

/**
 * Whether giving up a seat is something this member can do on this match.
 *
 * The host is excluded, and not as an oversight: they hold a seat for the life of
 * the match, so leaving would orphan the table. Their equivalent is calling the
 * match off, which lives in the edit sheet where there is room to say what happens
 * to everyone else. Past matches are excluded too — a seat at a game that has
 * already been played is a record, not a commitment.
 *
 * Same predicate as Browse's, deliberately: the two screens offer the same action
 * on the same rows.
 */
function canLeave(match: Match, userId: string, now: number) {
  if (match.host_id === userId) return false;
  // Once the game has been and gone, a seat is a record of who was there rather
  // than a commitment somebody can withdraw. "I cannot make it" has stopped being
  // a thing you can say about last Tuesday.
  if (hasFinished(match, now)) return false;
  return isSeated(match, userId);
}

/**
 * Give up a seat. A labelled button rather than one of the icon buttons beside
 * it, which is how Browse already draws this — leaving is not a thing to offer
 * behind a glyph somebody has to guess at.
 */
function LeaveButton({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return <Button variant="plain" label="Leave" busy={busy} onPress={onPress} />;
}

/**
 * What a member can do with a match they are part of. Calling a match off lives
 * inside the edit sheet rather than here, where there is room to say what
 * happens to everyone else who joined.
 */
function MatchActions({
  match,
  userId,
  sentToCalendar,
  leaving,
  now,
  attendance,
  onRsvp,
  onAddToCalendar,
  onEdit,
  onEditMeetup,
  onEnterScores,
  onLeave,
}: {
  match: Match;
  userId: string;
  sentToCalendar: boolean;
  leaving: boolean;
  /** The instant the list was classified against — see `loadedAt`. */
  now: number;
  attendance: SessionAttendance | null | undefined;
  onRsvp: (status: Availability) => void;
  onAddToCalendar: () => void;
  onEdit: () => void;
  onEditMeetup?: () => void;
  onEnterScores: () => void;
  onLeave: () => void;
}) {
  const isHost = match.host_id === userId;
  // A regular can opt out and later claim a substitute seat.
  const going = attendance?.isRegular ? attendance.mine ?? 'in' : undefined;
  const substituteSeat = attendance && (!attendance.isRegular || going === 'out') && isSeated(match, userId);
  const scored = match.players.some((player) => player.score !== null);
  /**
   * Two different questions, which the old code answered with one variable.
   *
   * `isClosed` is what was recorded: somebody scored it or called it off, so there
   * is nothing left to change. `hasFinished` also covers a match whose time has
   * simply passed with neither having happened — which is the ambiguous case, and
   * the reason these have to be separate. Such a match either took place and needs
   * its card entered, or it fell through and needs a new date, and the host must be
   * able to do both.
   */
  const isClosed = match.status === 'canceled' || match.status === 'completed';
  const isPast = hasFinished(match, now);
  // Only the host records the card, and a called-off match has nothing to record.
  const canScore = isHost && match.status !== 'canceled' && match.players.length > 0
    && Date.parse(match.date_time) <= now;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      {/* Every match on this screen is one the member is part of, so there is
          always something worth putting in a calendar — until it is past. Keyed on
          the date, not the status: nobody needs a reminder for last Tuesday. */}
      {isPast ? null : (
        <IconButton
          icon="calendar"
          accessibilityLabel={
            sentToCalendar ? 'Already sent to calendar — send again' : 'Add to calendar'
          }
          onPress={onAddToCalendar}
        />
      )}

      {/* Deliberately `isClosed` rather than `isPast`. A match that quietly went by
          without being scored is exactly the one a host may need to edit — to move
          it to a date that has not happened yet. Hiding this once the clock passed
          would leave rescheduling impossible and cancel-and-recreate the only way
          out. */}
      {isHost && !isClosed && !match.session_id ? (
        <IconButton icon="pencil" accessibilityLabel="Edit match" onPress={onEdit} />
      ) : null}

      {!isClosed && onEditMeetup ? (
        <Button variant="dark" icon="pencil" label="Edit meetup" onPress={onEditMeetup} />
      ) : null}

      {/* Outline while the card is still missing, soft once it is recorded — the
          design's way of saying which of the two is the job to be done. */}
      {canScore ? (
        scored ? (
          <Button variant="soft" icon="scores" label="Scores" onPress={onEnterScores} />
        ) : (
          <Button variant="outline" icon="plus" label="Add scores" onPress={onEnterScores} />
        )
      ) : null}

      {/* A seat at a league table is given up by saying you cannot make it, not by
          "leaving" — leaving a table you were dealt into sounds like leaving the
          league, and it writes the same attendance record the league screen does.
          One concept in two places, so the two can never disagree. */}
      {match.session_id && substituteSeat && !isPast && !isClosed ? (
        <Button variant="plain" label="Release my seat" busy={leaving} onPress={() => onRsvp('out')} />
      ) : match.session_id && going && !isPast && !isClosed ? (
        <RsvpButtons
          going={going}
          busy={leaving}
          onGoing={() => onRsvp('in')}
          onAway={() => onRsvp('out')}
        />
      ) : !(match.session_id && attendance === null) && canLeave(match, userId, now) ? (
        <LeaveButton busy={leaving} onPress={onLeave} />
      ) : null}
    </View>
  );
}

/**
 * Going, or not. Drawn as a pair so the state is visible without reading a label:
 * whichever is chosen is filled, and neither is until an answer is given.
 *
 * Both stay tappable at all times. Somebody who dropped out and can now make it
 * needs to say so, and the organizer will see them back in the count — though not
 * back in a seat, which only a redraw can do.
 */
function RsvpButtons({
  going,
  busy,
  onGoing,
  onAway,
}: {
  going: Availability;
  busy: boolean;
  onGoing: () => void;
  onAway: () => void;
}) {
  if (busy) return <ActivityIndicator />;

  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {/* The one place a chip carries meaning rather than selection, so the two
          take pill tones instead of the usual ink fill: telling "going" from
          "not going" by reading the label alone is too slow for a list. */}
      <FilterChip
        label="Going"
        selected={going === 'in'}
        selectedTone="info"
        onPress={onGoing}
        leading={
          going === 'in' ? <Icon name="plus" size={13} color="#0F6B60" strokeWidth={2.6} /> : null
        }
      />
      <FilterChip
        label="Can't make it"
        selected={going === 'out'}
        selectedTone="sub"
        onPress={onAway}
      />
    </View>
  );
}

function meetupIds(matches: Match[]) {
  return [...new Set(matches.flatMap(match => match.session_id ? [match.session_id] : []))];
}

export default function MatchesScreen() {
  const globalView = useGlobalView();
  const needsSetup = useNeedsProfileSetup();
  const [matches, setMatches] = useState<Match[]>([]);
  const [organizedLeagues, setOrganizedLeagues] = useState<MyLeague[]>([]);
  const [me, setMe] = useState<{ name: string | null; avatarUrl: string | null }>({
    name: null,
    avatarUrl: null,
  });
  const [userId, setUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [scoringMatchId, setScoringMatchId] = useState<string | null>(null);
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  /**
   * What this member has said about each league meetup behind their tables, keyed
   * by meetup. A pick-up match has none and needs none.
   */
  const [attendance, setAttendanceById] = useState<Record<string, SessionAttendance> | null>({});
  const [calendarSent, setCalendarSent] = useState<Set<string>>(new Set());
  const [kinds, setKinds] = useState<MatchKinds>(AllKinds);
  /** Which match is mid-leave, so only that row shows a spinner. */
  const [leavingMatchId, setLeavingMatchId] = useState<string | null>(null);
  /**
   * The instant every row is classified against, captured when the list loads
   * rather than read during render.
   *
   * Reading the clock while rendering is impure — two renders can disagree, and a
   * row could move between sections without the data changing. Tying it to the
   * fetch also puts the boundary where it belongs: the screen already refetches on
   * focus, so returning to it is exactly when "has this happened yet" should be
   * asked again.
   */
  const [loadedAt, setLoadedAt] = useState(() => Date.now());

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
      // Never throws; a header that cannot be personalised is not a failure.
      setMe(await fetchMyBearings(user.id));
      const [mine, memberLeagues] = await Promise.all([
        fetchMyMatches(user.id, globalView),
        fetchMyLeagues(user.id).catch(() => []),
      ]);
      setOrganizedLeagues(memberLeagues.filter((league) => league.role === 'organizer'));
      // A failed read is distinct from a successful read with no RSVP.
      const answers = await fetchSessionAttendance(meetupIds(mine), user.id).catch(() => null);
      setMatches(mine);
      setAttendanceById(answers);
      setCalendarSent(await loadCalendarSent(user.id));
      setLoadedAt(Date.now());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load your matches.');
    }
  }, [globalView]);

  // Refetch on focus so seats taken elsewhere in the app show up on return.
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

  const sendToCalendar = useCallback(
    async (match: Match) => {
      await addMatchToCalendar(match);
      if (!userId) return;
      setCalendarSent(await recordCalendarSent(userId, match.id, calendarSent));
    },
    [calendarSent, userId]
  );

  const onRefresh = useCallback(async () => {
    setIsRefreshing(true);
    await load();
    setIsRefreshing(false);
  }, [load]);

  /**
   * Give up a seat, then reload — the match drops off this screen entirely, since
   * the list is "matches I am part of". Reloading rather than filtering locally
   * keeps the seat counts on every other row honest too.
   */
  const giveUpSeat = useCallback(
    async (match: Match) => {
      if (!userId) return;

      setLeavingMatchId(match.id);
      try {
        await leaveMatch(match.id, userId);
        await load();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not leave this match.');
      } finally {
        setLeavingMatchId(null);
      }
    },
    [load, userId]
  );

  // Soonest first for upcoming; most recent first for past.
  //
  // Split on one predicate and its negation rather than on two lists of statuses.
  // The old pair tested `open`/`full` against `completed`/`canceled`, which was
  // wrong twice: it ignored the date, so a game nobody scored stayed "Upcoming"
  // forever, and the two filters were not complements, so any match matching
  // neither would have quietly appeared in no section at all.
  //
  // One `now` for the whole pass, so a row cannot land in both sections or neither
  // because the clock moved between two filters.
  /**
   * All · Single · League, in place of the two independent chips. The same
   * `MatchKinds` shape underneath, so `keepKind`'s "both off means both on" rule
   * still holds — the control simply cannot express that state any more.
   */
  const kindKey: 'all' | 'single' | 'league' =
    kinds.single === kinds.league ? 'all' : kinds.single ? 'single' : 'league';
  const setKindKey = (key: 'all' | 'single' | 'league') =>
    setKinds(
      key === 'all'
        ? AllKinds
        : key === 'single'
          ? { single: true, league: false }
          : { single: false, league: true }
    );

  const ofChosenKind = matches.filter((m) => keepKind(m.session_id, kinds));
  const upcoming = ofChosenKind.filter((m) => !hasFinished(m, loadedAt));
  const past = ofChosenKind.filter((m) => hasFinished(m, loadedAt)).reverse();


  // Read from the freshly loaded list, so the sheets show current seats rather
  // than a snapshot taken when the button was tapped.
  const scoringMatch = matches.find((match) => match.id === scoringMatchId) ?? null;
  /**
   * Answer for the meetup behind a league table. Saying no gives the seat up, so
   * the row this was tapped on disappears from the list — which is why the whole
   * list is reloaded rather than the one row patched.
   */
  const rsvp = async (match: Match, status: Availability) => {
    if (!match.session_id) return;

    setLeavingMatchId(match.id);
    try {
      await setAttendance(match.session_id, status);
      await load();
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save that.');
    } finally {
      setLeavingMatchId(null);
    }
  };

  const editingMatch = matches.find((match) => match.id === editingMatchId) ?? null;

  const mixed =
    matches.some((m) => m.session_id === null) && matches.some((m) => m.session_id !== null);

  const editMeetupFor = (item: Match) =>
    item.session_id && item.league_id && organizedLeagues.some(league => league.id === item.league_id && !league.archived_at)
      ? () => router.navigate({ pathname: '/leagues', params: { editLeague: item.league_id!, editMeetup: item.session_id! } })
      : undefined;

  const rowFor = (item: Match) => (
    <MatchCard
      isLeagueOrganizer={organizedLeagues.some(league => league.id === item.league_id)}
      key={item.id}
      match={item}
      userId={userId ?? ''}
      now={hasFinished(item, loadedAt) ? undefined : loadedAt}
      // Tapping the card opens its details, and the host can go straight from
      // there into the same sheet this row's pencil opens.
      onEdit={item.session_id ? undefined : () => setEditingMatchId(item.id)}
      onEditMeetup={editMeetupFor(item)}
      // The same offer the row makes, repeated on this member's own roster row
      // inside the sheet — and hidden past the date on the same reasoning as the
      // row's: nobody diaries last Tuesday.
      calendarSent={calendarSent.has(item.id)}
      onAddToCalendar={hasFinished(item, loadedAt) ? undefined : () => sendToCalendar(item)}
      action={
        <MatchActions
          match={item}
          userId={userId ?? ''}
          sentToCalendar={calendarSent.has(item.id)}
          leaving={leavingMatchId === item.id}
          now={loadedAt}
          attendance={item.session_id ? attendance && attendance[item.session_id] : undefined}
          onRsvp={(status) => rsvp(item, status)}
          onAddToCalendar={() => sendToCalendar(item)}
          onEdit={() => setEditingMatchId(item.id)}
          onEditMeetup={editMeetupFor(item)}
          onEnterScores={() => setScoringMatchId(item.id)}
          onLeave={() => giveUpSeat(item)}
        />
      }
      // Also in the detail sheet, where somebody who opened a match to check the
      // date can act on it without closing the sheet first. Guarded by the same
      // predicate the row uses, because the sheet draws a rule above its footer
      // and a rule over an empty row is just a line across the screen.
      detailAction={
        !(item.session_id && attendance === null) && canLeave(item, userId ?? '', loadedAt) ? (
          <LeaveButton busy={leavingMatchId === item.id} onPress={() => giveUpSeat(item)} />
        ) : undefined
      }
    />
  );

  return (
    <>
      <ScreenScaffold
        refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} />}>
        <ScreenHeader
          logo={AppMark}
          initials={initialsOf(me.name)}
          photoUrl={me.avatarUrl}
          badge={needsSetup}
          onProfilePress={() => router.push('/profile')}
        />

        <TitleBlock eyebrow="Your games" title="My matches" />

        {/* Only worth offering once there is something of each kind to tell apart. */}
        {mixed ? (
          <SegmentedControl
            accessibilityLabel="Match type"
            value={kindKey}
            onChange={setKindKey}
            options={[
              { value: 'all', label: 'All' },
              { value: 'single', label: 'Single' },
              { value: 'league', label: 'League' },
            ]}
          />
        ) : null}

        {error ? <Text style={[text.meta, { color: colors.danger }]}>{error}</Text> : null}

        {isLoading ? (
          <ActivityIndicator style={{ marginTop: 40 }} />
        ) : (
          <>
            {attendance === null && userId && upcoming.some(match => match.session_id) && (
              <AttendanceRetry
                sessionIds={meetupIds(matches)}
                userId={userId}
                onLoaded={answers => setAttendanceById(current => current ?? answers)}
              />
            )}
            <SectionHeader title="Upcoming" count={upcoming.length || undefined} />
            {upcoming.length > 0 ? (
              upcoming.map(rowFor)
            ) : (
              /* Dashed rather than a card: an empty list should not look full. */
              <DashedCard>
                <View style={{ flex: 1 }}>
                  <Text style={[text.bodyStrong, { color: colors.ink }]}>Nothing booked</Text>
                  <Text style={[text.meta, { color: colors.inkMuted }]}>
                    Grab a seat at a table near you.
                  </Text>
                </View>
                <GradientButton size="sm" label="Find a table" onPress={() => router.push('/')} />
              </DashedCard>
            )}

            {past.length > 0 ? (
              <>
                <SectionHeader title="Past" count={past.length} />
                {past.map(rowFor)}
              </>
            ) : null}
          </>
        )}
      </ScreenScaffold>

      {/* One table, which is the short case of the sheet the league screen opens
          with a whole meetup in it. Same modal either way, so the two flows
          cannot drift into two ideas of what a card is. */}
      {scoringMatch ? (
        <ScoreEntrySheet
          key={scoringMatch.id}
          tables={[
            {
              match_id: scoringMatch.id,
              label: null,
              seats: scoringMatch.players.map((player) => ({
                player_id: player.player_id,
                name: player.profile?.name ?? null,
                score: player.score,
              })),
            },
          ]}
          subtitle={`${scoringMatch.location} · ${formatWhen(scoringMatch.date_time)}`}
          visible
          onClose={() => setScoringMatchId(null)}
          save={(entries) =>
            enterMatchScores(
              scoringMatch.id,
              entries.map(({ player_id, score }) => ({ player_id, score }))
            )
          }
          onSaved={async () => {
            setScoringMatchId(null);
            await load();
          }}
        />
      ) : null}

      {/* Keyed on the match so the form is rebuilt from that match's details
          rather than keeping whatever the last one was edited to. */}
      <MatchSheet
        key={`edit-${editingMatch?.id ?? 'none'}`}
        hostId={userId}
        match={editingMatch}
        visible={editingMatch !== null}
        onClose={() => setEditingMatchId(null)}
        onSaved={async () => {
          setEditingMatchId(null);
          await load();
        }}
      />
    </>
  );
}
