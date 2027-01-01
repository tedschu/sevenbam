import { Text, View } from 'react-native';

import { MapLink } from '@/components/match-detail-sheet';
import { colors, text } from '@/constants/design';
import type { LeagueSession } from '@/lib/leagues';
import { canMap, openMap } from '@/lib/maps';

/** The street address under a venue's name, and a way to open it in Google Maps. */
export function MeetupPlace({ meetup }: { meetup: LeagueSession }) {
  // A venue typed by hand has no address, and a search for its name could land anywhere.
  if (!canMap(meetup)) return null;
  return (
    <View style={{ gap: 4, alignItems: 'flex-start' }}>
      <Text selectable style={[text.meta, { color: colors.ink }]}>{meetup.location_detail}</Text>
      <MapLink onPress={() => void openMap(meetup)} />
    </View>
  );
}
