// The Friday email: the same totals as the Site health page, as one HTML page.
// Tables and inline styles only, so mail apps show it as drawn.

type Totals = Record<
  'active' | 'web' | 'both' | 'app' | 'new' | 'new_leagues' | 'held' | 'scored' | 'paid' | 'fee' | 'refunded', number>;
export type Health = {
  through: string;
  now: { '7': Totals };
  before: { '7'?: Totals };
  daily: { active: number[] };
  accounts: number;
  leagues: number;
  league_people: number;
  next7: number;
  next30: number;
  disputes: number;
  stripe_ready: number;
  stripe_total: number;
  checks: { key: string; count: number; oldest: string | null; dismissed: boolean }[];
  errors: { source: string; place: string; problem: string; times: number }[];
  changes: { on: string; note: string }[];
};

const Ink = '#141a2e';
const Muted = '#5e6577';
const Link = '#127a6e';
const Warn = '#a8322a';
const Font = 'font-family:Poppins,Arial,Helvetica,sans-serif;';

const escapeHtml = (value: string | number) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const percent = (now: number, before: number) =>
  `${now > before ? '+' : '-'}${Math.round((Math.abs(now - before) / before) * 100)}%`;

/** The same wording as the page's stat boxes. */
export function change(now: number, before: number | undefined) {
  if (before === undefined) return 'Too early';
  if (now === before) return 'No change';
  return before === 0 ? 'New' : `${percent(now, before)} w/w`;
}
/** The same wording as the page's rows. */
export function changeFrom(now: number, before: number | undefined) {
  if (before === undefined) return 'Too early to compare';
  if (now === before) return 'No change';
  return before === 0 ? 'Up from 0' : `${percent(now, before)} from ${before}`;
}

function day(date: string, add: number, options: Intl.DateTimeFormatOptions) {
  const [year, month, d] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, d + add)).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

/** Fixed wording for each check. Only the numbers change. */
const Checks: Record<string, [title: string, state: string]> = {
  emails: ['Meetup emails', 'unsent'],
  jobs: ['Background jobs', 'failing'],
  disputes: ['Payment disputes', 'open'],
  stripe: ['Stripe accounts', 'not ready'],
  weekly: ['Friday email', 'not sent'],
  errors: ['App errors', 'to fix'],
};

