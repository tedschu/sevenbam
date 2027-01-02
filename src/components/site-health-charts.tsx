import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { TileSurface } from '@/components/kit/tiles';
import { colors, fonts, radius, text } from '@/constants/design';

/** A number with its change underneath, inside the same box. */
export function HealthTile({ value, change, label, edgeColor }: { value: string | number; change: string; label: string; edgeColor: string }) {
  return (
    <View style={{ flex: 1 }} accessible accessibilityLabel={`${label}: ${value}, ${change}`}>
      <TileSurface width="100%" height={88} edgeColor={edgeColor} borderRadius={radius.tileLg}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontFamily: fonts.semibold, fontSize: 24, lineHeight: 30, color: colors.ink }}>{value}</Text>
        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18, color: colors.ink }}>{change}</Text>
        <Text numberOfLines={1} style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 17, color: colors.inkMuted }}>{label}</Text>
      </TileSurface>
    </View>
  );
}

/** Bars over time. The busiest is picked out, and tapping or pointing at another shows its number. */
export function BarChart({ bars, height, one, many, name }: {
  bars: { count: number; label: string }[];
  height: number;
  one: string;
  many: string;
  name: string;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const top = Math.max(1, ...bars.map((bar) => bar.count));
  const busiest = bars.map((bar) => bar.count).lastIndexOf(top);
  const shown = picked ?? busiest;
  const say = (i: number) => `${bars[i].label}, ${bars[i].count} ${bars[i].count === 1 ? one : many}`;
  const line = shown < 0 ? `No ${many} in this period` : `${shown === busiest ? 'Busiest: ' : ''}${say(shown)}`;
  const axis = { ...text.caption, lineHeight: 14, color: colors.inkMuted };

  return (
    <View style={{ gap: 6 }}>
      <Text style={[text.meta, { color: colors.ink }]}>{line}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ width: 20, height, justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <Text style={axis}>{top}</Text>
          <Text style={axis}>0</Text>
        </View>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${name}. ${line}`}
          style={{ flex: 1, height, flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.divider, borderBottomWidth: 1, borderBottomColor: colors.dashed }}>
          {bars.map((bar, i) => (
            <Pressable
              key={bar.label}
              tabIndex={-1}
              onPress={() => setPicked(i)}
              onHoverIn={() => setPicked(i)}
              style={{ flex: 1, height: '100%', justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: bars.length > 31 ? 0.5 : 1 }}>
              <View
                style={{
                  width: '100%',
                  maxWidth: 24,
                  height: `${(bar.count / top) * 100}%`,
                  borderTopLeftRadius: bars.length > 31 ? 1 : 3,
                  borderTopRightRadius: bars.length > 31 ? 1 : 3,
                  backgroundColor: i === shown ? colors.link : colors.teal,
                }}
              />
            </Pressable>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 28 }}>
        <Text style={axis}>{bars[0]?.label.replace('Week of ', '')}</Text>
        <Text style={axis}>Today</Text>
      </View>
    </View>
  );
}

/** A few named amounts side by side, each with its number. */
export function ShareBars({ rows }: { rows: { label: string; count: number }[] }) {
  const most = Math.max(1, ...rows.map((row) => row.count));
  return (
    <View style={{ gap: 10 }}>
      {rows.map((row) => (
        <View key={row.label} accessible accessibilityLabel={`${row.label}: ${row.count}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Text style={[text.meta, { width: 112, color: colors.ink }]}>{row.label}</Text>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: `${(row.count / most) * 82}%`, height: 16, backgroundColor: colors.teal, borderTopRightRadius: 4, borderBottomRightRadius: 4 }} />
            <Text style={[text.meta, { fontFamily: fonts.semibold, color: colors.ink }]}>{row.count}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}
