import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AutomaticReminders } from '@/components/automatic-reminders';
import { TextLink } from '@/components/kit/controls';
import { Icon } from '@/components/kit/icons';
import { Card, CardLine, CardRow, PageSection } from '@/components/kit/layout';
import { useDuesSetup } from '@/components/season-dues';
import { colors, fonts, text } from '@/constants/design';
import type { StepState } from '@/lib/league-overview';

const muted = [text.meta, { color: colors.inkMuted }];
const marks: Record<StepState, string> = { done: colors.mint, now: colors.yellow, next: colors.track };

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

/** Dues and reminders, for a league that is still being set up. */
export function OptionalSetup({ leagueId, onOpenDues }: { leagueId: string; onOpenDues: () => void }) {
  const dues = useDuesSetup(leagueId);
  const [reminders, setReminders] = useState(false);
  return (
    <>
      <PageSection title="Optional" subtitle="Set these up any time" />
      <Card gap={8}>
        {dues ? (
          <>
            <CardRow title="Season dues" detail="Collect a fee by card before play starts">
              <TextLink label={dues.status === 'not_started' ? 'Set up' : 'Open'} onPress={onOpenDues} />
            </CardRow>
            <CardLine />
          </>
        ) : null}
        <CardRow title="Player reminders" detail="Email players who haven’t replied">
          <TextLink label={reminders ? 'Hide' : 'Set up'} onPress={() => setReminders(!reminders)} />
        </CardRow>
      </Card>
      {reminders ? <AutomaticReminders leagueId={leagueId} /> : null}
    </>
  );
}

const levels = [
  { name: 'League', detail: 'Your group and its players', edge: colors.teal },
  { name: 'Season', detail: 'A run of meetups with its own standings', edge: colors.lime },
  { name: 'Meetup', detail: 'One date and place', edge: colors.yellow },
  { name: 'Tables', detail: 'Four players each, drawn from who is going', edge: colors.coral },
];

export function HowLeaguesWork() {
  const [open, setOpen] = useState(false);
  return (
    <Card gap={8}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel="How leagues work"
        onPress={() => setOpen(!open)}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 }}>
        <Text style={[text.bodyStrong, { color: colors.ink }]}>How leagues work</Text>
        <Text style={[text.buttonSm, { color: colors.link }]}>{open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {open ? levels.map((level, index) => (
        <View key={level.name} style={{ marginLeft: index * 16, borderWidth: 1, borderColor: colors.track, borderBottomWidth: 4,
          borderBottomColor: level.edge, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 9 }}>
          <Text style={[text.bodyStrong, { color: colors.ink }]}>{level.name}</Text>
          <Text style={muted}>{level.detail}</Text>
        </View>
      )) : null}
    </Card>
  );
}
