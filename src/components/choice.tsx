import { Pressable, Text, View } from 'react-native';

import { colors, radius, text } from '@/constants/design';

/** One of a few ways to answer, with a line explaining it. */
export function Choice({ label, detail, note, selected, disabled = false, onPress }: {
  label: string; detail: string; note?: string | null; selected: boolean; disabled?: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} accessibilityLabel={[label, detail, note].filter(Boolean).join('. ')}
      disabled={disabled} onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 8,
        borderWidth: 1, borderColor: selected ? colors.link : colors.dashed, borderRadius: radius.inset }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: selected ? colors.link : colors.inkMuted,
        alignItems: 'center', justifyContent: 'center' }}>
        {selected ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.link }} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[text.bodyStrong, { color: colors.ink }]}>{label}</Text>
        <Text style={[text.meta, { color: colors.inkMuted }]}>{detail}</Text>
        {note ? <Text style={[text.meta, { color: colors.ink }]}>{note}</Text> : null}
      </View>
    </Pressable>
  );
}
