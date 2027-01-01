import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { DuesActions, duesDetail, duesStates } from '@/components/dues-actions';
import { Button, GradientButton, Pill, TextLink, Toggle } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { Icon } from '@/components/kit/icons';
import { InsetWell } from '@/components/kit/layout';
import { Sheet, SheetHeader } from '@/components/kit/sheet';
import { colors, radius, text } from '@/constants/design';
import { fetchDuesSetup } from '@/lib/dues-setup';
import type { LeagueMember, MembershipChange, Season } from '@/lib/leagues';
import { countPeople, inFilter, type MemberFilter, memberRows, nameOf, roleOf } from '@/lib/member-rows';
import { type DuesPerson, fetchSeasonDues, recordDues } from '@/lib/season-dues-api';
import type { SharedPlan, SharedRegistration } from '@/lib/shared-registration-api';

const Preview = 6;
const muted = [text.meta, { color: colors.inkMuted }];
const strong = [text.bodyStrong, { color: colors.ink }];
const danger = [text.meta, { color: colors.danger }];
const line = { borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 14, gap: 10 } as const;

type Props = {
  leagueId: string;
  members: LeagueMember[];
  pairs: SharedRegistration[];
  plans: SharedPlan[];
  /** Meetups still to come, soonest first. */
  upcoming: { id: string; when: string }[];
  season: Season | null;
  /** Shared memberships loaded, so it is safe to offer a new one. */
  canShare: boolean;
  /** An organizer of a current league. Everyone else gets a plain list. */
  canRun: boolean;
  userId: string;
  busy: boolean;
  error: string | null;
  clearError: () => void;
  onChangeRole: (member: LeagueMember, changes: MembershipChange) => Promise<void>;
  onRemove: (member: LeagueMember) => Promise<boolean>;
  onShare: (first: string, second: string) => Promise<boolean>;
  onEndShare: (pair: SharedRegistration) => Promise<boolean>;
};

function Choice({ label, detail, selected, disabled, onPress }: {
  label: string; detail: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} accessibilityLabel={`${label}. ${detail}`}
      disabled={disabled} onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 8,
        borderWidth: 1, borderColor: selected ? colors.link : colors.dashed, borderRadius: radius.inset }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: selected ? colors.link : colors.inkMuted,
        alignItems: 'center', justifyContent: 'center' }}>
        {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.link }} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={strong}>{label}</Text>
        <Text style={muted}>{detail}</Text>
      </View>
    </Pressable>
  );
}

function Confirm({ title, body, action, cancel, busy, onConfirm, onCancel }: {
  title: string; body: string; action: string; cancel: string; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <InsetWell style={{ gap: 8 }}>
      <Text style={strong}>{title}</Text>
      <Text style={muted}>{body}</Text>
      <Button label={action} variant="danger" busy={busy} onPress={onConfirm} />
      <Button label={cancel} variant="plain" disabled={busy} onPress={onCancel} />
    </InsetWell>
  );
}

export function MemberList(props: Props) {
  const { leagueId, members, pairs, season, canRun, userId, error, clearError } = props;
  const [filter, setFilter] = useState<MemberFilter>('all');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string[] | null>(null);
  const [dues, setDues] = useState<{ season: string; people: DuesPerson[] } | null>(null);
  const [duesFailed, setDuesFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  // Members and pairs are in the list below because either can change what someone owes.
  const seasonId = canRun && season?.status === 'active' ? season.id : null;
  useEffect(() => {
    if (!seasonId) return;
    let active = true;
    (async () => {
      try {
        const people = (await fetchDuesSetup(leagueId)) ? (await fetchSeasonDues(seasonId)).people : [];
        if (active) { setDues({ season: seasonId, people }); setDuesFailed(false); }
      } catch { if (active) setDuesFailed(true); }
    })();
    return () => { active = false; };
  }, [leagueId, seasonId, members, pairs, revision]);

  const people = dues?.season === seasonId ? dues?.people ?? [] : [];
  const rows = memberRows(members, pairs, people, userId);
  const filters = ([['all', 'All'], ['unpaid', 'Unpaid'], ['subs', 'Subs']] as const)
    .filter(([key]) => key === 'all' || countPeople(rows, key) > 0);
  const current = filters.some(([key]) => key === filter) ? filter : 'all';
  const matching = inFilter(rows, current);
  const shown = current === 'all' && !all ? matching.slice(0, Preview) : matching;
  const close = () => { setOpen(null); clearError(); };
  const show = (ids: string[]) => { clearError(); setOpen(ids); };

  // Stepping down as organizer takes these controls away, so the sheet goes too.
  const pair = canRun && open?.length === 2 ? pairs.find((item) => open.includes(item.first_player) && open.includes(item.second_player)) : undefined;
  const member = canRun && open?.length === 1 ? members.find((item) => item.profile_id === open[0]) : undefined;
  const sheet = { ...props, people, show, close, refresh: () => setRevision((n) => n + 1) };

  return (
    <>
      {canRun && filters.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {filters.map(([key, label]) => (
            <FilterChip key={key} label={`${label} ${countPeople(rows, key)}`} selected={current === key} onPress={() => setFilter(key)} />
          ))}
        </View>
      ) : null}
      {canRun && duesFailed ? (
        <View>
          <Text style={danger}>Couldn’t load who has paid.</Text>
          <TextLink label="Try again" onPress={() => setRevision((n) => n + 1)} />
        </View>
      ) : null}
      <View>
        {shown.map((row, index) => {
          const content: ReactNode = (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 8,
              borderTopWidth: index ? 1 : 0, borderTopColor: colors.divider }}>
              <View style={{ flexDirection: 'row' }}>
                {row.ids.map((id, i) => (
                  <View key={id} style={{ marginLeft: i ? -10 : 0 }}>
                    <Avatar person={members.find((item) => item.profile_id === id)?.profile ?? { name: null }} size={40} ring={colors.white} />
                  </View>
                ))}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={strong}>{row.name}</Text>
                <Text style={muted}>{row.role}</Text>
              </View>
              {row.status ? <View><Pill {...row.status} /></View> : null}
              {canRun ? <Icon name="chevronRight" size={18} color={colors.inkMuted} /> : null}
            </View>
          );
          return canRun ? (
            <Pressable key={row.key} accessibilityRole="button" onPress={() => show(row.ids)}
              accessibilityLabel={[row.name, row.role, row.status?.label].filter(Boolean).join(', ')}>{content}</Pressable>
          ) : <View key={row.key}>{content}</View>;
        })}
      </View>
      {shown.length < matching.length ? (
        <Button label={`Show all ${members.length} players`} onPress={() => setAll(true)} />
      ) : null}

      <Sheet visible={!!(pair || member)} onClose={close}>
        {error && (pair || member) ? <Text accessibilityRole="alert" style={danger}>{error}</Text> : null}
        {pair ? <PairSheet key={pair.id} {...sheet} pair={pair} /> : member ? <MemberSheet key={member.profile_id} {...sheet} member={member} /> : null}
      </Sheet>
    </>
  );
}

