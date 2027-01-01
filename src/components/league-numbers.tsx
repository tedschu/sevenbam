import { View } from 'react-native';

import { StatTile } from '@/components/kit/tiles';
import { colors } from '@/constants/design';

type Count = { value: number; of?: number | null };

/** How a league is doing, for its organizer. Each number opens the part of the page it comes from. */
export function LeagueNumbers({ players, paid, going, onPlayers, onPaid, onGoing }: {
  players: Count;
  /** Left out when nobody owes dues. */
  paid: Count | null;
  /** Left out when no meetup is coming up. */
  going: Count | null;
  onPlayers: () => void;
  onPaid: () => void;
  onGoing: () => void;
}) {
  const tile = (label: string, count: Count, edgeColor: string, onPress: () => void) => (
    <StatTile label={label} value={count.value} detail={count.of ? `of ${count.of}` : undefined} edgeColor={edgeColor} onPress={onPress} />
  );
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {tile(players.value === 1 ? 'Player' : 'Players', players, colors.teal, onPlayers)}
      {paid ? tile('Paid', paid, colors.yellow, onPaid) : null}
      {going ? tile('Going', going, colors.coral, onGoing) : null}
    </View>
  );
}
