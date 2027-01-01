import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/kit/icons';
import { Card } from '@/components/kit/layout';
import { colors, fonts, text } from '@/constants/design';
import type { StepState } from '@/lib/league-overview';

const muted = [text.meta, { color: colors.inkMuted }];
const marks: Record<StepState, string> = { done: colors.mint, now: colors.yellow, next: colors.track };

/** The check mark for something that is finished. */
export function DoneMark({ label }: { label: string }) {
  return (
    <View accessible accessibilityLabel={label}
      style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="check" size={18} color={colors.ink} strokeWidth={2.4} />
    </View>
  );
}

/** One numbered step. A finished one is a single line with a check mark. */
export function SetupStep({ number, title, detail, state, action, children }: {
  number: number; title: string; detail: string; state: StepState;
  /** Sits on the right, so a finished step can still be changed. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  const done = state === 'done';
  const size = done ? 30 : 36;
  return (
    <Card gap={12} padding={done ? 12 : 16}>
      <View style={{ flexDirection: 'row', alignItems: done ? 'center' : 'flex-start', gap: 14 }}>
        <View accessible accessibilityLabel={done ? `Step ${number}, done` : `Step ${number}`}
          style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: marks[state], alignItems: 'center', justifyContent: 'center' }}>
          {done ? <Icon name="check" size={18} color={colors.ink} strokeWidth={2.4} />
            : <Text style={{ fontFamily: fonts.semibold, fontSize: 16, lineHeight: 20, color: colors.ink }}>{number}</Text>}
        </View>
        <View style={{ flex: 1, gap: done ? 0 : 4 }}>
          <Text accessibilityRole="header" style={[done ? text.bodyStrong : text.sectionTitle, { color: colors.ink }]}>{title}</Text>
          <Text style={muted}>{detail}</Text>
        </View>
        {action}
      </View>
      {children}
    </Card>
  );
}

/** The circle beside a step. Optional ones are empty until they are set up. */
export function StepMark({ state, number }: { state: StepState | 'optional'; number?: number }) {
  const label = state === 'done' ? 'Done' : state === 'optional' ? 'Optional' : `Step ${number}`;
  return (
    <View accessible accessibilityLabel={label}
      style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
        backgroundColor: state === 'optional' ? undefined : marks[state],
        ...(state === 'optional' ? { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.dashed } : null) }}>
      {state === 'done' ? <Icon name="check" size={16} color={colors.ink} strokeWidth={2.6} />
        : state === 'optional' ? null : <Text style={{ fontFamily: fonts.semibold, fontSize: 14, lineHeight: 18, color: colors.ink }}>{number}</Text>}
    </View>
  );
}

/** One step inside a card. Either a link sits on its right, or the whole row opens and closes. */
export function StepRow({ state, number, title, detail, action, open, onToggle, line = false, big = false, wide = false, children }: {
  state: StepState | 'optional'; number?: number; title: string; detail: string;
  action?: ReactNode; open?: boolean; onToggle?: () => void;
  line?: boolean; big?: boolean;
  /** What is inside uses the full width, for lists of people. */
  wide?: boolean;
  children?: ReactNode;
}) {
  const head = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
      <StepMark state={state} number={number} />
      <View style={{ flex: 1 }}>
        <Text accessibilityRole={big ? 'header' : undefined} style={[big ? text.sectionTitle : text.bodyStrong, { color: colors.ink }]}>{title}</Text>
        <Text style={muted}>{detail}</Text>
      </View>
      {onToggle ? <View style={open ? { transform: [{ rotate: '180deg' }] } : undefined}><Icon name="chevronDown" size={18} color={colors.inkMuted} /></View> : action}
    </View>
  );
  return (
    <View style={{ gap: 10, paddingVertical: 10, borderTopWidth: line ? 1 : 0, borderTopColor: colors.divider }}>
      {onToggle ? <Pressable accessibilityRole="button" accessibilityState={{ expanded: !!open }} accessibilityLabel={`${title}. ${detail}`} onPress={onToggle}>{head}</Pressable> : head}
      {children ? <View style={{ gap: 10, paddingLeft: wide ? 0 : 40 }}>{children}</View> : null}
    </View>
  );
}