export function siteHealthEmail(health: Health, origin: string) {
  const now = health.now['7'];
  const before = health.before['7'];
  const long = { month: 'long', day: 'numeric' } as const;
  const dates = `${day(health.through, -6, long)} to ${day(health.through, 0, long)}`;
  const page = new URL('/site-health', origin).href;
  const open = health.checks.filter((check) => !check.dismissed).map((check) => {
    const [title, state] = Checks[check.key] ?? [check.key, 'open'];
    const oldest = check.oldest ? new Date(check.oldest).toLocaleDateString('en-US',
      { month: 'short', day: 'numeric', timeZone: 'America/Chicago' }) : null;
    return { key: check.key, title, value: `${check.count} ${state}`, since: oldest ? `${check.key === 'jobs' || check.key === 'errors' ? 'Since' : 'Oldest:'} ${oldest}` : '' };
  });
  // Only while the warning is open, so dismissing it hides the list too.
  const errors = open.some((check) => check.key === 'errors') ? health.errors : [];
  const errorLine = (error: Health['errors'][number]) => `${error.place} (${error.source}), ${error.times === 1 ? 'once' : `${error.times} times`}`;
  const days = health.daily.active.slice(-7);
  const names = days.map((_, i) => day(health.through, i - days.length + 1, { weekday: 'short' }));
  const compared = (label: string, key: keyof Totals) =>
    ({ label, value: now[key], note: changeFrom(now[key], before?.[key]) });
  const leagues = [
    compared('New leagues this week', 'new_leagues'),
    compared('Meetups held this week', 'held'),
    compared('Tables scored this week', 'scored'),
    { label: 'Leagues', value: health.leagues, note: '' },
    { label: 'People in a league', value: health.league_people, note: '' },
    { label: 'Meetups in the next 7 days', value: health.next7, note: '' },
    { label: 'Meetups in the next 30 days', value: health.next30, note: '' },
  ];
  const where = [
    { label: 'Web only', value: now.web }, { label: 'Web and iPhone', value: now.both }, { label: 'iPhone only', value: now.app },
  ];
  const stripe = `${health.stripe_ready} of ${health.stripe_total}`;
  const meaning = 'Different people who were signed in and used the site or the iPhone app. Each person counts once. Visitors who don’t sign in aren’t counted.';

  const subject = `Seven Bam this week: ${now.active} active${open.length ? `, ${open.length} to check` : ''}`;

  const text = [
    `Seven Bam this week, ${dates}`, `Open the live page: ${page}`, '',
    'NEEDS ATTENTION', ...(open.length ? open.map((c) => `${c.title}: ${c.value}${c.since ? ` (${c.since})` : ''}`) : ['No open issues']),
    ...errors.map((error) => `- ${errorLine(error)}: ${error.problem}`),
    `Open payment disputes: ${health.disputes}`, `Stripe accounts ready: ${stripe}`, '',
    'PEOPLE', `Active people: ${now.active} (${change(now.active, before?.active)})`, `New accounts: ${now.new} (${change(now.new, before?.new)})`,
    `Accounts: ${health.accounts}`, `Each day: ${days.map((n, i) => `${names[i]} ${n}`).join(', ')}`,
    ...where.map((r) => `${r.label}: ${r.value}`), meaning, '',
    'LEAGUES', ...leagues.map((r) => `${r.label}: ${r.value}${r.note ? ` (${r.note})` : ''}`), '',
    'MONEY', `Dues paid: ${money(now.paid)} (${change(now.paid, before?.paid)})`, `Our 5%: ${money(now.fee)} (${change(now.fee, before?.fee)})`,
    `Refunded: ${money(now.refunded)} (${change(now.refunded, before?.refunded)})`, '',
    'RECENT APP CHANGES', ...health.changes.map((c) => `${day(c.on, 0, { month: 'short', day: 'numeric' })}: ${c.note}`),
  ].join('\n');

  const small = (value: string, margin: string) =>
    `<p style="${Font}margin:${margin};font-size:13px;line-height:1.5;color:${Muted}">${escapeHtml(value)}</p>`;
  const sub = (value: string) =>
    `<p style="${Font}margin:16px 0 8px;font-size:15px;font-weight:600;color:${Ink}">${value}</p>`;
  const table = (rows: string[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows.join('')}</table>`;
  const row = (label: string, value: string | number, note = '', warn = false) => {
    const line = `${Font}padding:9px 0;border-bottom:1px solid #eef0f4;color:${warn ? Warn : Ink};`;
    return `<tr><td style="${line}font-size:15px;${warn ? 'font-weight:600' : ''}">${escapeHtml(label)}${note
      ? `<br><span style="font-size:13px;font-weight:400;color:${Muted}">${escapeHtml(note)}</span>` : ''}</td>`
      + `<td align="right" style="${line}font-size:16px;font-weight:600;white-space:nowrap">${escapeHtml(value)}</td></tr>`;
  };
  const box = (title: string, ...parts: string[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="border-radius:20px;margin:0 0 16px"><tr><td style="padding:20px">`
    + `<h2 style="${Font}margin:0 0 12px;font-size:18px;line-height:1.3;font-weight:600;color:${Ink}">${title}</h2>${parts.join('')}</td></tr></table>`;
  const cell = (value: string | number, note: string, label: string, edge: string, share: number) =>
    `<td width="${share}%" align="center" bgcolor="#fffbef" style="${Font}border:1px solid #f0e6c9;border-bottom:6px solid ${edge};border-radius:14px;padding:12px 4px">`
    + `<div style="font-size:24px;line-height:1.2;font-weight:600;color:${Ink}">${value}</div>`
    + `<div style="font-size:14px;font-weight:600;color:${Ink}">${note}</div><div style="font-size:13px;color:${Muted}">${label}</div></td>`;
  const cells = (...list: string[]) =>
    `<table role="presentation" width="100%" cellspacing="6" cellpadding="0" style="border-collapse:separate"><tr>${list.join('')}</tr></table>`;
  const top = Math.max(1, ...days);
  const bars = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${days.map((n) =>
    `<td align="center" valign="bottom" height="120" style="${Font}height:120px;font-size:13px;font-weight:600;color:${Ink};border-bottom:1px solid #d5d9e2">${n}`
    + `<div style="width:24px;height:${Math.round((n / top) * 92)}px;margin:4px auto 0;background:#2fb7a6;border-radius:4px 4px 0 0;font-size:0;line-height:0"></div></td>`).join('')}</tr><tr>${names.map((name) =>
    `<td align="center" style="${Font}font-size:13px;color:${Muted};padding-top:6px">${name}</td>`).join('')}</tr></table>`;
  const ribbon = ['#2FB7A6', '#C7D84A', '#FFD44D', '#FFA35A', '#FF7D72']
    .map((color) => `<td width="20%" height="8" bgcolor="${color}" style="font-size:0;line-height:0">&nbsp;</td>`).join('');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f4f5f8">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>${ribbon}</tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f5f8"><tr><td align="center" style="padding:24px 12px 32px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px"><tr><td align="left">
<h1 style="${Font}margin:0;font-size:26px;line-height:1.2;font-weight:600;color:${Ink}">Seven Bam this week</h1>
${small(dates, '4px 0 16px')}
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 20px"><tr><td bgcolor="${Link}" style="border-radius:999px">
<a href="${escapeHtml(page)}" style="${Font}display:block;padding:13px 22px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none">Open the live page</a></td></tr></table>
${box('Needs attention', table([
    ...(open.length ? open.map((c) => row(c.title, c.value, c.since, true)) : [row('No open issues', '')]),
    ...errors.map((error) => row(errorLine(error), '', error.problem)),
    row('Open payment disputes', health.disputes), row('Stripe accounts ready', stripe)]))}
${box('People', cells(cell(now.active, change(now.active, before?.active), 'Active people', '#2fb7a6', 50),
    cell(now.new, change(now.new, before?.new), 'New accounts', '#ffd44d', 50)),
  small(`${health.accounts} people have an account. w/w compares with the week before.`, '10px 0 0'),
  sub('Active people each day'), bars, sub('Where they use it'), table(where.map((r) => row(r.label, r.value))), small(meaning, '12px 0 0'))}
${box('Leagues', table(leagues.map((r) => row(r.label, r.value, r.note))))}
${box('Money', cells(cell(money(now.paid), change(now.paid, before?.paid), 'Dues paid', '#2fb7a6', 33),
    cell(money(now.fee), change(now.fee, before?.fee), 'Our 5%', '#ffd44d', 33),
    cell(money(now.refunded), change(now.refunded, before?.refunded), 'Refunded', '#ff7d72', 33)))}
${box('Recent app changes', table(health.changes.map((c) =>
    `<tr><td width="56" valign="top" style="${Font}font-size:14px;color:${Muted};padding:7px 0">${day(c.on, 0, { month: 'short', day: 'numeric' })}</td>`
    + `<td style="${Font}font-size:15px;line-height:1.4;color:${Ink};padding:7px 0">${escapeHtml(c.note)}</td></tr>`)))}
${small('Sent every Friday morning to the people who run Seven Bam.', '0')}
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
