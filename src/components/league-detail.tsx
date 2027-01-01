import { AttendanceChoice, AttendanceList, RoleSummary } from '@/components/meetup-planning';
import { AttendanceRetry } from '@/components/attendance-retry';
import { organizerAttendance } from '@/lib/organizer-attendance';
import { shareInviteLink } from '@/lib/share-invite';
import { Sheet, SheetHeader } from '@/components/kit/sheet';
import * as Clipboard from 'expo-clipboard';
import { SharedMeetupControls, SharedRegistrationSetup } from '@/components/shared-registration-controls';
import { createSharedRegistration, fetchSharedRegistrations, removeSharedRegistration, setSharedRegistrationAttendance, type SharedChoice, type SharedRegistration } from '@/lib/shared-registration-api';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Share,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AutomaticReminders } from '@/components/automatic-reminders';
import { OrganizerDashboard } from '@/components/organizer-dashboard';
import { Avatar, EmptySeat } from '@/components/avatar';
import { ChangeNoticePrompt } from '@/components/change-notice-prompt';
import { ContactRows } from '@/components/contact-rows';
import { EmailGroupButton } from '@/components/email-group-button';
import { CardHeading, type PillSpec } from '@/components/kit/cards';
import {
  Button,
  GradientButton,
  IconButton,
  Pill,
  TextLink,
  Toggle,
} from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Icon as KitIcon } from '@/components/kit/icons';
import {
  Card,
  InfoNote,
  InsetWell,
  LeagueDot,
  ScreenScaffold,
  PageSection,
  TitleBlock,
} from '@/components/kit/layout';
import { StatTile } from '@/components/kit/tiles';
import {
  colors as designColors,
  pillTones as designPillTones,
  radius as designRadius,
  text as designText,
} from '@/constants/design';
import { PlaceAutocompleteInput } from '@/components/place-autocomplete-input';
import { MyDuesCard } from '@/components/pay-dues';
import { RemoveSeason } from '@/components/remove-season';
import { SeasonDuesCard } from '@/components/season-dues';
import { ScoreEntrySheet } from '@/components/score-entry-sheet';
import { usePoolUpdates, type PoolUpdate } from '@/components/pool-updates';
import { DrawOptions } from '@/components/draw-options';
import { SubstitutePool } from '@/components/substitute-pool';
import { UnpaidNote } from '@/components/unpaid-note';
import { TablePlacement } from '@/components/table-placement';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { LeagueColors, OnAccent, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  createSeason,
  createSessions,
  cancelSession,
  deleteLeague,
  deleteSession,
  drawSession,
  fetchLeagueFootprint,
  fetchLeagueMembers,
  fetchSeasons,
  removeEmptySeason,
  updateSeason,
  fetchSessions,
  fetchSessionSeasonId,
  fetchSessionTables,
  hasUnseenRoleChange,
  inviteUrlFor,
  fetchLeagueInviteToken,
  resetLeagueInvite,
  leaveLeague,
  removeLeagueMember,
  acknowledgeRoleChange,
  setLeagueArchived,
  updateLeagueMember,
  updateLeague,
  updateLeagueVisibility,
  setSessionSeating,
  updateSession,
  type LeagueFootprint,
  type LeagueMember,
  type MembershipChange,
  type LeagueSession,
  type TableRule,
  type MyLeague,
  type SessionTable,
  type Season,
} from '@/lib/leagues';
import {
  fetchSessionAttendance,
  openSessionToSubs,
  publishSessionSubs,
  setAttendance,
  type Availability,
} from '@/lib/attendance';
import { AppOrigin, changeNotice, changesBetween, type Change, type EventDetails } from '@/lib/change-notice';
import {
  fetchLeagueMemberEmails,
  fetchMatchPlayerEmails,
  fetchMeetupRecipientEmails,
  fetchLeagueOrganizerContact,
  fetchMyContact,
  fetchMyEmail,
  openGroupEmail,
  type Contact,
  type Recipient,
} from '@/lib/contact';
import { type Coordinates } from '@/lib/geo';
import {
  enterSessionScores,
  formatTimeOfDay,
  formatWhen,
  parseTimeOfDay,
  SEATS_PER_MATCH,
} from '@/lib/matches';
import { loadSeasonSchedule } from '@/lib/season-schedule';
import { fetchUnpaidPlayers } from '@/lib/pay-dues';
import { fetchSeasonPool } from '@/lib/substitute-pool';
import { fetchPlaceDetails } from '@/lib/places';
import {
  describeMonthly,
  expandDates,
  Frequencies,
  formatDateOnly,
  MaxOccurrences,
  type Frequency,
} from '@/lib/recurrence';

/** Local wall-clock date, matching the match sheet's field. */
function localDateISO(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function todayISO() {
  return localDateISO(new Date());
}

function toTimestamp(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) return null;
  const clock = parseTimeOfDay(time);
  if (!clock) return null;

  const [year, month, day] = date.trim().split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const at = new Date(year, month - 1, day, clock.hour, clock.minute);
  if (at.getMonth() !== month - 1 || at.getDate() !== day) return null;

  return at.toISOString();
}

/**
 * A season's meetups and this member's availability for them.
 *
 * The two are read together everywhere, because a meetup row shows the answer
 * beside the date. Reading one without the other is not a partial screen, it is
 * a wrong one: with no attendance loaded every meetup falls back to the default,
 * and the default is Going — so a member who said they could not make it comes
 * back to the league and finds the row saying they are coming. It saved; the
 * screen simply never asked. They answer again, and the second answer is as
 * invisible as the first.
 */
async function fetchSeasonMeetups(seasonId: string, userId: string) {
  // Only the note depends on this. The database keeps unpaid players out either way.
  const unpaidPlayers = fetchUnpaidPlayers(seasonId).catch(() => []);
  const [sessions, pool, shared] = await loadSeasonSchedule(
    fetchSessions(seasonId),
    fetchSeasonPool(seasonId),
    fetchSharedRegistrations(seasonId),
  );
  const unpaid = await unpaidPlayers;
  for (const session of sessions) {
    session.pool = pool ? pool[session.id] : null;
    session.unpaid = unpaid.filter((player) => player.session_id === session.id);
  }
  // Never fatal: a league screen without its counts is still a league screen,
  // and the meetups themselves have already arrived.
  const attendance = await fetchSessionAttendance(
    sessions.map((session) => session.id),
    userId
  ).catch(() => null);

  return { season: seasonId, sessions, attendance, shared };
}

/**
 * Everything about one league: who is in it, the link that adds people, and the
 * season's meetups with the draw that seats everyone.
 */
