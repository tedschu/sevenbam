/** Splits the invite an email names from the address it was opened at. Anything that is not an id is dropped. */
export function splitEmailInvite(href: string): { invite: string | null; rest: string } {
  const url = new URL(href);
  const invite = url.searchParams.get('emailInvite');
  url.searchParams.delete('emailInvite');
  return { invite: invite && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(invite) ? invite : null, rest: url.href };
}
