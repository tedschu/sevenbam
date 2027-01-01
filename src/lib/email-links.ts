/** Gmail in the browser, or whatever the computer opens for a mail link. */
export type EmailApp = 'gmail' | 'device';
export type EmailMessage = { to?: string; bcc?: string[]; subject?: string; body?: string };

/**
 * Encoded by hand rather than through `URLSearchParams`, which spells a space `+`.
 * Several mail apps print that as it stands.
 */
const query = (parts: [string, string | undefined][]) =>
  parts.filter((part): part is [string, string] => !!part[1]).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');

export function emailUrl(app: EmailApp, { to, bcc, subject, body }: EmailMessage) {
  const hidden = bcc?.join(',');
  if (app === 'gmail') {
    return `https://mail.google.com/mail/?${query([['view', 'cm'], ['fs', '1'], ['to', to], ['bcc', hidden], ['su', subject], ['body', body]])}`;
  }
  const rest = query([['bcc', hidden], ['subject', subject], ['body', body]]);
  return `mailto:${to ?? ''}${rest ? `?${rest}` : ''}`;
}