type SheetProps = Props & { people: DuesPerson[]; show: (ids: string[]) => void; close: () => void; refresh: () => void };

function PairSheet({ pair, members, plans, upcoming, people, busy, season, onEndShare, show, close }: SheetProps & { pair: SharedRegistration }) {
  const [ending, setEnding] = useState(false);
  const both = [pair.first_player, pair.second_player].map((id) => members.find((item) => item.profile_id === id));
  const turn = (id: string) => {
    const next = upcoming.find((meetup) => plans.some((plan) => plan.registration_id === pair.id && plan.session_id === meetup.id
      && (plan.primary === id || plan.extra === 'approved')));
    return next ? `Next turn: ${next.when}` : 'No turn scheduled';
  };
  return (
    <View style={{ gap: 14 }}>
      <SheetHeader title={both.map(nameOf).join(' & ')} eyebrow={<Text style={muted}>Regular, shared membership</Text>} onClose={close} />
      <Text style={muted}>They take turns in one seat and share one spot in the standings.{people.length ? ' Each pays their own fee.' : ''}</Text>
      {both.map((person) => {
        if (!person) return null;
        const owed = people.find((item) => item.profile_id === person.profile_id);
        return (
          <View key={person.profile_id} style={line}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar person={person.profile ?? { name: null }} size={42} ring={colors.white} />
              <View style={{ flex: 1 }}>
                <Text style={strong}>{nameOf(person)}</Text>
                <Text style={muted}>{turn(person.profile_id)}</Text>
              </View>
              {owed && owed.status !== 'no_fee' ? <View><Pill {...duesStates[owed.status]} /></View> : null}
            </View>
            <TextLink label={`Open ${nameOf(person)}’s details`} onPress={() => show([person.profile_id])} style={{ alignSelf: 'flex-start' }} />
          </View>
        );
      })}
      {season?.status === 'active' ? <View style={line}>
        {ending ? (
          <Confirm title="End this shared membership?" busy={busy} action="End shared membership" cancel="Keep it"
            body="Both stay in the league as regulars and attend individually. Past shared scores and existing seats stay in place."
            onConfirm={async () => { if (await onEndShare(pair)) close(); }} onCancel={() => setEnding(false)} />
        ) : <TextLink label="End shared membership" color={colors.danger} onPress={() => setEnding(true)} style={{ alignSelf: 'flex-start' }} />}
      </View> : null}
    </View>
  );
}