export function LeagueDetail({
  league,
  userId,
  onBack,
  onChanged,
  poolTarget,
  requestedMeetup,
  onMeetupRequestHandled,
  onOpenDues,
  onPayDues,
}: {
  league: MyLeague;
  userId: string;
  onBack: () => void;
  /** Called when membership or the league's name changes, so the list behind this can refresh. */
  onChanged: () => void;
  poolTarget?: PoolUpdate | null;
  requestedMeetup?: string | null;
  onMeetupRequestHandled?: () => void;
  onOpenDues: () => void;
  onPayDues: () => void;
}) {
  const theme = useTheme();
  /**
   * The league's own colour. A fill only — bars, filled buttons, a chosen chip's
   * border. Never type: four of the six league colours are pastels sitting between
   * 1.4:1 and 2.5:1 on white, which had "ORGANIZER" and "+ NEW SEASON" rendering
   * as pale yellow on white. Labels use `accentInk`; the league's identity is
   * carried by the shapes around them.
   */
  const tint = LeagueColors[league.color] ?? theme.accent;
  const isOrganizer = league.role === 'organizer';
  /**
   * An admin in global view reading a league they do not belong to. Not a role —
   * see LeagueRelation — and deliberately not folded into `isOrganizer`, because
   * the two answer different questions: whether controls appear, and whether the
   * screen may claim this account is in the league.
   */
  const isViewer = league.role === 'viewer';
  /**
   * An archived league is read-only: no new seasons, no new meetups, no draws, and
   * nobody joining through either door. Everything already in it stays visible,
   * which is the point of archiving rather than deleting.
   */
  const isArchived = league.archived_at !== null;
  /** Organizers may act on the league itself; members may only leave it. */
  const canRun = isOrganizer && !isArchived;

  const [members, setMembers] = useState<LeagueMember[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [seasonId, setSeasonId] = useState<string | null>(poolTarget?.season_id ?? null);
  const { acknowledge } = usePoolUpdates();
  const pendingNotice = useRef(poolTarget);
  // A season switch must never pair the new standings link with the old draw.
  const [schedule, setSchedule] = useState<Awaited<ReturnType<typeof fetchSeasonMeetups>> | null>(null);
  const [failedSeason, setFailedSeason] = useState<string | null>(null);
  const [scheduleAttempt, setScheduleAttempt] = useState(0);
  const currentSchedule = schedule?.season === seasonId ? schedule : null;
  const sessions = currentSchedule?.sessions ?? [];
  const attendance = currentSchedule?.attendance;
  const pairs = currentSchedule?.shared?.pairs ?? [];
  const plans = currentSchedule?.shared?.plans ?? [];
  const myPair = pairs.find(p=>p.first_player===userId || p.second_player===userId);
  const memberName = (id:string) => members.find(m=>m.profile_id===id)?.profile?.name ?? 'Former member';
  const membership = members.find(m => m.profile_id === userId);
  const memberRole = myPair
    ? 'You share a seat with ' + memberName(myPair.first_player === userId ? myPair.second_player : myPair.first_player)
    : [membership?.is_regular && 'Regular player', membership?.is_substitute && 'League substitute'].filter(Boolean).join(' · ');
  const [unlinkPair,setUnlinkPair] = useState<string|null>(null);

  const offsets = useRef<Record<string, number>>({});
  const jumpTo = (key: string) => {
    const y = offsets.current[key];
    if (y !== undefined) scrollRef.current?.scrollTo({ y: Math.max(0, y - 12) });
  };
  const [leagueFailed, setLeagueFailed] = useState(false);
  const [leagueLoaded, setLeagueLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollToEditor = useRef(false);
  const [confirmation, setConfirmation] = useState<{ session: LeagueSession; action: 'cancel' | 'remove' } | null>(null);
  const [removeMember, setRemoveMember] = useState<LeagueMember | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberSuccess, setMemberSuccess] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteFailed, setInviteFailed] = useState(false);
  const inviteRequest = useRef(0);
  const [manualCopy, setManualCopy] = useState(false);
  const [copied, setCopied] = useState(false);
  const resettingInvite = busy === 'invite';
  const retryInvite = useCallback(() => {
    const request = ++inviteRequest.current;
    setInviteUrl(null);
    setInviteFailed(false);
    setManualCopy(false);
    setCopied(false);
    if (!canRun || !userId || resettingInvite) return;
    fetchLeagueInviteToken(league.id).then(
      (token) => { if (request === inviteRequest.current) setInviteUrl(inviteUrlFor(token)); },
      () => { if (request === inviteRequest.current) setInviteFailed(true); }
    );
  }, [canRun, league.id, userId, resettingInvite, setManualCopy, setCopied, setInviteFailed, setInviteUrl]);

  useFocusEffect(useCallback(() => {
    retryInvite();
    return () => { inviteRequest.current++; };
  }, [retryInvite]));

  const [resetInviteConfirm, setResetInviteConfirm] = useState(false);
  const [drawPrompt, setDrawPrompt] = useState<string | null>(null);
  const [dropPrompt, setDropPrompt] = useState<string | null>(null);
  const [subPrompt, setSubPrompt] = useState<{ sessionId: string; area: string } | null>(null);
  /** The league's name while an organizer is renaming it; null when not. */
  const [leagueNameDraft, setLeagueNameDraft] = useState<string | null>(null);
  /**
   * The season being named: a new one (no id) or the one on screen. Null when the
   * form is closed.
   */
  const [seasonDraft, setSeasonDraft] = useState<{ id: string | null; name: string; count_substitutes: boolean } | null>(null);
  /** Local so the notice goes the instant it is answered. See showRoleNotice. */
  const [roleNoticeDismissed, setRoleNoticeDismissed] = useState(false);

  const [isPublic, setIsPublic] = useState(league.is_public);
  const [maxMembers, setMaxMembers] = useState(
    league.max_members === null ? '' : String(league.max_members)
  );

  const [isAddingSession, setIsAddingSession] = useState(false);
  const [sessionDate, setSessionDate] = useState(todayISO());
  const [sessionTime, setSessionTime] = useState('7:00 pm');
  /**
   * How often the meetup repeats, and when it stops. A league that meets every
   * Tuesday should not have to add its season one Tuesday at a time.
   *
   * The pattern is expanded into ordinary meetups at the moment it is submitted —
   * there is no series to belong to afterwards. See lib/recurrence.
   */
  const [sessionRepeat, setSessionRepeat] = useState<Frequency>('once');
  const [sessionUntil, setSessionUntil] = useState('');
  /**
   * The meetup being edited, which reuses the fields above rather than keeping a
   * second copy of them. One form, two jobs: the difference is only that a repeat
   * makes no sense for a meetup that already exists.
   */
  const [editingSession, setEditingSession] = useState<LeagueSession | null>(null);
  /** Set between saving a moved meetup and answering the offer to announce it. */
  const [changes, setChanges] = useState<Change[]>([]);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  // Snapshot the saved details before clearing the editor. The email must not
  // read editable/cleared form fields after the change has landed.
  const [noticeEvent, setNoticeEvent] = useState<EventDetails | null>(null);
  const [noticeCanceled, setNoticeCanceled] = useState(false);
  /**
   * The instant "has this meetup been and gone" is measured against. Captured when
   * the screen loads rather than read while rendering, which the React compiler
   * refuses outright — the same reason `loadedAt` exists on Schedule.
   */
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  /**
   * The meetup whose seating is open, and the tables themselves.
   *
   * One at a time. A season of expanded meetups is a wall of faces nobody is
   * reading, and the question this answers — who is at which table — is always
   * about one evening.
   */
  const [openSeating, setOpenSeating] = useState<string | null>(null);
  const [tables, setTables] = useState<SessionTable[]>([]);
  /**
   * The meetup whose cards are being entered, and its tables.
   *
   * Held separately from `tables` above, which belongs to the expanded seating and
   * would be emptied by collapsing it mid-entry. Fetched when the button is
   * pressed rather than kept for every meetup on screen: a season is a dozen of
   * them and this is wanted for one at a time.
   */
  /**
   * The meetup whose tables are being rearranged by hand, if any.
   *
   * Kept as an id rather than a boolean so it cannot survive being opened on a
   * different meetup: the editor holds a draft of one meetup's seating, and a
   * flag would carry that draft onto the next one somebody expanded.
   */
  const [placing, setPlacing] = useState<string | null>(null);
  const [scoringSession, setScoringSession] = useState<LeagueSession | null>(null);
  const [scoringTables, setScoringTables] = useState<SessionTable[]>([]);
  const [sessionDetail, setSessionDetail] = useState<string | null>(null);
  const [sessionVenue, setSessionVenue] = useState('');
  /**
   * The meetup's position, resolved when a suggestion is picked. This is what
   * Find a League measures a public league's distance against, so a league that wants to
   * be findable wants its meetups picked from the list rather than typed.
   */
  const [sessionAt, setSessionAt] = useState<Coordinates | null>(null);
  /**
   * The venue's own clock, resolved from the same lookup as the position.
   *
   * Copied onto every table by the draw, and read only when a meetup turns into
   * email: the league screen renders times in the reader's device zone, which is
   * right, but the notification sender runs in UTC and has no device to ask.
   */
  const [sessionZone, setSessionZone] = useState<string | null>(null);

  /**
   * What deleting would destroy. Read for organizers only, and only so the
   * confirmation can state counts instead of gesturing at "all data" — which is
   * the difference between a warning somebody reads and one they click past.
   */
  const [footprint, setFootprint] = useState<LeagueFootprint | null>(null);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  /**
   * How to reach the organizer. Only members get an answer — this whole screen is
   * members-only, so in practice it is always available; the check lives in the
   * database rather than here because that is where it has to hold.
   */
  const [organizer, setOrganizer] = useState<Contact | null>(null);

  const load = useCallback(async () => {
    try {
      const [roster, found] = await Promise.all([
        fetchLeagueMembers(league.id),
        fetchSeasons(league.id),
      ]);
      setLeagueFailed(false);
      setLeagueLoaded(true);
      setMembers(roster);
      setSeasons(found);
      setLoadedAt(Date.now());

      // Default to the season being played rather than the newest, which may
      // already be finished.
      const active = found.find((season) => season.status === 'active') ?? found[0] ?? null;
      setSeasonId(current => found.some(s => s.id === current) ? current : active?.id ?? null);
      setError(null);
    } catch {
      setLeagueFailed(true);
    }

    // Never throws, and deliberately after the block above: neither of these is
    // worth failing the screen over. The footprint only decides what the delete
    // confirmation is allowed to say, and a missing contact card is a missing
    // card rather than a broken league.
    setOrganizer(await fetchLeagueOrganizerContact(league.id));

    if (isOrganizer) {
      setFootprint(await fetchLeagueFootprint(league.id).catch(() => null));
    }
  }, [isOrganizer, league.id]);

  /**
   * What the screen is showing, kept in refs so the focus effect below can read
   * the current values without listing them as dependencies. Naming them there
   * would re-arm the effect — and re-run the whole load — every time somebody
   * merely opened a seating panel.
   */
  const openSeatingRef = useRef(openSeating);
  /** The season the meetups below belong to, for the summary tile. */
  const nextSeason = seasons.find(s => s.id !== seasonId && s.status === 'active');
  const activeSeason = seasons.find((season) => season.id === seasonId) ?? null;

  const seasonIdRef = useRef(seasonId);

  useEffect(() => {
    openSeatingRef.current = openSeating;
  }, [openSeating]);

  useEffect(() => {
    seasonIdRef.current = seasonId;
  }, [seasonId]);

  /**
   * Re-reads the league whenever the screen is returned to.
   *
   * This screen used to load once and then never again, which made it the only
   * one in the app that could sit indefinitely on data somebody else had already
   * replaced. A member who expanded a meetup's seating and left it open kept that
   * snapshot for as long as the screen stayed mounted: an organizer could redraw
   * the tables from their own phone and the member would go on being shown the
   * draw they were no longer in, with no way to tell and nothing to press.
   *
   * The seating is refreshed alongside the rest rather than left to be reopened,
   * because it is the part most likely to have moved and the part whose staleness
   * is least visible — a roster that is a week out of date looks like a roster.
   *
   * Focus, not an interval. The tables change a handful of times a season, and
   * anybody who has navigated back to this screen is about to read it.
   */
  useFocusEffect(
    useCallback(() => {
      let active = true;

      (async () => {
        const season = seasonIdRef.current;
        await load();
        if (!active) return;
        setIsLoading(false);

        // Both of these are quiet on failure for the same reason as `load`'s own
        // tail: what is already on screen is better than replacing a league with
        // an error because one of two follow-up reads did not land.
        if (season && seasonIdRef.current === season) {
          try {
            const found = await fetchSeasonMeetups(season, userId);
            if (active && seasonIdRef.current === season) {
              setSchedule(found);
            }
          } catch {
            // Keep the meetups already shown.
          }
        }

        const open = openSeatingRef.current;
        if (open) {
          try {
            const fresh = await fetchSessionTables(open);
            if (active) setTables(fresh);
          } catch {
            // Keep the seating already shown.
          }
        }
      })();

      return () => {
        active = false;
      };
    }, [load, userId])
  );

  useEffect(() => {
    let active = true;

    (async () => {
      setFailedSeason(null);
      if (!seasonId) {
        if (active) {
          setSchedule(null);
        }
        return;
      }

      try {
        const found = await fetchSeasonMeetups(seasonId, userId);
        if (active) {
          setSchedule(found);
        }
      } catch {
        if (active) setFailedSeason(seasonId);
      }
    })();

    return () => {
      active = false;
    };
  }, [seasonId, userId, scheduleAttempt]);

  const reloadSessions = useCallback(async () => {
    if (!seasonId) return;
    const found = await fetchSeasonMeetups(seasonId, userId);
    if (seasonIdRef.current !== seasonId) return;
    setSchedule(found);
  }, [seasonId, userId]);

  const addShared = async (first:string, second:string) => {
    if (!seasonId) return false;
    setBusy('shared-create');
    try { await createSharedRegistration(seasonId,first,second); await reloadSessions(); setMemberError(null); setMemberSuccess('Shared registration created.'); return true; }
    catch(cause){setMemberError(cause instanceof Error?cause.message:'Could not create shared registration.');return false;}
    finally{setBusy(null);}
  };
  const unlinkShared = async (pair:SharedRegistration) => {
    setBusy('shared-remove');
    try {await removeSharedRegistration(pair.id);await reloadSessions();setUnlinkPair(null);setMemberError(null);setMemberSuccess('Shared registration removed.');}
    catch(cause){setMemberError(cause instanceof Error?cause.message:'Could not remove shared registration.');}
    finally{setBusy(null);}
  };
  const answerShared = async (session:LeagueSession,pair:SharedRegistration,choice:SharedChoice) => {
    setBusy(`shared-${session.id}`);
    try{await setSharedRegistrationAttendance(pair.id,session.id,choice);await reloadSessions();await refreshSeating(session.id);setError(null);}
    catch(cause){setError(cause instanceof Error?cause.message:'Could not save shared attendance.');}
    finally{setBusy(null);}
  };
  /**
   * Answer for a meetup. After a draw this also gives the seat up, which is the
   * whole point — a table still showing four people is how an organizer fails to
   * notice they are short.
   */
  const answer = async (session: LeagueSession, status: Availability) => {
    setBusy(`rsvp-${session.id}`);
    try {
      const left = await setAttendance(session.id, status);
      setDropPrompt(null);
      if (left) setSuccess('Seat released. If you return, ask the organizer to seat you again.');
      if (left && openSeating === session.id) setTables([]);
      await reloadSessions();
      if (left) await refreshSeating(session.id);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save that.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Re-reads the open seating panel, if it is the one that just changed.
   *
   * Everything that rearranges a meetup goes through here. `reloadSessions`
   * refreshes the summary above the panel — the table count, the subs flag — and
   * used to be the only thing a redraw called, so the summary would say "3 tables
   * drawn" over a panel still showing the draw that had just been replaced. The
   * seats are held in their own state and nothing was refilling it.
   *
   * That is not a cosmetic staleness: an organizer shuffles precisely because the
   * seating is wrong, and the screen answered by showing them the arrangement
   * they had just discarded, with the players they were trying to move still
   * sitting where they were.
   */
  const refreshSeating = async (sessionId: string) => {
    if (openSeating !== sessionId) return;
    setTables(await fetchSessionTables(sessionId));
  };

  /**
   * Show the seating for a meetup, or put it away.
   *
   * Reloaded on every open rather than cached: a draw, a redraw and somebody
   * dropping out all change it, and stale faces would be worse than a moment's
   * wait — this is the screen an organizer checks precisely because they think
   * something has moved.
   */
  const toggleSeating = async (session: LeagueSession) => {
    if (openSeating === session.id) {
      setOpenSeating(null);
      setTables([]);
      // An open editor holds a draft of the seating that is about to disappear.
      setPlacing(null);
      return;
    }

    setBusy(`seating-${session.id}`);
    try {
      setTables(await fetchSessionTables(session.id));
      setOpenSeating(session.id);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the tables.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Open the card for a whole meetup.
   *
   * The tables are loaded here rather than assumed from the row, because the row
   * knows only how many there are. What the sheet needs is who is sitting at each
   * one and what is already recorded against them — and a card prefilled with the
   * existing numbers is the difference between correcting one score and retyping
   * sixteen.
   *
   * Empty tables are dropped. A drawn meetup can carry one if everybody at it
   * dropped out, and a table with no seats is a heading with nothing under it.
   */
  const openScoring = async (session: LeagueSession) => {
    setBusy(`scores-${session.id}`);
    try {
      const found = await fetchSessionTables(session.id);
      setScoringTables(found.filter((table) => table.seats.length > 0 && table.status !== 'canceled'));
      setScoringSession(session);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the tables.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Write a hand-made arrangement, and show it back.
   *
   * Both reloads matter and neither is optional. `fetchSessionTables` is what the
   * seating on screen is drawn from, and without it the organizer saves, the
   * editor closes, and the old arrangement is still sitting there — which reads as
   * the save having failed. `reloadSessions` is for the row above it, where the
   * count of tables can have changed by one.
   *
   * Awaited before the editor closes, so it never shuts onto stale seating.
   */
  const saveSeating = async (session: LeagueSession, arrangement: string[][], before: SessionTable[]) => {
    await setSessionSeating(session.id, before, arrangement);
    setTables(await fetchSessionTables(session.id));
    await reloadSessions();
    setPlacing(null);
    setError(null);
  };

  const toggleSubs = async (session: LeagueSession) => {
    if (session.subs_open === 0) {
      setSubPrompt({ sessionId: session.id, area: session.sub_location_preview ?? '' });
      return;
    }
    setBusy(`subs-${session.id}`);
    try {
      await openSessionToSubs(session.id, false);
      await reloadSessions();
      await refreshSeating(session.id);
      setSuccess('Substitute recruitment stopped.');
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not stop recruiting.');
    } finally {
      setBusy(null);
    }
  };

  const publishSubs = async (session: LeagueSession) => {
    if (!canRun || subPrompt?.sessionId !== session.id || !subPrompt.area.trim()) return;
    setBusy(`subs-${session.id}`);
    try {
      const count = await publishSessionSubs(session.id, subPrompt.area);
      await reloadSessions();
      await refreshSeating(session.id);
      setSubPrompt(null);
      setSuccess(count > 0 ? 'Substitute openings published to Find a League.' : 'No tables have open seats.');
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not publish substitute openings.');
    } finally {
      setBusy(null);
    }
  };

  const copyInvite = async () => {
    if (!canRun || !inviteUrl || resettingInvite) return;
    try {
      // Safari needs the write to start in the tap handler, before any network wait.
      if (Platform.OS === 'web') {
        await navigator.clipboard.writeText(inviteUrl);
      } else if (!(await Clipboard.setStringAsync(inviteUrl))) {
        setManualCopy(true);
        return;
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setManualCopy(true);
    }
  };

  const shareInvite = async () => {
    if (!canRun || !inviteUrl || resettingInvite) return;
    if (Platform.OS === 'web') return copyInvite();
    try {
      await shareInviteLink(inviteUrl, Share.share);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not share the invite link.');
    }
  };

  const resetInvite = async () => {
    if (!canRun) return;
    setInviteUrl(null);
    setManualCopy(false);
    setBusy('invite');
    try {
      await resetLeagueInvite(league.id);
      setResetInviteConfirm(false);
      setCopied(false);
      setSuccess('Invite link reset. The old link no longer works.');
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not reset the invite link.');
    } finally {
      setBusy(null);
    }
  };

  const saveLeagueName = async () => {
    const name = leagueNameDraft?.trim() ?? '';
    if (!name) {
      setError('A league needs a name.');
      return;
    }
    setBusy('league-name');
    try {
      await updateLeague(league.id, { name, color: league.color });
      setLeagueNameDraft(null);
      setError(null);
      // The name on this screen comes from the list behind it.
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not rename the league.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Adds a season or renames the one on screen, depending on the draft. A new one
   * starts as "Season N", which is what every season used to be called, so saving
   * without typing anything gives the old behaviour.
   */
  const firstSeason = { id: null, name: 'Season 1', count_substitutes: false };
  const saveSeason = async (draft: NonNullable<typeof seasonDraft>) => {
    const name = draft.name.trim();
    const { count_substitutes } = draft;
    if (!name) {
      setError('A season needs a name.');
      return;
    }
    setBusy('season');
    try {
      if (draft.id) {
        await updateSeason(draft.id, name, count_substitutes);
        setSeasons(seasons.map((season) => (season.id === draft.id ? { ...season, name, count_substitutes } : season)));
      } else {
        const id = await createSeason(league.id, name, count_substitutes);
        setSeasons([{ id, name, count_substitutes, status: 'active' }, ...seasons]);
        stopEditing();
        setIsAddingSession(false);
        setSeasonId(id);
        scrollRef.current?.scrollTo({ y: 0 });
      }
      setSeasonDraft(null);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the season.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * What the form would create if it were submitted now — one date for a one-off,
   * the whole run for a repeat.
   *
   * Computed during render rather than on submit so the form can say how many
   * meetups the button is about to make. Pure: it reads the three fields and does
   * calendar arithmetic, with no clock of its own.
   */
  const plan = expandDates(sessionDate, sessionUntil, sessionRepeat);
  const clearScheduleError = () => setError(previous => previous?.startsWith('Give the ') ? null : previous);

  const addSession = async () => {
    if (!seasonId) return;

    // Every date the pattern lands on. A one-off is the same code path with a
    // single date in it, so there is no second way to add a meetup to get wrong.
    const stamps = plan.dates
      .map((date) => toTimestamp(date, sessionTime))
      .filter((stamp): stamp is string => stamp !== null);

    if (stamps.length === 0 || stamps.length !== plan.dates.length) {
      setError(
        sessionRepeat === 'once'
          ? 'Give the meetup a date and a time like 6:30 pm.'
          : 'Give the run a first date, a time like 6:30 pm, and an end date on or after the first.'
      );
      return;
    }
    if (sessionVenue.trim().length === 0) {
      setError('Give the meetup a venue.');
      return;
    }

    /**
     * Carries on past the highest number already used rather than counting the
     * rows. `league_sessions` is unique on `(season_id, sequence)`, so a season
     * whose second meetup was deleted would otherwise hand the next one a number
     * that is still taken and have the whole insert refused.
     */
    const nextSequence =
      sessions.reduce((highest, session) => Math.max(highest, session.sequence), 0) + 1;

    setBusy('session');
    try {
      await createSessions(
        seasonId,
        stamps.map((at, index) => ({
          sequence: nextSequence + index,
          date_time: at,
          // One venue for the whole run, which is what a league schedule
          // overwhelmingly is. Moving one week to a different room is then an
          // edit to that meetup rather than a reason not to use this.
          location: sessionVenue.trim(),
          location_detail: sessionDetail,
          latitude: sessionAt?.latitude ?? null,
          longitude: sessionAt?.longitude ?? null,
          time_zone: sessionZone,
        }))
      );
      setIsAddingSession(false);
      setSessionVenue('');
      setSessionDetail(null);
      setSessionAt(null);
      setSessionZone(null);
      setSessionRepeat('once');
      setSessionUntil('');
      await reloadSessions();
      scrollRef.current?.scrollTo({ y: 0 });
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not add those meetups.');
    } finally {
      setBusy(null);
    }
  };

  const showDraw = (session: LeagueSession) => {
    setDrawPrompt(session.id);
    jumpTo(session.id);
  };

  const draw = async (session: LeagueSession, rule: TableRule) => {
    setBusy(session.id);
    try {
      await drawSession(session.id, rule);
      await reloadSessions();
      await refreshSeating(session.id);
      setDrawPrompt(null);
      setError(null);
    } finally {
      setBusy(null);
    }
  };

  /** Opens the form on an existing meetup, with its own details in the fields. */
  const startEditing = useCallback((session: LeagueSession) => {
    const at = new Date(session.date_time);

    scrollToEditor.current = true;
    setEditingSession(session);
    setIsAddingSession(false);
    setSessionDate(localDateISO(at));
    setSessionTime(formatTimeOfDay(at));
    setSessionVenue(session.location);
    setSessionDetail(session.location_detail);
    // Retain resolved coordinates and zone for date-only edits. Typing a
    // different venue still clears them in the existing autocomplete handler.
    setSessionAt(session.latitude !== null && session.longitude !== null
      ? { latitude: session.latitude, longitude: session.longitude } : null);
    setSessionZone(session.time_zone);
    setSessionRepeat('once');
    setError(null);
    setSuccess(null);
  }, []);

  useEffect(() => {
    if (!requestedMeetup || isLoading) return;
    let active = true;
    (async () => {
      try {
        if (!canRun) throw new Error('Only a league organizer can edit this meetup.');
        const targetSeason = await fetchSessionSeasonId(requestedMeetup);
        if (!seasons.some((season) => season.id === targetSeason)) {
          throw new Error('This meetup is not in this league.');
        }
        const found = await fetchSeasonMeetups(targetSeason, userId);
        if (!active) return;
        const session = found.sessions.find((item) => item.id === requestedMeetup);
        if (!session || session.canceled_at) throw new Error('This meetup is no longer editable.');
        setSeasonId(targetSeason);
        setSchedule(found);
        startEditing(session);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not open that meetup.');
      } finally {
        if (active) onMeetupRequestHandled?.();
      }
    })();
    return () => { active = false; };
  }, [requestedMeetup, isLoading, canRun, seasons, userId, startEditing, onMeetupRequestHandled]);

  const stopEditing = () => {
    setEditingSession(null);
    setSessionVenue('');
    setSessionDetail(null);
    setSessionAt(null);
    setSessionZone(null);
  };

  const saveSession = async () => {
    if (!editingSession || !canRun || editingSession.canceled_at) return;

    const at = toTimestamp(sessionDate, sessionTime);
    if (!at || sessionVenue.trim().length === 0) {
      setError('Give the meetup a date, a time like 6:30 pm, and a venue.');
      return;
    }

    const after = {
      date_time: at,
      location: sessionVenue.trim(),
      location_detail: sessionDetail,
      latitude: sessionAt?.latitude ?? null,
      longitude: sessionAt?.longitude ?? null,
      time_zone: sessionZone,
    };

    setBusy('session');
    try {
      const sessionId = editingSession.id;
      const movedCount = await updateSession(sessionId, after);
      const moved = changesBetween(editingSession, after);
      stopEditing();
      setSuccess(`Meetup updated. ${movedCount} ${movedCount === 1 ? 'table updated' : 'tables updated'}.`);
      setError(null);
      dismissNotice();

      // A notification lookup or list refresh failing must not report the saved
      // edit as failed. All recipients are scoped to this meetup on the server.
      if (moved.length > 0) {
        setNoticeEvent(after);
        setNoticeCanceled(false);
        setChanges(moved);
        try {
          setRecipients(await fetchMeetupRecipientEmails(sessionId));
        } catch {
          setError('Meetup saved, but email recipients could not be loaded.');
          setRecipients([]);
        }
      }
      await reloadSessions().catch(() => setError('Meetup saved. Reopen the league to refresh the schedule.'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change that meetup.');
    } finally {
      setBusy(null);
    }
  };

  const sendSessionNotice = async () => {
    if (!noticeEvent) return;
    setBusy('notice');
    try {
      const title = `${league.name} · ${noticeEvent.location}`;
      const { subject, body } = noticeCanceled
        ? {
            subject: `Meetup canceled · ${title}`,
            body: `${title} on ${formatWhen(noticeEvent.date_time)} has been canceled.\n\nCheck Schedule or your league schedule: ${AppOrigin}\n\nIf you saved this event to your calendar, please remove it.\n\n— SEVEN BAM`,
          }
        : changeNotice({
            title, changes, after: noticeEvent, where: 'Schedule',
            from: await fetchMyContact(),
          });
      const { omitted } = await openGroupEmail({
        self: await fetchMyEmail(), recipients, subject,
        body: noticeCanceled ? body : body + '\n\nIf you saved this meetup to your calendar, please update it.',
      });
      if (omitted > 0) {
        setError(`${omitted} ${omitted === 1 ? 'address' : 'addresses'} did not fit — tell them directly.`);
        return;
      }
      dismissNotice();
    } catch {
      setError('Could not open your email app. The meetup change was saved.');
    } finally {
      setBusy(null);
    }
  };

  const dismissNotice = () => {
    setChanges([]);
    setRecipients([]);
    setNoticeEvent(null);
    setNoticeCanceled(false);
  };

  const confirmSessionRemoval = async () => {
    if (!confirmation || !canRun) return;
    const { session, action } = confirmation;
    setError(null);
    setBusy(session.id);
    try {
      if (action === 'remove') {
        await deleteSession(session.id);
        setSuccess('Meetup removed.');
      } else {
        const count = await cancelSession(session.id);
        setSuccess(`Meetup canceled. ${count} unplayed ${count === 1 ? 'table canceled' : 'tables canceled'}.`);
        setRecipients([]);
        setNoticeEvent(session);
        setNoticeCanceled(true);
        setChanges([]);
        try {
          setRecipients(await fetchMeetupRecipientEmails(session.id));
        } catch {
          setRecipients([]);
          setError('Meetup canceled, but email recipients could not be loaded.');
        }
      }
      if (editingSession?.id === session.id) stopEditing();
      setConfirmation(null);
      setPlacing(null);
      await reloadSessions().catch(() => setError('Meetup saved. Reopen the league to refresh the schedule.'));
      await refreshSeating(session.id).catch(() => {});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change that meetup.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Writes both fields together, because they are one decision: a cap is
   * meaningless while the league is invite-only, and publishing without one is a
   * different offer than publishing with one.
   *
   * Optimistic on the switch so it does not lag a tap, and reverted if the write
   * fails — leaving a switch showing "open" on a league that is not would be worse
   * than a flicker.
   */
  const saveVisibility = async (nextPublic: boolean, nextMax: string) => {
    const previous = { isPublic, maxMembers };
    setIsPublic(nextPublic);
    setMaxMembers(nextMax);
    setBusy('visibility');

    try {
      await updateLeagueVisibility(league.id, {
        is_public: nextPublic,
        max_members: nextPublic && nextMax ? Number(nextMax) : null,
      });
      onChanged();
      setError(null);
    } catch (cause) {
      setIsPublic(previous.isPublic);
      setMaxMembers(previous.maxMembers);
      setError(cause instanceof Error ? cause.message : 'Could not change who can join.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Refresh both membership and meetup counts after a role change.
   *
   * `onChanged` on every path, not only when it was your own row: the parent
   * holds this league's `role` and the screen's own controls are drawn from it,
   * so stepping down has to leave the list behind refreshed rather than showing a
   * league you no longer run as one you do.
   */
  const changeRole = async (member: LeagueMember, changes: MembershipChange) => {
    setBusy(`role-${member.profile_id}`);
    try {
      await updateLeagueMember(league.id, member.profile_id, changes);
      await Promise.all([load(), reloadSessions()]);
      onChanged();
      setError(null);
    } catch (cause) {
      // The trigger's refusal is written for a person to read, so it is shown as
      // it comes rather than flattened into "could not change the role".
      setError(cause instanceof Error ? cause.message : 'Could not change that role.');
    } finally {
      setBusy(null);
    }
  };

  const confirmMemberRemoval = async () => {
    if (!canRun || !removeMember) return;
    setBusy(`role-${removeMember.profile_id}`);
    setMemberError(null);
    setMemberSuccess(null);
    try {
      const released = await removeLeagueMember(league.id, removeMember.profile_id);
      setMemberSuccess(`${removeMember.profile?.name ?? 'Member'} removed.${released ? ` ${released} upcoming ${released === 1 ? 'seat released' : 'seats released'}.` : ''}`);
      setRemoveMember(null);
      await Promise.all([load(), reloadSessions()]);
      setOpenSeating(null);
      setPlacing(null);
      onChanged();
    } catch (cause) {
      setMemberError(cause instanceof Error ? cause.message : 'Could not remove this member.');
    } finally {
      setBusy(null);
    }
  };

  const leave = async () => {
    setBusy('leave');
    try {
      await leaveLeague(league.id, userId);
      onChanged();
      onBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not leave this league.');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Archive, or bring back. Stays on the screen either way rather than returning
   * to the list, because the state it just changed is stated at the top of this
   * one — going back would make the result invisible.
   */
  const toggleArchive = async () => {
    setBusy('archive');
    try {
      await setLeagueArchived(league.id, !isArchived);
      onChanged();
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not archive this league.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    try {
      await deleteLeague(league.id);
      onChanged();
      onBack();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete this league.');
      setIsConfirmingDelete(false);
    } finally {
      setBusy(null);
    }
  };

  /**
   * Deleting is offered only while nothing has been played.
   *
   * The same rule as a host deleting a match: once there is a record other people
   * are in, it stops being one person's to erase, and archiving keeps the
   * standings intact. Until the footprint has loaded the answer is "no", because
   * offering an irreversible action on unknown data is the one mistake here that
   * cannot be undone.
   */
  const canDelete = isOrganizer && footprint !== null && footprint.played === 0;

  /**
   * Who runs the league, which decides whether stepping down is on offer. Counted
   * from the roster rather than tracked separately so it cannot disagree with the
   * rows the buttons are drawn on.
   */
  const organizers = members.filter((member) => member.role === 'organizer');

  /**
   * Hidden the moment it is dismissed rather than after the write comes back, so
   * the button does not sit there looking unpressed while a round trip finishes.
   * The server's answer only decides whether it stays gone next time.
   */
  const showRoleNotice = hasUnseenRoleChange(league) && !roleNoticeDismissed;

  const dismissRoleNotice = async () => {
    setRoleNoticeDismissed(true);
    try {
      await acknowledgeRoleChange(league.id);
      onChanged();
    } catch {
      // Swallowed on purpose. Failing to record that a notice was read is not
      // something to interrupt somebody with; the worst case is seeing it once
      // more, which is a good deal better than an error about a dismissed banner.
    }
  };

  const regulars = new Set(members.filter(member => member.is_regular).map(member => member.profile_id));

  /**
   * A meetup that has been and gone. Answering for last Tuesday is not a thing
   * anybody needs to do, and the row says so by simply not offering it.
   */
  const isPast = (session: LeagueSession) => Date.parse(session.date_time) <= loadedAt;

  /**
   * The soonest meetup still to come, for prefilling a message to the members —
   * a change of plan is the commonest thing an organizer writes about. Drawn from
   * the season on screen, which is the one they are looking at.
   */
  const chronological = [...sessions].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time));
  const nextSession = chronological.find(session => !session.canceled_at && !isPast(session)) ?? null;
  const scoresDue = chronological.filter(session =>
    !session.canceled_at && isPast(session) && session.unplayed_tables > 0
  );
  const openStandings = () => {
    if (seasonId) router.push({ pathname: '/leaderboard', params: { league: league.id, season: seasonId } });
  };

  return (
    <>
      {/* The ribbon is placed a little tighter than the tab screens', per the
          handoff's placement table — this screen leads with a back button rather
          than an app mark, so the curve has less to clear. */}
      <ScreenScaffold scrollRef={scrollRef}>
        {/* Back and share. The share sheet hands over the same invite link the
            card below copies, so the two cannot describe different leagues. */}
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconButton icon="chevronLeft" accessibilityLabel="All leagues" onPress={onBack} />
          <View style={{ flex: 1 }} />
          {canRun && inviteFailed ? (
            <TextLink label="Retry invite link" onPress={retryInvite} />
          ) : canRun && inviteUrl ? (
            <TextLink icon="share" label={copied ? 'Copied' : Platform.OS === 'web' ? 'Copy invite link' : 'Invite players'} onPress={shareInvite} />
          ) : null}
        </View>

        <TitleBlock
          leading={<LeagueDot color={tint} size={10} />}
          eyebrow={
            isOrganizer
              ? 'Organizer'
              : isViewer
                ? 'Not a member — viewing'
                : `${members.length} ${members.length === 1 ? 'member' : 'members'}`
          }
          title={league.name}
          small
        />
        {/* Said once and quietly: it is something to know, not something to do. */}
        {isOrganizer && (organizer?.email || organizer?.phone) ? (
          <Text style={[designText.meta, { color: designColors.inkMuted }]}>
            Members can reach {members.filter(m => m.role === 'organizer').length === 1 ? 'you' : organizer.name ?? 'an organizer'} at {[organizer.email, organizer.phone].filter(Boolean).join(' or ')}.
          </Text>
        ) : null}
        {!isViewer && !canRun && currentSchedule && <RoleSummary memberRole={memberRole}
          subs={members.filter(m => m.is_substitute).map(m => memberName(m.profile_id))}
          pairs={pairs.map(p => memberName(p.first_player) + ' & ' + memberName(p.second_player))}
          contact={!isArchived && organizer?.email && activeSeason ? {
            email: organizer.email, league: league.name, season: activeSeason.name, player: memberName(userId),
          } : undefined}
          manage={() => jumpTo('members')} />}

        {!isViewer && !isArchived ? <MyDuesCard leagueId={league.id} onOpen={onPayDues} /> : null}
        {canRun && activeSeason && currentSchedule ? (
          <OrganizerDashboard
            season={activeSeason.name}
            next={nextSession}
            attendance={nextSession ? organizerAttendance(attendance?.[nextSession.id], nextSession.pool, regulars) : undefined}
            scoresDue={scoresDue}
            tint={tint}
            manage={() => nextSession && jumpTo(nextSession.id)}
            draw={showDraw}
            scoring={openScoring}
            busy={busy}
            schedule={isAddingSession || editingSession ? undefined : () => {
              scrollToEditor.current = true;
              setIsAddingSession(true);
            }}
            standings={openStandings}
          />
        ) : null}

        {canRun ? null : (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <StatTile value={members.length} label={members.length === 1 ? 'Member' : 'Members'} edgeColor={designColors.teal} />
            <StatTile value={sessions.length} label={sessions.length === 1 ? 'Meetup' : 'Meetups'} edgeColor={designColors.yellow} />
            <StatTile
              value={activeSeason ? activeSeason.name.replace(/^Season\s*/i, '') : '—'}
              label="Season"
              multiline
              edgeColor={designColors.coral}
              /* Not pressable. The handoff has this tile open a season picker sheet,
                 which does not exist yet — the seasons are chosen from the row of
                 chips below, which is what the app has always had. A tile that
                 looked tappable and did nothing would be worse than a plain one. */
              accessibilityLabel={activeSeason ? `Season ${activeSeason.name}` : 'Season'}
            />
          </View>
        )}
        {seasonId && !currentSchedule && !isLoading ? (
          failedSeason === seasonId ? (
            <Card gap={10}>
              <Text style={designText.bodyStrong}>Couldn’t load meetups for {activeSeason?.name ?? 'this season'}.</Text>
              <Button label="Retry meetups" variant="soft" onPress={() => setScheduleAttempt(n => n + 1)} />
            </Card>
          ) : <ActivityIndicator />
        ) : null}
        {!canRun && activeSeason ? <TextLink icon="bars" label="Season standings" onPress={openStandings} /> : null}

      {/* Stated once, at the top, before anything below it looks broken for no
          apparent reason. */}
      {isArchived ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 10,
            padding: 14,
            borderRadius: designRadius.card,
            backgroundColor: designColors.yellow,
          }}>
          <KitIcon name="archive" color={designColors.ink} size={18} />
          <Text style={[designText.meta, { color: designColors.ink, flex: 1 }]}>
            Archived. The standings and every table played are still here, but the
            league is not listed anywhere, its invite link no longer works, and no
            new meetups can be added.
          </Text>
        </View>
      ) : null}

      {/* What changed under them while they were away.

          Above the league rather than on Find a League with the profile prompt: the news
          is about this league specifically, and it is only actionable next to the
          controls it just granted or took away. Dismissed explicitly rather than
          on sight — being handed a league is worth an acknowledgement, and a
          notice that clears itself as the screen scrolls past has not been read.
      */}
      {showRoleNotice ? (
        <View
          style={{
            gap: 10,
            padding: 14,
            borderRadius: designRadius.card,
            backgroundColor: designColors.yellow,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            {/* The group versus one of its members, which is the change itself. */}
            <KitIcon name={isOrganizer ? 'users' : 'profile'} color={designColors.ink} size={18} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[designText.bodyStrong, { color: designColors.ink }]}>
                {isOrganizer
                  ? `You now organize ${league.name}`
                  : `You are no longer an organizer of ${league.name}`}
              </Text>
              <ThemedText type="small" themeColor="textSecondary">
                {isOrganizer
                  ? 'You can move meetups, draw the tables, edit the league and make other members organizers. Whoever else organizes it still can too.'
                  : 'You can still see everything and play. Changing meetups and drawing tables is back to the other organizers.'}
              </ThemedText>
            </View>
          </View>
          <Button variant="soft" size="sm" label="Got it" onPress={dismissRoleNotice} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : null}

      {error ? (
        <ThemedText type="small" style={{ color: theme.danger }}>
          {error}
        </ThemedText>
      ) : null}

      {isLoading ? <ActivityIndicator style={styles.centered} /> : null}
      {leagueFailed && !isLoading ? (
        <Card gap={10}>
          <Text style={designText.bodyStrong}>Couldn’t load league members and seasons.</Text>
          <Button label="Retry league" variant="soft" onPress={async () => {
            setIsLoading(true);
            try {
              await load();
            } finally {
              setIsLoading(false);
            }
          }} />
          {canRun && !activeSeason && !seasonDraft ? (
            <TextLink icon="plus" label="New season"
              onPress={() => setSeasonDraft({ id: null, count_substitutes: true, name: '' })} />
          ) : null}
        </Card>
      ) : null}

      {/* The organizer's sections run in the order a league is set up: the
          league itself, its seasons and meetups, its members, then the optional
          parts, and closing it last. */}
      {isOrganizer ? <PageSection title="League" subtitle="Its name, and who can find and join it" /> : null}
        {canRun && leagueNameDraft === null ? (
          <TextLink
            icon="pencil"
            label="Rename league"
            onPress={() => setLeagueNameDraft(league.name)}
            style={{ alignSelf: 'flex-start' }}
          />
        ) : null}
        {leagueNameDraft !== null ? (
          <Card gap={12}>
            <Text style={formFieldLabel}>LEAGUE NAME</Text>
            <TextInput
              value={leagueNameDraft}
              onChangeText={setLeagueNameDraft}
              maxLength={60}
              autoFocus
              placeholderTextColor={designColors.placeholder}
              style={formFieldInput}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                variant="soft"
                size="md"
                label="Cancel"
                onPress={() => setLeagueNameDraft(null)}
                style={{ flex: 1 }}
              />
              <GradientButton
                size="md"
                label={busy === 'league-name' ? 'Saving…' : 'Save name'}
                busy={busy === 'league-name'}
                onPress={saveLeagueName}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        ) : null}

      {/* Discoverability, organizers only. A member should not be able to publish
          a group they do not run. The database agrees (the update policy on
          leagues is organizer-only), so this is the UI matching the rule rather
          than the rule itself. */}
      {isOrganizer ? (
        <ThemedView type="background" style={[styles.card, { borderColor: theme.rule }]}>
          <Toggle
            value={isPublic}
            onValueChange={(next) => saveVisibility(next, maxMembers)}
            disabled={busy === 'visibility' || isArchived}
            label="Open to join"
            description={
              isArchived
                ? 'Archived leagues are never listed, whichever way this is set. The setting is kept for when it is unarchived.'
                : isPublic
                  ? 'Listed in Find a League for anyone signed in, including the next meetup venue and address.'
                  : 'Invite-only. Only people with a valid invitation link can join.'
            }
          />

          {isPublic ? (
            <View style={styles.field}>
              <ThemedText type="label" themeColor="textSecondary">
                Member limit
              </ThemedText>
              <TextInput
                value={maxMembers}
                onChangeText={(next) => setMaxMembers(next.replace(/[^0-9]/g, ''))}
                // Saved on blur rather than per keystroke, so typing "12" does not
                // briefly publish a league capped at 1.
                onBlur={() => saveVisibility(isPublic, maxMembers)}
                placeholder="No limit"
                keyboardType="number-pad"
                placeholderTextColor={theme.placeholder}
                style={[styles.input, { color: theme.text, borderColor: theme.rule }]}
              />
              <ThemedText type="small" themeColor="textSecondary">
                {members.length} of {maxMembers || '∞'} taken. Blank means no limit.
              </ThemedText>
            </View>
          ) : null}
        </ThemedView>
      ) : null}

      <PageSection title="Seasons and meetups" subtitle="When and where you play" />

      {/* Seasons. A league with none yet shows nothing to switch between, so the
          picker only appears once there is a choice to make. */}
      <View style={{ gap: 10 }}>
        {canRun && leagueLoaded && !leagueFailed && !seasons.length && !seasonDraft ? (
          <Card gap={12}>
            <Text style={[designText.bodyStrong, { color: designColors.ink }]}>Start your first season</Text>
            <Text style={[designText.body, { color: designColors.inkMuted }]}>
              Season 1 excludes substitute scores from the standings. You can change this later.
            </Text>
            <GradientButton label="Create Season 1" busy={busy === 'season'} onPress={() => saveSeason(firstSeason)} />
            <Button variant="soft" label="Customize season" disabled={busy === 'season'} onPress={() => setSeasonDraft(firstSeason)} />
          </Card>
        ) : null}
        {!canRun || activeSeason ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
            <Text style={[designText.bodyStrong, { color: designColors.ink, flex: 1, minWidth: 70 }]}>
              {activeSeason?.name ?? 'No season has been set up yet.'}
            </Text>
            {canRun && activeSeason && !seasonDraft ? (
              <TextLink
                icon="pencil"
                label="Edit season"
                onPress={() => setSeasonDraft(activeSeason)}
              />
            ) : null}
            {canRun && !seasonDraft ? (
              <TextLink
                icon="plus"
                label="New season"
                onPress={() => setSeasonDraft({ id: null, count_substitutes: false, name: `Season ${seasons.length + 1}` })}
              />
            ) : null}
          </View>
        ) : null}
        {seasonDraft ? (
          <Card gap={12}>
            <Text style={formFieldLabel}>{seasonDraft.id ? 'SEASON NAME' : 'NEW SEASON'}</Text>
            <TextInput
              value={seasonDraft.name}
              onChangeText={(name) => setSeasonDraft({ ...seasonDraft, name })}
              maxLength={60}
              autoFocus
              selectTextOnFocus
              placeholder="Fall 2026"
              placeholderTextColor={designColors.placeholder}
              style={formFieldInput}
            />
            <Text style={formFieldLabel}>SUBSTITUTE SCORES</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {[true, false].map((count) => (
                <FilterChip
                  key={String(count)}
                  label={count ? 'Count in standings' : 'Exclude'}
                  selected={seasonDraft.count_substitutes === count}
                  onPress={() => setSeasonDraft({ ...seasonDraft, count_substitutes: count })}
                />
              ))}
            </View>
            <ThemedText type="small">
              This changes season and All seasons totals. Scores and places on each table card stay the same.
            </ThemedText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                variant="soft"
                size="md"
                label="Cancel"
                disabled={!!busy}
                onPress={() => setSeasonDraft(null)}
                style={{ flex: 1 }}
              />
              <GradientButton
                size="md"
                label={busy === 'season' ? 'Saving…' : seasonDraft.id ? 'Save season' : 'Add season'}
                busy={busy === 'season'}
                disabled={!!busy}
                onPress={() => saveSeason(seasonDraft)}
                style={{ flex: 1 }}
              />
            </View>
            {canRun && activeSeason?.status === 'active' && seasonDraft.id === activeSeason.id && currentSchedule?.shared && (
              <RemoveSeason key={activeSeason.id} name={activeSeason.name} next={nextSeason?.name}
                empty={!sessions.length && !pairs.length} disabled={!!busy || seasonDraft.name !== activeSeason.name}
                remove={async () => {
                  if (!nextSeason || busy) return;
                  setBusy('remove-season');
                  try {
                    await removeEmptySeason(activeSeason, nextSeason);
                    setSeasonDraft(null);
                    stopEditing();
                    setIsAddingSession(false);
                    setSeasons(current => current.filter(s => s.id !== activeSeason.id));
                    setSeasonId(nextSeason.id);
                    setSuccess(`${activeSeason.name} removed. ${nextSeason.name} is now the default.`);
                    await load();
                  } finally { setBusy(null); }
                }} />
            )}
          </Card>
        ) : null}

        {/* Only once there is a choice to make. The summary tile above names the
            season either way. */}
        {seasons.length > 1 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {seasons.map((season) => (
              <FilterChip
                key={season.id}
                label={season.name}
                selected={season.id === seasonId}
                onPress={() => {
                  if (season.id === seasonId || busy === 'remove-season') return;
                  stopEditing();
                  setIsAddingSession(false);
                  setSeasonDraft(null);
                  setSeasonId(season.id);
                  if (canRun) scrollRef.current?.scrollTo({ y: 0 });
                }}
              />
            ))}
          </View>
        ) : null}
      </View>

      {seasonId && currentSchedule ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: -8 }}>
            <Text accessibilityRole="header" style={[designText.cardTitle, { color: designColors.ink }]}>Meetups</Text>
            {canRun && (isAddingSession || editingSession) ? (
              <TextLink
                label="Cancel"
                onPress={() => {
                  // Editing and adding are the same fields, so leaving one has to
                  // put the other back rather than opening both at once.
                  if (editingSession) stopEditing();
                  else setIsAddingSession(false);
                }}
              />
            ) : null}
          </View>
          {canRun && !isAddingSession && !editingSession ? (
            <GradientButton label="Add a meetup" icon="plus" size="md" onPress={() => setIsAddingSession(true)} />
          ) : null}

          {success ? (
            <View style={{ backgroundColor: designPillTones.info.bg, borderRadius: designRadius.inset, padding: 12 }}>
              <Text style={[designText.bodyStrong, { color: designPillTones.info.fg }]}>{success}</Text>
            </View>
          ) : null}

          {noticeCanceled && noticeEvent ? (
            <Card gap={8}>
              <Text style={designText.bodyStrong}>Meetup canceled. Tell players?</Text>
              <Text style={[designText.meta, { color: designColors.inkMuted }]}>
                {recipients.length > 0 ? 'Open an email draft to notify league members and seated substitutes.' : 'No email recipients are available. Please notify players directly.'}
              </Text>
              {recipients.length > 0 ? <GradientButton label="Write the email" busy={busy === 'notice'} onPress={sendSessionNotice} /> : null}
              <Button variant="outline" label="Done" disabled={busy === 'notice'} onPress={dismissNotice} />
            </Card>
          ) : null}

          {!noticeCanceled && changes.length > 0 && noticeEvent ? (
            <ChangeNoticePrompt
              changes={changes}
              recipients={recipients.length}
              busy={busy === 'notice'}
              onSend={sendSessionNotice}
              onSkip={dismissNotice}
            />
          ) : null}

          {isAddingSession || editingSession ? (
            <View key={editingSession?.id ?? 'new-meetup'} onLayout={(event) => {
              if (scrollToEditor.current) {
                scrollToEditor.current = false;
                scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true });
              }
            }}>
            <Card gap={16}>
              {editingSession ? <Text style={[designText.sectionTitle, { color: designColors.ink }]}>Edit meetup</Text> : null}
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TextInput
                  value={sessionDate}
                  onChangeText={value => { setSessionDate(value); clearScheduleError(); }}
                  placeholder="2026-09-05"
                  placeholderTextColor={designColors.placeholder}
                  style={[formFieldInput, { flex: 1 }]}
                />
                <TextInput
                  value={sessionTime}
                  onChangeText={value => { setSessionTime(value); clearScheduleError(); }}
                  placeholder="7:00 pm"
                  placeholderTextColor={designColors.placeholder}
                  autoCapitalize="none"
                  style={[formFieldInput, { flex: 1 }]}
                />
              </View>
              {/* Repeating, for a league that meets on a schedule rather than
                  whenever someone gets round to it. Chips rather than a picker:
                  four choices, and the whole form is already this shape.

                  Absent while editing: a meetup that already exists is one date,
                  and "repeat this one weekly" would mean something the save cannot
                  do. */}
              {editingSession ? null : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {Frequencies.map((option) => (
                    <FilterChip
                      key={option.value}
                      label={option.label}
                      selected={option.value === sessionRepeat}
                      onPress={() => { setSessionRepeat(option.value); clearScheduleError(); }}
                    />
                  ))}
                </View>
              )}

              {editingSession || sessionRepeat === 'once' ? null : (
                <View style={{ gap: 6 }}>
                  <Text style={formFieldLabel}>REPEAT UNTIL</Text>
                  <TextInput
                    value={sessionUntil}
                    onChangeText={value => { setSessionUntil(value); clearScheduleError(); }}
                    placeholder="2026-12-19"
                    placeholderTextColor={designColors.placeholder}
                    style={formFieldInput}
                  />
                  {/* Monthly is read off the date rather than asked about
                      separately, so it has to say which rule it inferred — "the
                      first Tuesday" and "the 5th" are the same date in September
                      and different ones in October. */}
                  {sessionRepeat === 'monthly' && describeMonthly(sessionDate) ? (
                    <ThemedText type="small" themeColor="textSecondary">
                      Repeats on {describeMonthly(sessionDate)}.
                    </ThemedText>
                  ) : null}

                  {/* Says what will happen before it happens, because the button
                      is about to create rows in bulk and the only way to undo
                      forty of them is one at a time. */}
                  <ThemedText type="small" themeColor="textSecondary">
                    {plan.dates.length === 0
                      ? 'Add an end date on or after the first meetup.'
                      : `${plan.dates.length} ${
                          plan.dates.length === 1 ? 'meetup' : 'meetups'
                        }, ${formatDateOnly(plan.dates[0])} to ${formatDateOnly(
                          plan.dates[plan.dates.length - 1]
                        )}, all at the same time and venue.`}
                    {plan.capped ? ` Stops at ${MaxOccurrences} — run it again to carry on.` : ''}
                    {plan.skipped > 0
                      ? ` ${plan.skipped} ${
                          plan.skipped === 1 ? 'month has' : 'months have'
                        } no such day and ${plan.skipped === 1 ? 'is' : 'are'} skipped.`
                      : ''}
                  </ThemedText>
                </View>
              )}

              {/* Autocompleted rather than typed, so the meetup carries a
                  position — which is how far away Find a League says this league is. */}
              <PlaceAutocompleteInput
                label="Venue"
                value={sessionVenue}
                onChangeText={(next) => {
                  setSessionVenue(next);
                  clearScheduleError();
                  setSessionDetail(null);
                  setSessionAt(null);
                  setSessionZone(null);
                }}
                onSelectPlace={(suggestion) => {
                  setSessionVenue(suggestion.mainText);
                  clearScheduleError();
                  setSessionDetail(suggestion.secondaryText);
                  setSessionAt(null);
                  setSessionZone(null);
                  fetchPlaceDetails(suggestion.placeId).then((details) => {
                    setSessionAt(details.location);
                    setSessionZone(details.timeZone);
                  });
                }}
                placeholder="Where everyone meets"
                kind="venue"
              />
              {/* Said before the button, not after it: an organizer moving a
                  meetup that has been drawn is moving other people's evening, and
                  that is worth knowing while deciding rather than afterwards. */}
              {editingSession && editingSession.tables > 0 ? (
                <ThemedText type="small" themeColor="textSecondary">
                  All unplayed tables move with this meetup. Seating stays the same.
                  {editingSession.played ? ' Played tables keep their original details.' : ''}
                </ThemedText>
              ) : null}

              <GradientButton
                size="md"
                label={
                  busy === 'session'
                    ? 'Saving…'
                    : editingSession
                      ? 'Save meetup'
                      : plan.dates.length > 1
                        ? `Add ${plan.dates.length} meetups`
                        : 'Add meetup'
                }
                busy={busy === 'session'}
                onPress={editingSession ? saveSession : addSession}
              />
              {editingSession ? <Button variant="soft" label="Cancel edit" disabled={busy === 'session'} onPress={stopEditing} /> : null}
            </Card>
            </View>
          ) : null}

          {!canRun && sessions.length === 0 && !isAddingSession ? (
            <ThemedText type="small" themeColor="textSecondary">
              No meetups in this season yet.
            </ThemedText>
          ) : null}

          {currentSchedule.shared === null && !isViewer && (
            <InsetWell style={{ gap: 8 }}>
              <ThemedText type="small">Shared registrations couldn’t load. The meetup schedule is still available.</ThemedText>
              <Button label="Retry shared registrations" variant="soft" disabled={busy !== null}
                onPress={async () => {
                  setBusy('shared-retry');
                  try {
                    const shared = await fetchSharedRegistrations(seasonId);
                    setSchedule(current => current?.season === seasonId ? { ...current, shared } : current);
                  } catch {
                    // Keep the inline retry visible while the shared data is unavailable.
                  } finally {
                    setBusy(null);
                  }
                }} />
            </InsetWell>
          )}
          {attendance === null && sessions.length > 0 && !isViewer && (
            <AttendanceRetry
              key={seasonId}
              sessionIds={sessions.map(session => session.id)}
              userId={userId}
              onLoaded={answers => {
                setSchedule(current => current && current === currentSchedule && !current.attendance
                  ? { ...current, attendance: answers } : current);
              }}
            />
          )}

          {/* One card per meetup, newest first — the organizer's weekly job, and
              the reason this section leads the screen. */}
          {sessions.map((session, index) => {
            const drawn = session.tables > 0;
            const response = attendance?.[session.id];
            const leftOut = session.unpaid?.filter((player) => player.would_play).length ?? 0;
            const expected = response && leftOut ? Math.ceil((response.going - leftOut) / SEATS_PER_MATCH) : response?.expected_tables;
            const counts = organizerAttendance(response, session.pool, regulars);
            const confirmedSubs = session.pool?.people.filter(p => p.seated_at !== null) ?? [];
            const subSeated = confirmedSubs.some(p => p.id === userId);
            const hasPosts = session.pool?.tables.some(t => t.posted > 0);
            /**
             * §8's second open question, answered from the data: a table is
             * `completed` once its card is entered, and `played` is true as soon
             * as any table is. So a meetup whose date has gone by with tables
             * drawn and nothing played is precisely the one still owed its
             * scores.
             */
            const canceled = Boolean(session.canceled_at);
            const partial = session.played && session.unplayed_tables > 0;
            const pills: PillSpec[] = canceled ? [{ label: 'Canceled', tone: 'sub' }]
              : partial ? [{ label: 'Partially scored', tone: 'sub' }]
              : session.played ? [{ label: 'Completed', tone: 'neutral' }]
              : isPast(session) && drawn
                ? [{ label: 'Scores needed', tone: 'sub' }]
                : [];
            const drawLabel = drawn ? 'Reshuffle' : 'Draw tables';
            /* Scores are offered from the hour of the meetup rather than the end
               of it: nobody knows when a night finishes, and an organizer typing
               the card while the tables are still packing up is the case to
               design for. */
            const canScore = canRun && drawn && (canceled ? session.played : isPast(session));
            /* The note explaining Draw and the pool, on the first meetup that
               still has them rather than on every card. The handoff puts it under
               each one; repeated down a season of six meetups it becomes a wall,
               and it is the same two sentences every time. */
            const firstActionable =
              sessions.findIndex((other) => !other.played && !other.canceled_at) === index && canRun;

            return (
              <Card key={session.id}
                onLayout={event => {
                  offsets.current[session.id] = event.nativeEvent.layout.y;
                  const notice = pendingNotice.current;
                  if (notice?.session_id !== session.id || !session.pool) return;
                  pendingNotice.current = null;
                  scrollRef.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 12), animated: false });
                  acknowledge(notice);
                }}>
                <CardHeading
                  date={new Date(session.date_time)}
                  edgeColor={tint}
                  pills={pills}
                  title={`${session.sequence} · ${session.location}`}
                  meta={[
                    formatWhen(session.date_time, session.time_zone),
                    isOrganizer && !canceled && counts
                      ? `${counts.going} in${
                          counts.not_going > 0 ? ` · ${counts.not_going} out` : ''
                        }`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  leagueColor={tint}
                />

                {isOrganizer && counts && !canceled && !isPast(session) && (
                  <ThemedText type="small" themeColor="textSecondary">
                    {counts.confirmed} confirmed · {counts.no_answer} awaiting reply (included)
                  </ThemedText>
                )}

                {canRun && !canceled && !isPast(session) && (
                  <AttendanceList session={session} name={memberName} league={league.name}
                    when={formatWhen(session.date_time, session.time_zone)} userId={userId}
                    partner={id => {
                      const pair = pairs.find(p => p.first_player === id || p.second_player === id);
                      return pair && memberName(pair.first_player === id ? pair.second_player : pair.first_player);
                    }} />
                )}

                {canRun && !drawn && !canceled && response?.going === 0 && (
                  <ThemedText type="small" themeColor="textSecondary">No players are going yet. Add regular players or wait for a change in attendance before drawing.</ThemedText>
                )}

                {!isViewer && !isArchived && !canceled && !session.played && !isPast(session) && session.unpaid?.length ? (
                  <UnpaidNote unpaid={session.unpaid} userId={userId} organizer={canRun}
                    drawn={drawn} onOpenDues={onOpenDues} onPayDues={onPayDues} />
                ) : null}

                {drawPrompt === session.id && canRun && !session.played && !canceled && placing !== session.id && (
                  <DrawOptions session={session} going={response?.going}
                    busy={busy === session.id} draw={rule => draw(session, rule)} cancel={() => setDrawPrompt(null)} />
                )}

                {/* The line saying how many tables there are is the thing somebody
                    is looking at when they wonder who is at them, so it is the
                    control rather than a separate button. */}
                {canceled && !drawn ? (
                  <InsetWell><Text style={[designText.meta, { color: designColors.inkMuted }]}>This meetup was canceled.</Text></InsetWell>
                ) : drawn ? (
                  <Pressable
                    onPress={() => toggleSeating(session)}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: openSeating === session.id }}
                    accessibilityLabel={
                      openSeating === session.id ? 'Hide the tables' : 'Show who is at each table'
                    }
                    style={{
                      height: 44,
                      borderRadius: 12,
                      backgroundColor: designColors.bg,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingHorizontal: 14,
                    }}>
                    <ThemedText type="label" style={{ color: designColors.link }}>
                      {session.tables} {session.tables === 1 ? 'table' : 'tables'} drawn
                      {session.played ? ` · ${session.scored_tables} scored` : ''}
                    </ThemedText>
                    {busy === `seating-${session.id}` ? (
                      <ActivityIndicator size="small" />
                    ) : (
                      <View style={openSeating === session.id ? styles.chevronOpen : undefined}>
                        <KitIcon name="chevronDown" size={18} color={designColors.link} strokeWidth={2} />
                      </View>
                    )}
                  </Pressable>
                ) : (
                  <InsetWell>
                    <ThemedText type="small" themeColor="textSecondary">
                      {expected === undefined ? 'Tables haven’t been drawn yet.'
                        : `Not drawn — ${expected} ${expected === 1 ? 'table' : 'tables'} from who is coming`}
                    </ThemedText>
                  </InsetWell>
                )}

                {/* Rearranging the tables, in place of the read-only seating.
                    Not beside it: two seating views on screen at once, one of
                    which responds to taps, is how somebody edits the wrong one.
                    Organizers only, and not once a table has been played — the
                    database refuses that too, but a button that exists and is
                    always refused is worse than one that is not there. */}
                {openSeating === session.id && placing === session.id ? (
                  <TablePlacement
                    key={`placing-${session.id}`}
                    tables={tables}
                    tint={tint}
                    onCancel={() => setPlacing(null)}
                    fullOnly={session.table_rule === 'full'}
                    posted={!!hasPosts}
                    onSave={(arrangement, before) => saveSeating(session, arrangement, before)}
                  />
                ) : null}

                {openSeating === session.id && placing !== session.id ? (
                  <View style={{ gap: 10 }}>
                    {canRun && !session.played && !canceled ? (
                      <TextLink
                        icon="pencil"
                        label="Edit table placement"
                        onPress={() => { setDrawPrompt(null); setPlacing(session.id); }}
                      />
                    ) : null}
                    {tables.map((table) => {
                      const empty = Math.max(0, SEATS_PER_MATCH - table.seats.length);
                      return (
                        <View
                          key={table.id}
                          style={{
                            gap: 8,
                            padding: 12,
                            borderRadius: designRadius.card,
                            backgroundColor: designColors.bg,
                          }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <ThemedText type="label" themeColor="textSecondary">
                              Table {table.table_number ?? '—'}
                            </ThemedText>
                            {/* The number that decides whether to look for a sub,
                                said plainly rather than left to be counted off
                                the faces below. */}
                            <ThemedText type="label" themeColor="textSecondary">
                              {table.seats.length}/{SEATS_PER_MATCH}
                            </ThemedText>
                            {table.needs_sub && !isArchived && !canceled && !isPast(session) ? (
                              <Pill label={empty ? 'Public opening' : 'Public if reopened'} tone="hosting" />
                            ) : null}
                            {table.status === 'completed' ? <Pill label="Played" tone="neutral" /> : null}
                            {table.status === 'canceled' ? <Pill label="Canceled" tone="sub" /> : null}
                          </View>

                          {isOrganizer && table.seats.some((seat) => seat.player_id !== userId) ? (
                            <EmailGroupButton
                              label="Email players"
                              gather={() => fetchMatchPlayerEmails(table.id)}
                              body={`\n\n—\n${formatWhen(session.date_time, session.time_zone)}\n${session.location}`}
                              subject={`${league.name} · Table ${table.table_number ?? '—'} · ${formatWhen(session.date_time, session.time_zone)}`}
                            />
                          ) : null}

                          {table.seats.map((seat) => (
                            <View key={seat.player_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                              <Avatar
                                person={{ name: seat.name, avatar_url: seat.avatar_url }}
                                size={28}
                                ring={designColors.white}
                              />
                              <ThemedText
                                type="small"
                                numberOfLines={1}
                                style={{ flex: 1, color: designColors.ink }}>
                                {seat.name ?? 'Unnamed member'}
                                {seat.player_id === userId ? ' (you)' : ''}
                              </ThemedText>
                              {/* Whoever was dealt first, which is only who enters
                                  the scores — worth saying so nobody wonders. */}
                              {seat.player_id === table.host_id ? (
                                <Text style={[designText.pill, { color: designColors.inkMuted }]}>
                                  SCORES
                                </Text>
                              ) : null}
                            </View>
                          ))}

                          {Array.from({ length: empty }, (_, seat) => (
                            <View key={`empty-${seat}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                              <EmptySeat size={28} ring={designColors.white} />
                              <Text style={[designText.meta, { color: designColors.inkMuted }]}>
                                {isPast(session) || canceled || isArchived ? 'Empty seat'
                                  : table.needs_sub ? 'Open on Find a League'
                                  : seat < (session.pool?.tables.find(t => t.id === table.id)?.posted ?? 0)
                                    ? 'Posted to league pool' : 'Empty seat · private'}
                              </Text>
                            </View>
                          ))}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {drawn && !canceled && !isArchived && !isPast(session) && (
                  <ThemedText type="small" themeColor="textSecondary">
                    {session.subs_open > 0
                      ? 'Only published tables appear in Find a League. If a player leaves one, the seat reappears until recruiting stops or the meetup starts.'
                      : 'Open seats are private. Only an organizer can publish them to Find a League.'}
                  </ThemedText>
                )}
                {session.subs_open > 0 ? (
                  <View style={{ gap: 6 }}>
                    <Pill
                      label={isArchived || isPast(session) ? 'Recruitment inactive' : session.subs_available > 0 ? 'Published to Find a League' : 'Recruitment on · all seats filled'}
                      tone="hosting"
                    />
                    <ThemedText type="small" themeColor="textSecondary">
                      {session.sub_location_preview
                        ? `Public area: ${session.sub_location_preview}`
                        : 'Public area not set. Stop and reopen recruiting to add one.'}
                    </ThemedText>
                  </View>
                ) : null}

                {session.pool === null && !isViewer && !canceled && !isPast(session) ? (
                  <Button label="Retry loading substitute pool" variant="plain" onPress={() => reloadSessions().catch(() => setError('Could not reload meetups.'))} />
                ) : null}
                {!isArchived && !session.played && !isPast(session) && session.pool ? (
                  <SubstitutePool
                    sessionId={session.id}
                    board={session.pool}
                    unpaid={session.unpaid}
                    userId={userId}
                    organizer={canRun}
                    drawn={drawn}
                    published={session.subs_open > 0}
                    canceled={canceled}
                    refresh={async () => {
                      setSubPrompt(null);
                      await reloadSessions();
                      await refreshSeating(session.id);
                    }}
                    onPublic={() => toggleSubs(session)}
                  />
                ) : null}

                {canRun && !hasPosts && session.pool && subPrompt?.sessionId === session.id && !canceled && !isPast(session) ? (
                  <InsetWell>
                    <ThemedText type="defaultSemiBold">Publish remaining substitute seats?</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      Publishing now lists all open tables for eligible signed-in players outside this league. They see the time, general area and openings until seats fill, you stop recruiting or play starts. The venue and players stay private until they join.
                    </ThemedText>
                    {session.pool.people.some(p => p.reply === 'available') && (
                      <ThemedText type="smallBold">League substitutes are available. You can cancel and assign them first.</ThemedText>
                    )}
                    <ThemedText type="label" themeColor="textSecondary">Town or neighborhood</ThemedText>
                    <TextInput
                      value={subPrompt.area}
                      onChangeText={(area) => setSubPrompt({ sessionId: session.id, area })}
                      placeholder="e.g. Geneva, IL"
                      maxLength={80}
                      placeholderTextColor={theme.placeholder}
                      style={[styles.input, { color: theme.text, borderColor: theme.rule }]}
                      accessibilityLabel="Public town or neighborhood"
                    />
                    <ThemedText type="small" themeColor="textSecondary">Do not enter a street address, private venue or player name.</ThemedText>
                    <GradientButton label="Publish to Find a League" size="md" busy={busy === `subs-${session.id}`} disabled={!subPrompt.area.trim()} onPress={() => publishSubs(session)} />
                    <Button variant="plain" label="Cancel" onPress={() => setSubPrompt(null)} disabled={busy === `subs-${session.id}`} />
                  </InsetWell>
                ) : null}

                {pairs.filter(pair=>canRun || pair.id===myPair?.id).map(pair=>{
                  const plan=plans.find(p=>p.registration_id===pair.id&&p.session_id===session.id);
                  return plan ? <SharedMeetupControls key={pair.id} pair={pair} plan={plan} name={memberName} organizer={canRun} regulars={regulars}
                    editable={!isPast(session)&&!canceled&&!session.played&&activeSeason?.status==='active'&&!isArchived}
                    drawn={drawn} busy={!!busy} onChoose={choice=>answerShared(session,pair,choice)} />:null;
                })}
                {isPast(session) || canceled || isViewer || !!myPair || !response?.isRegular || subSeated ? null
                  : busy === `rsvp-${session.id}` ? (
                  <ActivityIndicator />
                ) : drawn && dropPrompt === session.id ? (
                  <InsetWell style={{ gap: 8 }}>
                    <ThemedText type="defaultSemiBold">Give up your seat?</ThemedText>
                    <ThemedText type="small">
                      Your seat will be released immediately. Changing back to Going won’t restore it.
                      {session.subs_open > 0 ? ' If your table is published, someone on Find a League can take it.' : ' The opening stays private.'}
                    </ThemedText>
                    <Button label="Confirm I can’t make it" variant="outline" onPress={() => answer(session, 'out')} />
                    <Button label="Keep my seat" variant="plain" onPress={() => setDropPrompt(null)} />
                  </InsetWell>
                ) : (
                  <AttendanceChoice mine={response.mine} owes={!!session.unpaid?.some(p => p.profile_id === userId)} choose={status =>
                    status === 'out' && drawn && response.mine !== 'out'
                      ? setDropPrompt(session.id) : answer(session, status)} />
                )}

                {canScore ? (
                  session.played ? (
                    <Button
                      variant="outline"
                      size="md"
                      icon="scores"
                      label={partial ? 'Finish scoring' : 'Edit scores'}
                      busy={busy === `scores-${session.id}`}
                      onPress={() => openScoring(session)}
                    />
                  ) : (
                    <GradientButton
                      size="md"
                      icon="plus"
                      label="Add scores"
                      onPress={() => openScoring(session)}
                    />
                  )
                ) : null}

                {canRun && !canceled ? (
                  busy === session.id ? (
                    <ActivityIndicator />
                  ) : (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {/* Redrawing is allowed until a table has been played, which
                          the database enforces rather than this button. Once it is
                          refused, the control says so with a padlock rather than
                          fading out, which read as broken. */}
                      {session.played ? (
                        <IconButton
                          size={48}
                          icon="shuffle"
                          tone="draw"
                          locked
                          accessibilityLabel="Reshuffle locked: a table has been played"
                        />
                      ) : (
                        <Button
                          variant="draw"
                          icon="shuffle"
                          label={drawLabel}
                          disabled={placing === session.id || drawPrompt === session.id || (!drawn && !response?.going)}
                          onPress={() => showDraw(session)}
                          style={{ flex: 1, paddingHorizontal: 0 }}
                        />
                      )}

                      {/* Offered whether or not the tables are drawn, because the
                          draw is exactly when moving it matters — the details are
                          already copied onto four matches by then. */}
                      <Button
                        variant="plain"
                        icon="pencil"
                        label="Edit meetup"
                        onPress={() => startEditing(session)}
                        style={{ flex: 1, paddingHorizontal: 0 }}
                      />

                    </View>
                  )
                ) : null}

                {canRun && !canceled && (!session.played || session.unplayed_tables > 0) ? (
                  confirmation?.session.id === session.id ? (
                    <Card style={{ backgroundColor: designPillTones.sub.bg }} gap={8}>
                      <Text style={[designText.bodyStrong, { color: designColors.ink }]}>
                        {confirmation.action === 'cancel' ? 'Cancel this meetup?' : 'Remove this meetup?'}
                      </Text>
                      <Text style={[designText.meta, { color: designColors.inkMuted }]}>
                        {confirmation.action === 'cancel'
                          ? 'All unplayed tables will be canceled and removed from substitute recruitment. Seating records and any completed scores are kept.'
                          : 'This undrawn meetup will be removed from the schedule.'}
                      </Text>
                      <Button variant="danger" label={confirmation.action === 'cancel' ? 'Confirm cancellation' : 'Confirm removal'} busy={busy === session.id} onPress={confirmSessionRemoval} />
                      <Button variant="plain" label="Keep meetup" disabled={busy === session.id} onPress={() => setConfirmation(null)} />
                    </Card>
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 24 }}>
                      <TextLink label="Cancel meetup" color={designColors.danger} onPress={() => setConfirmation({ session, action: 'cancel' })} />
                      {!drawn ? <TextLink label="Remove meetup" color={designColors.danger} onPress={() => setConfirmation({ session, action: 'remove' })} /> : null}
                    </View>
                  )
                ) : null}

                {firstActionable && !session.played && !canceled ? (
                  <InfoNote
                    rows={[
                      {
                        icon: 'shuffle',
                        chipBg: designPillTones.draw.bg,
                        chipFg: designPillTones.draw.fg,
                        term: drawLabel,
                        body:
                          'deals attending regulars into tables of four and adds each table to their ' +
                          "Schedule. It locks once a table is played, so scores can't be erased.",
                      },
                      {
                        icon: 'users',
                        chipBg: designColors.white,
                        chipFg: designColors.ink,
                        chipBorder: true,
                        term: 'Substitute pool',
                        body:
                          "lets you assign available subs or post seats privately. Use Find a League only if you still need players.",
                      },
                    ]}
                  />
                ) : null}
              </Card>
            );
          })}
        </>
      ) : null}

      <View onLayout={e => { offsets.current.members = e.nativeEvent.layout.y; }}>
        <PageSection title="Members" subtitle={canRun ? 'Invite players and choose how they play' : 'Who plays in this league'} />
      </View>
      {isOrganizer ? (
        <ThemedView type="background" style={[styles.card, { borderColor: theme.rule }]}>
          <ThemedText type="label" themeColor="textSecondary">Invite link</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {isArchived
              ? 'Invites are disabled while this league is archived.'
              : 'Only organizers can copy the link. Anyone who receives a valid link can join, so share it with care.'}
          </ThemedText>
          {canRun && inviteFailed ? (
            <TextLink label="Retry invite link" onPress={retryInvite} />
          ) : (
            <GradientButton
              label={copied ? 'Copied' : canRun && !inviteUrl ? 'Loading invite link…' : 'Copy invite link'}
              disabled={!canRun || !inviteUrl || resettingInvite}
              onPress={copyInvite}
            />
          )}
          {canRun && resetInviteConfirm ? (
            <InsetWell>
              <ThemedText type="defaultSemiBold">Reset the invite link?</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">Previously shared links will stop working. Existing league members are not affected.</ThemedText>
              <Button variant="danger" label="Reset invite link" busy={busy === 'invite'} onPress={resetInvite} />
              <Button variant="plain" label="Keep existing link" disabled={busy === 'invite'} onPress={() => setResetInviteConfirm(false)} />
            </InsetWell>
          ) : canRun ? (
            <TextLink label="Reset invite link" onPress={() => setResetInviteConfirm(true)} />
          ) : null}
        </ThemedView>
      ) : null}

      <ThemedView type="background" style={[styles.card, { borderColor: theme.rule }]}>
        <View style={{ gap: 6 }}>
          <ThemedText type="defaultSemiBold" accessibilityRole="header">
            {canRun ? 'Manage player roles' : 'Player roles'}
          </ThemedText>
          <ThemedText type="small">
            Regular players are included in each table draw unless they mark themselves absent.
            Substitutes can fill open seats. Organizers can manage the league whether or not they play.
          </ThemedText>
          {canRun && (
            <ThemedText type="small" themeColor="textSecondary">
              Role changes take effect the next time tables are drawn.
            </ThemedText>
          )}
        </View>
        {memberSuccess && <ThemedText accessibilityRole="alert" type="smallBold">{memberSuccess}</ThemedText>}
        {memberError && <ThemedText accessibilityRole="alert" type="small" style={{ color: theme.danger }}>{memberError}</ThemedText>}
        {activeSeason && pairs.length>0 && <InsetWell style={{gap:8}}>
          <ThemedText type="defaultSemiBold">Shared registrations · {activeSeason.name}</ThemedText>
          <ThemedText type="small">{members.filter(m=>m.is_regular).length-pairs.filter(p=>members.some(m=>m.profile_id===p.first_player&&m.is_regular)&&members.some(m=>m.profile_id===p.second_player&&m.is_regular)).length} regular registered seats</ThemedText>
          {pairs.map(pair=><View key={pair.id} style={{gap:6}}>
            <ThemedText type="defaultSemiBold">{memberName(pair.first_player)} & {memberName(pair.second_player)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">One registration · combined season points</ThemedText>
            {canRun&&activeSeason.status==='active'&&(unlinkPair===pair.id?<>
              <ThemedText type="small">End this partnership? Both players will attend individually. Past shared scores and existing seats will stay in place.</ThemedText>
              <Button label="Confirm removal" variant="danger" disabled={!!busy} onPress={()=>unlinkShared(pair)}/>
              <Button label="Cancel" variant="plain" disabled={!!busy} onPress={()=>setUnlinkPair(null)}/>
            </>:<TextLink label="Remove shared registration" onPress={()=>setUnlinkPair(pair.id)} />)}
          </View>)}
        </InsetWell>}
        {canRun && activeSeason?.status === 'active' && currentSchedule?.shared && (
          <SharedRegistrationSetup
            key={activeSeason.id}
            available={members.filter(m=>m.is_regular&&!pairs.some(p=>p.first_player===m.profile_id||p.second_player===m.profile_id)).map(m=>({id:m.profile_id,name:m.profile?.name??'Unnamed member'}))}
            busy={!!busy}
            onCreate={addShared}
            hint={
              <ThemedText type="small">
                Two regular players can take turns using one seat and share one spot in the season standings.
              </ThemedText>
            }
          />
        )}
        {members.map((member, index) => {
          const theyOrganize = member.role === 'organizer';
          const isYou = member.profile_id === userId;
          const hasPlayingRole = member.is_regular || member.is_substitute;
          const canChangeRole = canRun && (!theyOrganize || (organizers.length > 1 && hasPlayingRole));
          const saving = busy === `role-${member.profile_id}`;

          return (
            <View
              key={member.profile_id}
              style={[
                { gap: 8 },
                index > 0 && {
                  borderTopWidth: 1,
                  borderTopColor: designColors.divider,
                  paddingTop: 12,
                },
              ]}>
              <View style={styles.memberRow}>
                <Avatar person={member.profile ?? { name: null }} size={40} ring={designColors.white} />
                <View style={styles.memberName}>
                  <ThemedText type="default">
                    {member.profile?.name ?? 'Unnamed member'}
                    {isYou ? ' (you)' : ''}
                  </ThemedText>
                  <ThemedText type="small" themeColor="textSecondary">
                    {[
                      theyOrganize && (hasPlayingRole ? 'Organizer' : 'Non-playing organizer'),
                      member.is_regular && (pairs.some(p=>p.first_player===member.profile_id||p.second_player===member.profile_id)?'Shared registration':'Regular player'),
                      member.is_substitute && 'Substitute pool',
                    ].filter(Boolean).join(' · ')}
                  </ThemedText>
                </View>
                {saving ? (
                  <ActivityIndicator />
                ) : canChangeRole ? (
                  <Button
                    variant="plain"
                    size="xs"
                    label={theyOrganize ? (isYou ? 'Step down' : 'Make member') : 'Make organizer'}
                    onPress={() => changeRole(member, { role: theyOrganize ? 'member' : 'organizer' })}
                  />
                ) : null}
              </View>
              {canRun ? (
                <>
                  <Toggle
                    label="Regular player"
                    labelColor={theme.text}
                    value={member.is_regular}
                    disabled={!!busy || (!theyOrganize && !member.is_substitute)}
                    onValueChange={(is_regular) => changeRole(member, { is_regular })}
                  />
                  <Toggle
                    label="Substitute pool"
                    labelColor={theme.text}
                    value={member.is_substitute}
                    disabled={!!busy || (!theyOrganize && !member.is_regular)}
                    onValueChange={(is_substitute) => changeRole(member, { is_substitute })}
                  />
                  {!theyOrganize && !isYou && (
                    removeMember?.profile_id === member.profile_id ? (
                      <InsetWell style={{ gap: 8 }}>
                        <ThemedText type="defaultSemiBold">Remove {member.profile?.name ?? 'this member'}?</ThemedText>
                        <ThemedText type="small">Their upcoming seats will be released and tablemates notified. Any shared partner will become a regular player. Past matches and scores stay in history. They can rejoin with a valid invitation or through a public league listing.</ThemedText>
                        <Button label="Confirm removal" variant="danger" busy={saving} disabled={!!busy && !saving} onPress={confirmMemberRemoval} />
                        <Button label="Keep member" variant="plain" disabled={!!busy} onPress={() => { setRemoveMember(null); setMemberError(null); }} />
                      </InsetWell>
                    ) : <TextLink label="Remove member" color={designColors.danger} onPress={() => {
                      if (busy) return;
                      setRemoveMember(member); setMemberError(null); setMemberSuccess(null);
                    }} />
                  )}
                </>
              ) : null}
            </View>
          );
        })}

        {/* Why the only organizer has no Step down button. Without this the
            control is simply missing on your own row, which reads as a bug. */}
        {canRun && organizers.length === 1 && isOrganizer ? (
          <ThemedText type="small" themeColor="textSecondary">
            You are the only organizer. Make someone else an organizer before you step down.
          </ThemedText>
        ) : null}

        {/* Writing to the league, for whoever runs it. Under the roster it reaches,
            and still offered on an archived league: telling members a season has
            been wound up is exactly when it is wanted. */}
        {isOrganizer && members.length > 1 ? (
          <View style={styles.emailMembers}>
            <EmailGroupButton
              label="Email members"
              gather={() => fetchLeagueMemberEmails(league.id)}
              subject={`${league.name} · update`}
              // The next meetup, when there is one, so the commonest message — a
              // change of plan — starts from the thing being changed.
              body={[
                '',
                '',
                '—',
                league.name,
                nextSession
                  ? `Next meetup: ${formatWhen(nextSession.date_time, nextSession.time_zone)} · ${nextSession.location}`
                  : '',
              ]
                .filter((line, index) => index < 3 || line.length > 0)
                .join('\n')}
            />
          </View>
        ) : null}

        {/* The organizer's details, for members of this league only. Worded from
            the reader's side: an organizer looking at their own league should see
            what everyone else can see about them, not be told how to email
            themselves. */}
      </ThemedView>

      {/* Its own card, per the handoff — a mail chip, the label, then the address,
          rather than a block tucked under the roster. */}
      {!isOrganizer && organizer && (organizer.email || organizer.phone) ? (
        <ThemedView type="background" style={[styles.card, { borderColor: theme.rule }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: designPillTones.info.bg,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <KitIcon name="mail" size={17} color={designPillTones.info.fg} />
            </View>
            <ThemedText
              type="label"
              style={{ color: designPillTones.info.fg, letterSpacing: 0.88 }}>
              {(organizer.name ?? 'ORGANIZER').toUpperCase()}
            </ThemedText>
          </View>
          <ContactRows contact={organizer} />
          <ThemedText type="small" themeColor="textSecondary">
            Visible to members of this league.
          </ThemedText>
        </ThemedView>
      ) : null}

      {!isOrganizer && !isViewer ? (
        <ThemedText type="small" themeColor="textSecondary">Only organizers can share the invite link. Ask one if someone would like to join.</ThemedText>
      ) : null}

      {canRun ? <SeasonDuesCard leagueId={league.id} onOpen={onOpenDues} /> : null}

      {canRun ? (
        <>
          <PageSection title="Player reminders" subtitle="Emails to players, not to you" />
          <AutomaticReminders key={league.id} leagueId={league.id} />
        </>
      ) : null}

      {/* Winding the league up, organizers only.
          Archiving leads because it is the reversible one, and because it is
          almost always what "I'm done with this league" actually means. */}
      {isOrganizer ? (
        <>
          <PageSection title="Close the league" subtitle="When you are done with it" />
          <ThemedView type="background" style={[styles.card, { borderColor: theme.rule }]}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  backgroundColor: designColors.yellow,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                <KitIcon name="archive" size={17} color={designColors.ink} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <ThemedText type="smallBold">
                  {isArchived ? 'Unarchive league' : 'Archive league'}
                </ThemedText>
                <ThemedText type="small" themeColor="textSecondary">
                  {isArchived
                    ? 'Bring the league back and it is listed and joinable again exactly as it was.'
                    : 'Keeps every season, table and score, and stops new people joining. You can undo it.'}
                </ThemedText>
              </View>
            </View>

            <Button
              variant="soft"
              size="md"
              label={
                busy === 'archive' ? 'Saving…' : isArchived ? 'Unarchive league' : 'Archive league'
              }
              busy={busy === 'archive'}
              onPress={toggleArchive}
            />

            {/* Deleting, when there is nothing played to lose. Two steps, and the
                second one counts what goes rather than warning in the abstract. */}
            <View style={{ borderTopWidth: 1, borderTopColor: designColors.divider, paddingTop: 14, gap: 10 }}>
              {canDelete ? (
                isConfirmingDelete ? (
                  <>
                    <ThemedText type="small" themeColor="textSecondary">
                      This erases the league for all {members.length}{' '}
                      {members.length === 1 ? 'member' : 'members'}
                      {footprint && footprint.seasons > 0
                        ? `, along with ${footprint.seasons} ${
                            footprint.seasons === 1 ? 'season' : 'seasons'
                          }`
                        : ''}
                      {footprint && footprint.tables > 0
                        ? ` and ${footprint.tables} drawn ${
                            footprint.tables === 1 ? 'table' : 'tables'
                          }`
                        : ''}
                      . It cannot be undone. Matches somebody tagged with this league
                      stay, as pick-up games.
                    </ThemedText>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Button
                        variant="soft"
                        size="md"
                        label="Keep it"
                        onPress={() => setIsConfirmingDelete(false)}
                        style={{ flex: 1 }}
                      />
                      <Button
                        variant="danger"
                        size="md"
                        label={busy === 'delete' ? 'Deleting…' : 'Yes, delete'}
                        busy={busy === 'delete'}
                        onPress={remove}
                        style={{ flex: 1 }}
                      />
                    </View>
                  </>
                ) : (
                  <Button
                    variant="danger"
                    label="Delete league"
                    onPress={() => setIsConfirmingDelete(true)}
                  />
                )
              ) : (
                // Not offered rather than offered-and-refused, and it says why.
                // Deleting here would cascade through the sessions and take the
                // recorded scores with them — see deleteLeague.
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                  <KitIcon name="lock" size={14} color={designColors.inkMuted} strokeWidth={2.2} />
                  <ThemedText type="small" themeColor="textSecondary" style={{ flex: 1 }}>
                    {footprint === null
                      ? 'Checking what this league holds…'
                      : `Deleting is off: ${footprint.played} ${
                          footprint.played === 1 ? 'table has' : 'tables have'
                        } been played, and its scores are part of everyone's standings.`}
                  </ThemedText>
                </View>
              )}
            </View>
          </ThemedView>
        </>
      ) : null}

      {/* Not offered to a viewer, who has nothing to leave. The delete policy
          would refuse it anyway, but an admin reading a league they are not in
          should not be shown a red button that claims otherwise. */}
      {league.role === 'viewer' ? (
        <ThemedText
          type="small"
          themeColor="textSecondary"
          style={[styles.destructive, { textAlign: 'center' }]}>
          You are not a member of this league. You are seeing it because global
          view is on.
        </ThemedText>
      ) : (
        <TextLink
          label={busy === 'leave' ? 'Leaving…' : 'Leave this league'}
          color={designColors.danger}
          onPress={leave}
          style={{ justifyContent: 'center' }}
        />
      )}
      </ScreenScaffold>

      {canRun && inviteUrl && manualCopy ? (
        <Sheet visible onClose={() => setManualCopy(false)}>
          <SheetHeader title="Copy invite link" onClose={() => setManualCopy(false)} />
          <Text style={[designText.body, { color: designColors.ink }]}>
            Automatic copying failed. Select the link below and choose Copy.
          </Text>
          <TextInput
            accessibilityLabel="League invite link"
            value={inviteUrl}
            readOnly
            selectTextOnFocus
            multiline
            style={[styles.input, { color: designColors.ink, borderColor: theme.rule }]}
          />
          <Button variant="dark" label="Done" onPress={() => setManualCopy(false)} />
        </Sheet>
      ) : null}

      {/* The same sheet Schedule opens, handed the whole meetup instead of one
          table. Keyed on the meetup so the drafts are rebuilt from what is
          recorded rather than kept from the last one that was opened. */}
      {scoringSession ? (
        <ScoreEntrySheet
          key={scoringSession.id}
          tables={scoringTables.map((table) => ({
            match_id: table.id,
            // Named even when there is one, unlike Schedule: at a meetup the
            // table number is how an organizer matches a paper card to a column of
            // names, and a meetup that drew one table this week drew three last.
            label: `Table ${table.table_number ?? '—'}`,
            seats: table.seats.map((seat) => ({
              player_id: seat.player_id,
              name: seat.name,
              score: seat.score,
            })),
          }))}
          subtitle={`${scoringSession.location} · ${formatWhen(scoringSession.date_time, scoringSession.time_zone)}`}
          visible
          onClose={() => setScoringSession(null)}
          save={(entries) => enterSessionScores(scoringSession.id, entries).then(() => undefined)}
          onSaved={async () => {
            setScoringSession(null);
            // The meetup row shows whether it has been played, and the seating
            // shows which tables are done — both have just changed.
            await reloadSessions();
            await refreshSeating(scoringSession.id);
          }}
        />
      ) : null}
    </>
  );
}

/** The kit's filled-well field, shared with login.tsx and match-sheet.tsx. */
const formFieldInput = {
  ...designText.body,
  fontSize: 16,
  color: designColors.ink,
  backgroundColor: designColors.bg,
  borderWidth: 1,
  borderColor: designColors.track,
  borderRadius: designRadius.inset,
  paddingHorizontal: 14,
  height: 48,
};

const formFieldLabel = { ...designText.caption, color: designColors.inkMuted, letterSpacing: 0.6 };

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.four,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.six,
    gap: Spacing.three,
  },
  back: {
    minHeight: 32,
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  /** The league's colour, stated once at the top so the tint below reads as its. */
  titleBar: {
    width: 6,
    alignSelf: 'stretch',
    minHeight: 44,
    borderRadius: 3,
  },
  titleText: {
    flex: 1,
  },
  /**
   * The redesign's card: radius 24, no border, the deeper two-layer lift.
   * `components/kit/layout.tsx` draws the same surface for everything built on
   * the kit; this stays a stylesheet entry because the sections below are still
   * `ThemedView`s, and restyling in place is what let them move over without
   * re-pairing their tags.
   */
  card: {
    padding: 16,
    borderRadius: 24,
    borderWidth: 0,
    gap: 14,
    boxShadow: '0px 1px 2px rgba(20, 26, 46, 0.04), 0px 10px 28px rgba(20, 26, 46, 0.08)',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  cardActions: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  /** The archived banner: an outlined highlight rather than a card, so it reads as a state and not another section. */
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  noticeText: {
    flex: 1,
  },
  /** Two lines rather than the archived notice's one, so they need spacing. */
  noticeBody: {
    flex: 1,
    gap: Spacing.one,
  },
  emailMembers: {
    marginTop: Spacing.two,
  },
  /** Ruled off from the roster above it: it is about one member, not all of them. */
  contactBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.three,
    marginTop: Spacing.one,
    gap: Spacing.half,
  },
  /** A labelled outline button, for an action that is neither primary nor destructive. */
  wideButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.four,
    minHeight: 40,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  /**
   * Outlined and quiet, sitting at the end of a member's row. Handing the league
   * over is consequential but rare, so it should be findable without competing
   * with the meetup controls above — the same reasoning as the map link.
   */
  roleButton: {
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
    minHeight: 32,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.pill,
  },
  /** Separates the irreversible action from the reversible one above it. */
  removal: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.three,
    marginTop: Spacing.one,
    gap: Spacing.two,
  },
  removalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.four,
    minHeight: 44,
  },
  link: {
    fontFamily: 'monospace',
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 40,
  },
  memberName: {
    flex: 1,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  newSession: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  pair: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  pairItem: {
    flex: 1,
  },
  input: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.small,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 16,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    paddingTop: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  sessionText: {
    flex: 1,
  },
  /**
   * Wraps, deliberately. "12. The Beer Cellar Glen Ellyn" and a chip do not fit
   * across a phone, and letting the venue ellipsize to protect a button would hide
   * the one word that tells two meetups apart.
   */
  sessionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  sessionTitle: {
    flexShrink: 1,
  },
  scoresChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingVertical: 4,
    paddingHorizontal: Spacing.two,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  /** Ruled off from the meetups, because it explains them rather than being one. */
  legend: {
    marginTop: Spacing.two,
    gap: Spacing.two,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  legendText: {
    flexShrink: 1,
  },
  seatingToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 28,
  },
  /** The chevron points up once its section is open. */
  chevronOpen: {
    transform: [{ rotate: '180deg' }],
  },
  seating: {
    gap: Spacing.two,
    marginTop: Spacing.two,
  },
  table: {
    padding: Spacing.two,
    borderRadius: Radius.small,
    borderWidth: StyleSheet.hairlineWidth,
    gap: Spacing.one,
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  seatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 30,
  },
  seatName: {
    flexShrink: 1,
  },
  rsvpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    marginTop: Spacing.one,
    minHeight: 34,
  },
  rsvpChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.two,
    minHeight: 30,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sessionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  toggleText: {
    flex: 1,
    gap: Spacing.half,
  },
  field: {
    gap: Spacing.one,
  },
  primaryButton: {
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.pill,
  },
  primaryLabel: {
    color: OnAccent,
  },
  disabled: {
    opacity: 0.4,
  },
  destructive: {
    minHeight: 40,
    textAlignVertical: 'center',
  },
  centered: {
    marginTop: Spacing.four,
  },
  pressed: {
    opacity: 0.7,
  },
});
