import type { ReactNode, Ref } from 'react';
import { Pressable, Text, View, type ViewProps } from 'react-native';

import type { PillSpec } from '@/components/kit/cards';
import { Pill } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { DateTile } from '@/components/kit/tiles';
import { colors, text } from '@/constants/design';

/** One meetup in a season's list. Tapping it opens everything about that meetup underneath. */
export function MeetupRow({ ref, onLayout, date, timeZone, edgeColor, title, detail, pills, open, onToggle, children }: {
  ref?: Ref<View>; onLayout?: ViewProps['onLayout'];
  date: Date; timeZone: string | null; edgeColor: string; title: string; detail: string; pills: PillSpec[];
  open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <View ref={ref} collapsable={false} onLayout={onLayout}
      style={{ gap: 14, borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 10, paddingBottom: open ? 10 : 0 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle}
        accessibilityLabel={[title, detail, ...pills.map((pill) => pill.label)].join(', ')}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <DateTile date={date} timeZone={timeZone} edgeColor={edgeColor} />
        <View style={{ flex: 1, gap: 2 }}>
          {pills.map((pill) => <Pill key={pill.label} {...pill} />)}
          <Text style={[text.bodyStrong, { color: colors.ink }]}>{title}</Text>
          <Text style={[text.meta, { color: colors.inkMuted }]}>{detail}</Text>
        </View>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={18} color={colors.inkMuted} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}
