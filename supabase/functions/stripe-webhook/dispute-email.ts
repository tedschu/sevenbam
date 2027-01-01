import { plain } from '../invite-player/email.ts';

type Disputed = { player_name: string | null; league_id: string; league_name: string; amount_cents: number };

/** Stripe's deadline falls late in the day, so the date is read on a US clock. */
const dayOf = (seconds: number) => new Date(seconds * 1000)
  .toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });

export function disputeEmail(paid: Disputed, dueBy: number | null, origin: string) {
  const who = plain(paid.player_name ?? '') || 'A player';
  const league = plain(paid.league_name) || 'your league';
  const amount = `$${(paid.amount_cents / 100).toFixed(2).replace(/\.00$/, '')}`;
  return {
    subject: `${who}’s ${amount} dues payment was disputed`,
    text: [
      'Hi,',
      `${who}’s bank has disputed the ${amount} card payment for ${league} dues. Stripe holds the money back while the bank decides.`,
      dueBy
        ? `Please answer in Stripe by ${dayOf(dueBy)}. If nobody answers, the money goes back to the cardholder.`
        : 'Please answer in Stripe soon. If nobody answers, the money goes back to the cardholder.',
      `It can be a simple mistake, so check with ${who === 'A player' ? 'them' : who} first. Then, in Stripe, either:`,
      '- Respond, if they owed the dues. Include anything that shows they joined, such as messages or attendance.\n- Accept, if they are right. That returns their money and can’t be undone.',
      `To get there, open Season dues and tap Open Stripe:\n${origin.replace(/\/$/, '')}/leagues?dues=${paid.league_id}`,
      'They can still play in the meantime. This is the only email Seven Bam will send about this payment’s dispute.',
    ].join('\n\n'),
  };
}