function MemberSheet({ member, members, pairs, people, season, canShare, userId, busy, onChangeRole, onRemove, onShare, show, close, refresh }: SheetProps & { member: LeagueMember }) {
  const [partner, setPartner] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const id = member.profile_id;
  const name = nameOf(member);
  const organizes = member.role === 'organizer';
  const pair = pairs.find((item) => item.first_player === id || item.second_player === id);
  const other = pair && members.find((item) => item.profile_id === (pair.first_player === id ? pair.second_player : pair.first_player));
  const free = members.filter((item) => item.profile_id !== id && item.is_regular
    && !pairs.some((taken) => taken.first_player === item.profile_id || taken.second_player === item.profile_id));
  const owed = people.find((item) => item.profile_id === id && item.status !== 'no_fee');
  const onlyOrganizer = organizes && members.filter((item) => item.role === 'organizer').length === 1;
  const plays = member.is_regular || member.is_substitute;
  const locked = busy || saving;

  const act = async (action: Parameters<typeof recordDues>[2]) => {
    if (!season || locked) return;
    setSaving(true);
    setProblem(null);
    try { await recordDues(season.id, id, action); }
    catch (cause) { setProblem(cause && typeof cause === 'object' && 'message' in cause ? String(cause.message) : 'Could not save. Please try again.'); }
    finally { setSaving(false); refresh(); }
  };

  return (
    <View style={{ gap: 14 }}>
      <SheetHeader title={name} eyebrow={<Text style={muted}>{roleOf(member)}</Text>} onClose={close} />

      <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={`How ${name} plays`}>
        <Text style={strong}>How {name} plays</Text>
        <Choice label="Regular" detail="In the draw for every meetup" selected={member.is_regular} disabled={locked}
          onPress={() => { if (!member.is_regular) void onChangeRole(member, { is_regular: true, is_substitute: false }); }} />
        <Choice label="Substitute" detail="Fills in when a seat opens" selected={!member.is_regular && member.is_substitute} disabled={locked}
          onPress={() => { if (member.is_regular || !plays) void onChangeRole(member, { is_regular: false, is_substitute: true }); }} />
        {organizes ? (
          <Choice label="Not playing" detail="Runs the league without a seat" selected={!plays} disabled={locked}
            onPress={() => { if (plays) void onChangeRole(member, { is_regular: false, is_substitute: false }); }} />
        ) : null}
        <Text style={muted}>Changes count from the next time tables are drawn.{pair ? ` Anything but Regular ends the shared membership with ${nameOf(other)}.` : ''}</Text>
      </View>
      {member.is_regular && !pair ? (
        <Toggle label="Offer open seats too" description={`For meetups ${name} first said no to`} value={member.is_substitute} disabled={locked}
          onValueChange={(is_substitute) => void onChangeRole(member, { is_substitute })} />
      ) : null}

      {pair ? (
        <View style={line}>
          <Text style={strong}>Shares a membership with {nameOf(other)}</Text>
          <TextLink label="Open shared membership" onPress={() => show([pair.first_player, pair.second_player])} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : canShare && member.is_regular && season?.status === 'active' ? (
        <View style={line}>
          <Text style={strong}>Shared membership</Text>
          <Text style={muted}>Two regulars take turns in one seat and share one spot in the standings. When both play, their scores are averaged.</Text>
          {!choosing ? (
            free.length ? <TextLink label="Choose a partner" onPress={() => setChoosing(true)} style={{ alignSelf: 'flex-start' }} />
              : <Text style={muted}>There is no other regular free to share with.</Text>
          ) : (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {free.map((item) => <FilterChip key={item.profile_id} label={nameOf(item)} selected={partner === item.profile_id}
                  onPress={() => { if (!locked) setPartner(item.profile_id); }} />)}
              </View>
              <GradientButton label="Share a membership" size="md" busy={busy} disabled={!partner}
                onPress={async () => { if (partner && await onShare(id, partner)) close(); }} />
              <Button label="Cancel" variant="plain" disabled={locked} onPress={() => { setChoosing(false); setPartner(null); }} />
            </>
          )}
        </View>
      ) : null}

      {owed ? (
        <View style={line}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={strong}>{season?.name} dues</Text>
              <Text style={muted}>{duesDetail(owed)}</Text>
            </View>
            <View><Pill {...duesStates[owed.status]} /></View>
          </View>
          {problem ? <Text accessibilityRole="alert" style={danger}>{problem}</Text> : null}
          <DuesActions person={owed} busy={saving} act={(action) => void act(action)} />
        </View>
      ) : null}

      <View style={line}>
        {onlyOrganizer ? (
          <Text style={muted}>{id === userId ? 'You are' : `${name} is`} the only organizer. Make someone else an organizer first to step down.</Text>
        ) : !organizes || plays ? (
          <TextLink label={!organizes ? 'Make organizer' : id === userId ? 'Step down as organizer' : 'Make member'} style={{ alignSelf: 'flex-start' }}
            onPress={() => { if (!locked) void onChangeRole(member, { role: organizes ? 'member' : 'organizer' }); }} />
        ) : <Text style={muted}>Choose Regular or Substitute first to stop being an organizer.</Text>}
        {organizes || id === userId ? null : removing ? (
          <Confirm title={`Remove ${name}?`} busy={busy} action="Confirm removal" cancel="Keep member"
            body="Their upcoming seats will be released and tablemates notified. Any shared partner will become a regular player. Past matches and scores stay in history. They can rejoin with a valid invitation or through a public league listing."
            onConfirm={async () => { if (await onRemove(member)) close(); }} onCancel={() => setRemoving(false)} />
        ) : <TextLink label="Remove from league" color={colors.danger} onPress={() => setRemoving(true)} style={{ alignSelf: 'flex-start' }} />}
      </View>
    </View>
  );
}
