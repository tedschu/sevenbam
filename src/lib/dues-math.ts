export const MinCents = 500;
export const MaxCents = 50_000;

export const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Blank is null, meaning that place is not offered. Undefined means the text is not a price we allow. */
export function parsePrice(input: string): number | null | undefined {
  const typed = input.trim().replace(/^\$/, '');
  if (!typed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(typed)) return undefined;
  const cents = Math.round(Number(typed) * 100);
  return cents >= MinCents && cents <= MaxCents ? cents : undefined;
}

/** Substitutes can play free: 0 is stored the same way as blank, which charges them nothing. */
export const parseSubstitutePrice = (input: string) =>
  /^\$?0+(\.0{1,2})?$/.test(input.trim()) ? null : parsePrice(input);

/** An estimate for the organizer. Stripe's rate varies a little by card. */
export function feeEstimate(cents: number) {
  const sevenBam = Math.round(cents * 0.05);
  const stripe = Math.round(cents * 0.029) + 30;
  return { sevenBam, stripe, keep: cents - sevenBam - stripe };
}

/** The last moment of a typed day on this device's clock, or null if it is not a real date. */
export function endOfDay(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const at = new Date(year, month - 1, day, 23, 59, 59);
  return at.getMonth() === month - 1 && at.getDate() === day ? at.toISOString() : null;
}

export function dayOf(iso: string) {
  const at = new Date(iso);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

type Prices = {
  is_on: boolean; regular_cents: number | null; early_bird_cents: number | null; early_bird_until: string | null;
  shared_cents: number | null; substitute_cents: number | null;
};

/** "Regular $100, substitute $25", and the early bird line when there is one. */
export function priceLines(prices: Prices | undefined): { title: string; detail?: string } {
  if (!prices?.is_on) return { title: 'No prices yet', detail: 'Set what players pay for this season' };
  const parts = ([['regular', prices.regular_cents], ['shared', prices.shared_cents]] as const)
    .filter(([, cents]) => cents !== null).map(([kind, cents]) => `${kind} ${dollars(cents!)}`);
  parts.push(prices.substitute_cents === null ? 'substitutes free' : `substitute ${dollars(prices.substitute_cents)}`);
  const title = parts.join(', ');
  return {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    detail: prices.early_bird_cents !== null && prices.early_bird_until
      ? `Early bird ${dollars(prices.early_bird_cents)} until ${new Date(prices.early_bird_until).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`
      : undefined,
  };
}
