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
