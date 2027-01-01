const StripeVersion = '2026-12-16.endive';

/** With an account the call acts on that organizer's account, otherwise on Seven Bam's own. */
export async function stripe<T>(key: string, path: string, account?: string, method = 'GET') {
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': StripeVersion,
      ...(account ? { 'Stripe-Account': account } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(`Stripe ${response.status} ${failure?.error?.code} ${response.headers.get('request-id')}`);
  }
  return (await response.json()) as T;
}
