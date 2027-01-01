/**
 * Names are typed by members and this goes to people who never signed up, so a name
 * must not be able to carry a link or add lines of its own.
 */
export const plain = (name: string) =>
  name.replace(/\p{C}|\s/gu, ' ').replace(/:\/\//g, ' ').replace(/\.(?=\S)/g, ' ').replace(/ +/g, ' ').trim().slice(0, 60);

export function inviteEmail(league: string, organizer: string | null, email: string, origin: string, invite: string) {
  const name = plain(league) || 'a mahjong league';
  const who = plain(organizer ?? '') || 'The organizer';
  return {
    subject: `You’re invited to ${name} on Seven Bam`,
    text: [
      'Hi,',
      `${who} invited you to join ${name}, a mahjong league on Seven Bam.`,
      `To join, sign in or create an account with this email address (${email}), then open Leagues. Your invite will be waiting.`,
      // Names the invite, so the app can say so if they are signed in with another address.
      `${origin.replace(/\/$/, '')}/leagues?emailInvite=${invite}`,
      'This is the only email you’ll get about this invite. If you weren’t expecting it, you can ignore it.',
    ].join('\n\n'),
  };
}
