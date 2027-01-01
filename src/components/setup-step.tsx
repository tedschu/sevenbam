import type { ReactNode } from 'react';
import { Text, View } from 'react-native';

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
