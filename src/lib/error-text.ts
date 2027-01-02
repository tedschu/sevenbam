/** Takes out links, emails, ids, quoted text and long numbers, before anything is sent. */
export function scrub(text: string) {
  return text.slice(0, 2000)
    .replace(/\(reading '([A-Za-z0-9_$]+)'\)/g, '(reading $1)')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '[email]')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '[id]')
    .replace(/"[^"]*"|`[^`]*`/g, '[text]')
    .replace(/(^|[^A-Za-z0-9])'[^']*'/g, '$1[text]')
    .replace(/[0-9]{4,}/g, '[number]')
    .replace(/\s+/g, ' ').trim().slice(0, 200);
}

/**
 * Nothing we can fix: no connection, a request the page itself gave up on, a browser
 * extension, or a layout notice browsers raise on their own.
 */
const Noise = /failed to fetch|load failed|network ?(error|request failed)|aborterror|aborted|timed out|^script error|resizeobserver|extension:\/\//i;

export function problemFrom(cause: unknown) {
  const error = cause as { name?: unknown; message?: unknown } | null | undefined;
  const message = typeof error?.message === 'string' ? error.message : typeof cause === 'string' ? cause : '';
  const name = typeof error?.name === 'string' && error.name !== 'Error' ? `${error.name}: ` : '';
  if (!message || Noise.test(name + message)) return null;
  return scrub(name + message);
}

/**
 * A request our own server could not answer. Refusals are left out: a wrong password,
 * an expired sign-in or a full league is the app working.
 */
export function problemFromResponse(url: string, status: number) {
  const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  // The functions save their own failures. These three mean one never got to run.
  const broken = path.startsWith('/functions/') ? [503, 504, 546].includes(status)
    : status >= 500 || (status === 404 && path.includes('/rpc/'));
  if (!broken || path.includes('/rpc/report_error')) return null;
  return scrub(`${path.replace(/^\/(rest|functions|auth|storage)\/v1\//, '')} answered ${status}`);
}
