import { Text } from 'react-native';

import { Button } from '@/components/kit/controls';
import { InsetWell } from '@/components/kit/layout';
import { colors, text } from '@/constants/design';
import type { UnpaidPlayer } from '@/lib/pay-dues';

const strong = [text.bodyStrong, { color: colors.ink }];
const small = [text.meta, { color: colors.ink }];

/** On a meetup: who is left out for owing dues, and what to do about it. */
export function UnpaidNote({ unpaid, userId, organizer, drawn, onOpenDues, onPayDues }: {
  unpaid: UnpaidPlayer[];
  userId: string;
  organizer: boolean;
  drawn: boolean;
  onOpenDues: () => void;
  onPayDues: () => void;
}) {
  const mine = unpaid.some((player) => player.profile_id === userId);
  const names = unpaid.filter((player) => player.would_play).map((player) => player.name ?? 'Unnamed member');
  return (
    <>
      {mine ? (
        <InsetWell style={{ gap: 8 }}>
          <Text style={strong}>Pay your dues to play</Text>
          <Text style={small}>
            You can’t be drawn into a table or claim a seat until your season dues are paid.
            {drawn ? ' If you already have a seat, you keep it unless the tables are drawn again.' : ''}
          </Text>
          <Button label="Pay dues" size="sm" onPress={onPayDues} />
        </InsetWell>
      ) : null}
      {organizer && names.length ? (
        <InsetWell style={{ gap: 8 }}>
          <Text style={strong}>Not paid, so not in the draw ({names.length})</Text>
          <Text style={small}>{names.join(', ')}</Text>
          <Text style={small}>If they paid you directly, mark them as paid in Season dues.</Text>
          <Button label="Open season dues" size="sm" variant="soft" onPress={onOpenDues} />
        </InsetWell>
      ) : null}
    </>
  );
}
