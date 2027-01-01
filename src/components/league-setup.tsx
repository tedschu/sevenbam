import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AutomaticReminders } from '@/components/automatic-reminders';
import { TextLink } from '@/components/kit/controls';
import { Card, CardLine, CardRow, PageSection } from '@/components/kit/layout';
import { stripeLines, useDuesSetup } from '@/components/season-dues';
import { DoneMark } from '@/components/setup-step';
import { colors, text } from '@/constants/design';

const muted = [text.meta, { color: colors.inkMuted }];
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
            <CardRow title="Season dues" detail={dues.status === 'not_started' ? 'Collect a fee by card before play starts' : stripeLines[dues.status]}>
              {dues.status === 'ready' ? <DoneMark label="Stripe is connected" /> : null}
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
