import { useState } from 'react';
import { View } from 'react-native';

import { Button, TextLink } from '@/components/kit/controls';
import { FilterChip } from '@/components/kit/filters';
import { InsetWell } from '@/components/kit/layout';
import { ThemedText } from '@/components/themed-text';
import { colors } from '@/constants/design';
import { changePool, type PoolAction, type PoolBoard } from '@/lib/substitute-pool';

export function SubstitutePool({
  sessionId, board, userId, organizer, drawn, published, canceled, refresh, onPublic,
}: {
  sessionId: string;
  board: PoolBoard;
  userId: string;
  organizer: boolean;
  drawn: boolean;
  published: boolean;
  canceled: boolean;
  refresh: () => Promise<void>;
  onPublic: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [releasing, setReleasing] = useState(false);
  const [history, setHistory] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const { people, tables, notices } = board;
  const me = people.find(p => p.id === userId);
  const available = people.filter(p => p.reply === 'available');
  const confirmed = people.filter(p => p.reply === 'confirmed');
  const waiting = people.filter(p => p.reply === null);
  const unavailable = people.filter(p => p.reply === 'unavailable');
  const posted = tables.filter(t => t.posted > 0);
  const returningRegular = board.can_claim_as_regular && posted.length > 0;
  // A rejected claim needs immediate feedback even while pool alerts are held.
  const lostClaim = error === 'That opening is no longer available. Refresh the meetup.';
  const tableFilled = !canceled && me && me.seated_at === null && me.reply !== 'unavailable'
    && (lostClaim || notices[0] === 'All seats have been filled!'
      || /^All posted seats at Table \d+ have been filled\./.test(notices[0] ?? ''));
  const filled = tableFilled && !posted.length;
  const redundantError = tableFilled && lostClaim;
  const selected = available.find(p => p.id === picked);

  async function run(action?: PoolAction, table?: string, player?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (action) await changePool(sessionId, action, table, player);
      setPicked(null);
      setReleasing(false);
      await refresh();
    } catch (cause) {
      // Let the updated seat status explain a competing claim without flashing a warning.
      await refresh().catch(() => {});
      setError(cause instanceof Error ? cause.message : 'Please refresh the meetup.');
    } finally {
      setBusy(false);
    }
  }

  if ((canceled || (!organizer && !me && !returningRegular)) && !notices.length && !error) return null;
  return (
    <InsetWell style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <ThemedText type="defaultSemiBold" style={{ color: colors.ink }}>Substitute pool</ThemedText>
        <TextLink label={busy ? 'Updating…' : 'Refresh'} onPress={() => run()} />
      </View>
      {filled && (
        <View accessibilityRole="alert" style={{ gap: 4 }}>
          <ThemedText type="defaultSemiBold" style={{ color: colors.ink }}>This seat has already been filled.</ThemedText>
          <ThemedText type="small" style={{ color: colors.ink }}>Thanks for being available! We’ll let you know if another seat opens up.</ThemedText>
        </View>
      )}
      {lostClaim && tableFilled && posted.length > 0 && (
        <ThemedText type="small">That seat was just taken. You can still choose another open seat below.</ThemedText>
      )}
      {filled && !history && notices.length > 0 && (
        <TextLink label="Show recent updates" onPress={() => setHistory(true)} />
      )}
      {notices.length > 0 && (!filled || history) && (
        <View style={{ gap: 5 }}>
          <ThemedText type="label" style={{ color: colors.inkMuted }}>Your updates</ThemedText>
          {notices.slice(0, history ? notices.length : 1).map((message, i) =>
            <ThemedText key={i} type="small">{message}</ThemedText>
          )}
          {(filled || notices.length > 1) && (
            <TextLink label={history ? (filled ? 'Hide recent updates' : 'Show latest') : 'Show recent updates'} onPress={() => setHistory(!history)} />
          )}
        </View>
      )}
      {error && !redundantError ? <ThemedText type="small" style={{ color: '#ad3030' }}>{error}</ThemedText> : null}
      {!canceled && me && (me.seated_at !== null ? (
        <>
          <ThemedText type="smallBold" style={{ color: colors.ink }}>You’re confirmed at Table {me.seated_at}.</ThemedText>
          {releasing ? (
            <>
              <ThemedText type="small">
                You’ll lose your place immediately. {published
                  ? 'A published seat may reopen on Find a League.'
                  : 'If you claimed a pool post, it may reopen for other league substitutes.'}
              </ThemedText>
              <Button label="Confirm release" variant="outline" disabled={busy} onPress={() => run('release')} />
              <Button label="Keep my seat" variant="plain" disabled={busy} onPress={() => setReleasing(false)} />
            </>
          ) : <Button label="Release my seat" variant="plain" disabled={busy} onPress={() => setReleasing(true)} />}
        </>
      ) : (
        <>
          {!filled && <ThemedText type="small" style={{ color: colors.ink }}>
            {me.reply === 'available' ? 'The organizer can seat you. You can also claim a posted seat.'
              : me.reply === 'unavailable' ? 'You’re unavailable for this meetup.'
              : 'Let the organizer know if you can play. Availability alone doesn’t reserve a seat.'}
          </ThemedText>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <FilterChip label="Available to sub" selected={me.reply === 'available'} onPress={() => run('available')} />
            <FilterChip label="Unavailable" selected={me.reply === 'unavailable'} onPress={() => run('unavailable')} />
          </View>
          {!filled && !posted.length && <ThemedText type="small" style={{ color: colors.inkMuted }}>No pool seats posted yet.</ThemedText>}
        </>
      ))}
      {!canceled && returningRegular && (
        <ThemedText type="small" style={{ color: colors.ink }}>
          You declined this meetup. If you can play after all, claim a posted seat as a substitute.
        </ThemedText>
      )}
      {!canceled && (returningRegular || me?.seated_at === null) && posted.map(t => (
        <Button key={t.id} variant="dark" disabled={busy || me?.reply === 'unavailable'}
          label={`Claim seat · Table ${t.number} (${t.posted} open)`} onPress={() => run('claim', t.id)} />
      ))}
      {organizer && !canceled && (
        <>
          <ThemedText type="smallBold" style={{ color: colors.ink }}>{available.length} available · {confirmed.length} confirmed</ThemedText>
          {tables.length > 0 && !published && (
            <ThemedText type="small">
              {available.length ? 'Seat an available league substitute first, or offer a seat privately to the pool.'
                : 'Offer seats to your league pool first. Posting here never lists a seat on Find a League.'}
            </ThemedText>
          )}
          {available.map(person => (
            <View key={person.id} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <ThemedText type="small" style={{ flex: 1 }}>{person.name}</ThemedText>
              {tables.length === 1 ? (
                <Button variant="outline" size="xs" disabled={busy}
                  label={`Seat at Table ${tables[0].number}`}
                  onPress={() => run('assign', tables[0].id, person.id)} />
              ) : tables.length > 1 && (
                <Button variant="outline" size="xs" disabled={busy}
                  label={picked === person.id ? 'Cancel' : 'Choose table'}
                  onPress={() => setPicked(picked === person.id ? null : person.id)} />
              )}
            </View>
          ))}
          {confirmed.map(person =>
            <ThemedText key={person.id} type="small">{person.name} · Table {person.seated_at}</ThemedText>
          )}
          {waiting.length > 0 && (
            <ThemedText type="small" style={{ color: colors.inkMuted }}>No response · {waiting.map(p => p.name).join(', ')}</ThemedText>
          )}
          {unavailable.length > 0 && (
            <ThemedText type="small" style={{ color: colors.inkMuted }}>Unavailable · {unavailable.map(p => p.name).join(', ')}</ThemedText>
          )}
          {!drawn ? (
            <ThemedText type="small" style={{ color: colors.ink }}>Draw tables to assign a substitute or post open seats to the pool.</ThemedText>
          ) : !tables.length ? (
            <ThemedText type="small" style={{ color: colors.ink }}>All tables are full.</ThemedText>
          ) : (
            <>
              <ThemedText type="small" style={{ color: colors.ink }}>
                {selected ? `Choose a seat for ${selected.name}.` : published
                  ? 'Stop public recruiting to post privately to your pool.'
                  : 'Substitutes and regulars who declined this meetup can claim posted seats.'}
              </ThemedText>
              {tables.map(t => (
                <View key={t.id} style={{ gap: 6 }}>
                  <ThemedText type="smallBold" style={{ color: colors.ink }}>Table {t.number} · {t.free} open · {t.posted} posted</ThemedText>
                  {selected ? (
                    <Button variant="dark" label={`Assign to Table ${t.number}`} disabled={busy}
                      onPress={() => run('assign', t.id, selected.id)} />
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {!published && t.free > t.posted && (
                        <Button variant="outline" label={`Post to pool · Table ${t.number}`} disabled={busy}
                          onPress={() => run('post', t.id)} />
                      )}
                      {t.posted > 0 && (
                        <Button variant="plain" label="Close posts" disabled={busy} onPress={() => run('close', t.id)} />
                      )}
                    </View>
                  )}
                </View>
              ))}
            </>
          )}
          {posted.length ? (
            <ThemedText type="small" style={{ color: colors.inkMuted }}>
              Close pool posts before publishing to Find a League. Reshuffling closes posts and keeps confirmed subs.
            </ThemedText>
          ) : (published || tables.length > 0) && !selected ? (
            <Button variant="plain" disabled={busy} onPress={onPublic}
              label={published ? 'Stop public recruiting' : 'Review public listing'} />
          ) : null}
        </>
      )}
    </InsetWell>
  );
}
