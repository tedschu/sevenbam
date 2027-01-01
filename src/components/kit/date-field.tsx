import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { colors, radius, text } from '@/constants/design';
import { dateOfDay } from '@/lib/recurrence';

import { dayKey, MonthCalendar } from './calendar';
import { Icon } from './icons';

/**
 * A date, picked from a month calendar that opens under the field. It opens in
 * place rather than in a sheet because some forms are already inside one.
 */
export function DateField({ label, value, onChange, min, placeholder = 'Choose a date' }: {
  /** Said by screen readers. Draw any visible label beside it. */
  label: string;
  /** YYYY-MM-DD, or empty when nothing is chosen. */
  value: string;
  onChange: (day: string) => void;
  /** YYYY-MM-DD. Earlier days cannot be picked. */
  min?: string;
  placeholder?: string;
}) {
  const chosen = dateOfDay(value);
  const earliest = min ? dateOfDay(min) : null;
  const [month, setMonth] = useState<Date | null>(null);
  const shown = chosen?.toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' });
  return (
    <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${shown ?? 'not chosen'}`}
        accessibilityState={{ expanded: month !== null }}
        onPress={() => setMonth(month ? null : chosen ?? earliest ?? new Date())}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 48,
          backgroundColor: colors.bg, borderWidth: 1, borderColor: month ? colors.link : colors.track,
          borderRadius: radius.inset, paddingHorizontal: 14 }}>
        <Text style={[text.body, { color: shown ? colors.ink : colors.placeholder, flexShrink: 1 }]}>{shown ?? placeholder}</Text>
        <Icon name="calendar" size={18} color={colors.inkMuted} />
      </Pressable>
      {month ? (
        <MonthCalendar bare month={month} onMonthChange={setMonth} selected={chosen} min={earliest}
          onSelectDate={(day) => { onChange(dayKey(day)); setMonth(null); }} />
      ) : null}
    </View>
  );
}
