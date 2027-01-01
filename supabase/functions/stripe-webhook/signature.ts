const ToleranceSeconds = 300;

/**
 * Whether a message really came from Stripe, following
 * https://docs.stripe.com/webhooks#verify-manually
 *
 * `body` must be the exact text received. Only `t` and `v1` are trusted. There
 * can be several `v1` values while a secret is being replaced.
 */
export async function isFromStripe(body: string, header: string | null, secret: string, now = Date.now()) {
  const entries = (header ?? '').split(',').map((entry) => {
    const at = entry.indexOf('=');
    return [entry.slice(0, at).trim(), entry.slice(at + 1).trim()];
  });
  const time = entries.find(([name]) => name === 't')?.[1];
  if (!secret || !time || !/^\d+$/.test(time)) return false;
  if (Math.abs(now / 1000 - Number(time)) > ToleranceSeconds) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const signed = encoder.encode(`${time}.${body}`);
  for (const [name, value] of entries) {
    if (name !== 'v1' || !/^[0-9a-f]{64}$/.test(value)) continue;
    const bytes = Uint8Array.from(value.match(/../g)!, (pair) => parseInt(pair, 16));
    // verify() compares in constant time.
    if (await crypto.subtle.verify('HMAC', key, bytes, signed)) return true;
  }
  return false;
}
