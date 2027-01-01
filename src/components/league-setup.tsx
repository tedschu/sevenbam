import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AutomaticReminders, useReminderHours } from '@/components/automatic-reminders';
import { TextLink } from '@/components/kit/controls';
import { Card } from '@/components/kit/layout';
import { SeasonDuesPanel, stripeLines, useDuesSetup } from '@/components/season-dues';
import { StepRow } from '@/components/setup-step';
import { colors, text } from '@/constants/design';
import { priceLines } from '@/lib/dues-math';
import type { StepState } from '@/lib/league-overview';
import type { DuesSettings } from '@/lib/season-dues-api';

const muted = [text.meta, { color: colors.inkMuted }];

export type SetupRow = 'name' | 'season' | 'scores' | 'members' | 'dues' | 'reminders' | 'close';
type Shared = {
  leagueId: string;
  /** What each part is set to now. */
  lines: { name: string; season: string; members: string };
  panels: { name: ReactNode; season: ReactNode; members: ReactNode };
  prices?: DuesSettings;
  onOpenDues: () => void;
};
const reminderLine = (hours: number | null) => hours ? `Emailed ${hours} hours before each meetup` : 'Off. Email players before each meetup.';

/** Part one: everything a new league needs, checked off as it gets done. */
export function LeagueChecklist({ leagueId, lines, panels, prices, onOpenDues, steps, season, invite }: Shared & {
  steps: { meetups: StepState; players: StepState };
  /** What to do next, for the two steps that are not finished by naming the league. */
  season: ReactNode; invite: ReactNode;
}) {
  const dues = useDuesSetup(leagueId);
  const [hours, setHours] = useReminderHours(leagueId);
  const [open, setOpen] = useState<SetupRow | null>(null);
  const edit = (row: SetupRow, title: string, label = 'Edit') => (
    <TextLink label={open === row ? 'Close' : label} accessibilityLabel={`${open === row ? 'Close' : label} ${title}`} onPress={() => setOpen(open === row ? null : row)} />
  );
  return (
    <Card gap={0} padding={10} style={{ paddingHorizontal: 16 }}>
      <StepRow state="done" title="Name and who can join" detail={lines.name} action={edit('name', 'name and who can join')}>
        {open === 'name' ? panels.name : null}
      </StepRow>
      <StepRow line state={steps.meetups} number={2} title="Season and meetups" detail={lines.season}
        action={steps.meetups === 'done' ? edit('season', 'season and meetups') : undefined}>
        {steps.meetups !== 'done' ? season : open === 'season' ? panels.season : null}
      </StepRow>
      <StepRow line wide={steps.players === 'done'} state={steps.players} number={3} title="Invite your players"
        detail={steps.players === 'done' ? lines.members : 'Everyone joins as a regular. You can change that later.'}
        action={steps.players === 'done' ? edit('members', 'members') : undefined}>
        {steps.players !== 'done' ? invite : open === 'members' ? panels.members : null}
      </StepRow>
      {dues ? (
        <StepRow line state={dues.status === 'ready' ? 'done' : 'optional'} title="Season dues"
          detail={dues.status === 'not_started' ? 'Optional. Collect a fee by card.' : prices?.is_on ? priceLines(prices).title : stripeLines[dues.status]}
          action={<TextLink label={dues.status === 'not_started' ? 'Set up' : 'Open'} accessibilityLabel="Set up season dues" onPress={onOpenDues} />} />
      ) : null}
      <StepRow line state={hours ? 'done' : 'optional'} title="Player reminders"
        detail={hours ? reminderLine(hours) : 'Optional. Email players before each meetup.'} action={edit('reminders', 'player reminders', hours ? 'Edit' : 'Set up')}>
        {open === 'reminders' ? <AutomaticReminders leagueId={leagueId} onSaved={setHours} /> : null}
      </StepRow>
    </Card>
  );
}

/** Part two: the same things folded into one line, because running meetups matters more by now. */
export function LeagueSetupCard({ leagueId, lines, panels, prices, onOpenDues, close, scores, open, onOpen, row, onRow }: Shared & {
  /** Whether substitute scores count, once there is a season to ask about. */
  scores: { line: string; panel: ReactNode } | null;
  close: ReactNode; open: boolean; onOpen: (open: boolean) => void; row: SetupRow | null; onRow: (row: SetupRow | null) => void;
}) {
  const dues = useDuesSetup(leagueId);
  const [hours, setHours] = useReminderHours(leagueId);
  const fold = (key: SetupRow, title: string, detail: string, body: ReactNode, state: StepState | 'optional' = 'done') => (
    <StepRow line wide={key === 'members'} state={state} title={title} detail={detail} open={row === key} onToggle={() => onRow(row === key ? null : key)}>
      {row === key ? body : null}
    </StepRow>
  );
  return (
    <Card gap={0} padding={10} style={{ paddingHorizontal: 16 }}>
      <StepRow big state="done" title="League setup" detail="All done. Open it to change anything." open={open} onToggle={() => onOpen(!open)} />
      {open ? <>
        {fold('name', 'Name and who can join', lines.name, panels.name)}
        {fold('season', 'Season', lines.season, panels.season)}
        {scores ? fold('scores', 'Substitute scores', scores.line, scores.panel) : null}
        {fold('members', 'Members', lines.members, panels.members)}
        {dues ? fold('dues', 'Season dues', prices?.is_on ? priceLines(prices).title : stripeLines[dues.status],
          <SeasonDuesPanel leagueId={leagueId} setup={dues} settings={prices} onOpen={onOpenDues} />, dues.status === 'ready' && prices?.is_on ? 'done' : 'optional') : null}
        {fold('reminders', 'Player reminders', reminderLine(hours), <AutomaticReminders leagueId={leagueId} onSaved={setHours} />, hours ? 'done' : 'optional')}
        <View style={{ gap: 12, borderTopWidth: 1, borderTopColor: colors.divider, paddingVertical: 14 }}>
          <TextLink label={row === 'close' ? 'Keep this league' : 'Archive or delete this league'} onPress={() => onRow(row === 'close' ? null : 'close')} style={{ alignSelf: 'flex-start' }} />
          {row === 'close' ? close : null}
        </View>
      </> : null}
    </Card>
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
