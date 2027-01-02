export type Range = '7' | '30' | '90' | 'all';
export type Totals = Record<
  'active' | 'web' | 'both' | 'app' | 'new' | 'new_leagues' | 'held' | 'scored' | 'paid' | 'fee' | 'refunded', number>;
export type SiteCheck = { key: 'emails' | 'jobs' | 'disputes' | 'stripe' | 'weekly' | 'errors'; count: number; oldest: string | null; dismissed: boolean };
/** Something broken, with nothing in it about who it happened to. */
export type SiteError = { source: string; place: string; problem: string; version: string; times: number; last: string };
export type SiteHealth = {
  /** The first day anybody joined, as 2026-08-10. Every chart starts here. */
  start: string;
  now: Record<Range, Totals>;
  /** The same number of days before. Missing until the app has been open that long. */
  before: Partial<Record<Range, Totals>>;
  daily: { active: number[]; new: number[] };
  weekly_active: number[];
  today: number;
  yesterday_by_now: number;
  accounts: number;
  leagues: number;
  league_people: number;
  next7: number;
  next30: number;
  disputes: number;
  stripe_ready: number;
  stripe_total: number;
  checks: SiteCheck[];
  /** The latest five. */
  errors: SiteError[];
  changes: { on: string; note: string }[];
};

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

const percent = (now: number, before: number) =>
  `${now > before ? '+' : '-'}${Math.round((Math.abs(now - before) / before) * 100)}%`;

/** For a stat box: "+41% m/m". */
export function shortChange(now: number, before: number | undefined, per: string) {
  if (before === undefined) return 'Too early';
  if (now === before) return 'No change';
  return before === 0 ? 'New' : `${percent(now, before)} ${per}`;
}

/** For a row, with the earlier number: "+41% from 17". */
export function longChange(now: number, before: number | undefined) {
  if (before === undefined) return 'Too early to compare';
  if (now === before) return 'No change';
  return before === 0 ? 'Up from 0' : `${percent(now, before)} from ${before}`;
}

/** "Jan 2", for a plain date with no time or zone in it. */
export function dayLabel(date: string, add = 0) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + add))
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The bars for one chart. Weeks run from the first day, so a range can open partway through one. */
export function chartBars(health: SiteHealth, series: 'active' | 'new', range: Range, weekly: boolean) {
  const days = health.daily[series];
  const first = range === 'all' ? 0 : Math.max(0, days.length - Number(range));
  if (!weekly) return days.slice(first).map((count, i) => ({ count, label: dayLabel(health.start, first + i) }));
  const week = Math.floor(first / 7);
  // People cannot be added up across days, so the database counts them by week.
  const counts = series === 'active' ? health.weekly_active
    : health.weekly_active.map((_, w) => days.slice(w * 7, w * 7 + 7).reduce((sum, n) => sum + n, 0));
  return counts.slice(week).map((count, i) => ({ count, label: `Week of ${dayLabel(health.start, (week + i) * 7)}` }));
}

/** "3 times, last on Jan 2". */
export function errorTimes(error: SiteError) {
  const last = new Date(error.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${error.times === 1 ? 'Once' : `${error.times} times`}, last on ${last}`;
}

/** Fixed wording for each check. Only the numbers change. */
export function checkText(check: SiteCheck) {
  const oldest = check.oldest
    ? ` ${check.key === 'jobs' || check.key === 'errors' ? 'Since' : 'Oldest:'} ${new Date(check.oldest).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.` : '';
  return {
    emails: { title: 'Meetup emails', detail: `${check.count} unsent.${oldest}` },
    jobs: { title: 'Background jobs', detail: `${check.count} failing.${oldest}` },
    disputes: { title: 'Payment disputes', detail: `${check.count} open.${oldest}` },
    stripe: { title: 'Stripe accounts', detail: `${check.count} not ready.` },
    errors: { title: 'App errors', detail: `${check.count} ${check.count === 1 ? 'needs' : 'need'} fixing.${oldest}` },
    weekly: { title: 'Friday email', detail: `${check.count} not sent.` },
  }[check.key];
}
