import { Text, View } from 'react-native';

import { Choice } from '@/components/choice';
import { colors, text } from '@/constants/design';
import { dollars } from '@/lib/dues-math';
import { type JoiningDues, joiningChoices, type PlayAs } from '@/lib/joining';

/** How would you like to play? Nothing is picked until they pick it. */
export function JoinChoice({ dues, value, onChange, disabled }: {
  dues: JoiningDues; value: PlayAs | null; onChange: (as: PlayAs) => void; disabled?: boolean;
}) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="How would you like to play?">
        <Text style={[text.bodyStrong, { color: colors.ink }]}>How would you like to play?</Text>
        {joiningChoices(dues, dollars).map(({ as, label, detail, price }) => (
          <Choice key={as} label={label} detail={detail} note={price} selected={value === as} disabled={disabled} onPress={() => onChange(as)} />
        ))}
      </View>
      <Text style={[text.caption, { color: colors.inkMuted }]}>
        {dues ? 'You can pay after you join. ' : ''}An organizer can change this later. The league’s organizers can see your email address. Other players can’t.
      </Text>
    </View>
  );
}
