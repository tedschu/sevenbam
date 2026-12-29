/** Only carry the invitation when it could not be saved before leaving for Google. */
export function inviteRedirect(href: string) {
  const url = new URL(href);
  const token = url.searchParams.get('invite');
  if (!token) return url.origin;
  const target = new URL('/leagues', url.origin);
  target.searchParams.set('invite', token);
  return target.href;
}
