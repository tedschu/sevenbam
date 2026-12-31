export type ReminderRole = 'regular' | 'substitute' | 'shared';

export function availabilityEmail(league: string, day: string, when: string, greeting: string,
  origin: string, role: ReminderRole = 'regular') {
  const copy = {
    regular: {
      subject: `Can you play on ${day}?`,
      detail: 'You’re included in the table draw by default. Please confirm or decline so your organizer can plan seats.',
      action: 'Tap “Confirm going” or “Can’t make it”.',
    },
    substitute: {
      subject: `Can you sub on ${day}?`,
      detail: 'Let your organizer know if you could fill an opening. Marking yourself available doesn’t reserve a seat.',
      action: 'In Substitute pool, tap “Available to sub” or “Unavailable”.',
    },
    shared: {
      subject: `Who’s playing on ${day}?`,
      detail: 'Please check with your partner and confirm who will use your shared seat. One reply covers both of you.',
      action: 'Choose the player under Shared registration, even if the schedule is right. You can also choose “Neither playing” or request a second seat with “Both playing”.',
    },
  }[role];
  return {
    subject: `${copy.subject} · ${league}`,
    text: [
      greeting,
      `${league} meets on ${when}.`,
      copy.detail,
      `Open Leagues, choose ${league}, and find the meetup. ${copy.action}`,
      origin.replace(/\/$/, '') + '/leagues',
      'Thanks for helping us plan league night!',
    ].join('\n\n'),
  };
}
