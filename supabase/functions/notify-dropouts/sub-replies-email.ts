export type SubMeetup = {
  league: string;
  sessionId: string;
  day: string;
  when: string;
  seats: number;
  available: string[];
  gone: string[];
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const subs = (count: number) => (count === 1 ? '1 sub' : `${count} subs`);
const emptySeats = (count: number) => (count === 1 ? '1 empty seat' : `${count} empty seats`);

/** One email for one meetup that is close, or for every meetup further out. */
export function renderSubRepliesEmail(data: { origin: string; settingsUrl: string; greeting: string; meetups: SubMeetup[] }) {
  const { meetups } = data;
  const only = meetups.length === 1 ? meetups[0] : null;
  const title = only
    ? `${subs(only.available.length)} can play ${only.day}`
    : `Subs are available for ${meetups.length} meetups`;
  const subject = only ? `${title} · ${only.league}` : title;
  const intro = only ? 'you have a seat to fill, and someone who can play.' : 'these meetups have a seat to fill, and someone who can play.';
  const link = (meetup: SubMeetup) => {
    const url = new URL('/leagues', data.origin);
    url.searchParams.set('poolSession', meetup.sessionId);
    return url.href;
  };

  const text = [
    data.greeting, '', intro, '',
    ...meetups.flatMap((m) => [
      m.league, m.when, emptySeats(m.seats),
      `Available: ${m.available.join(', ')}`,
      ...(m.gone.length ? [`No longer available: ${m.gone.join(', ')}`] : []),
      `Choose a sub: ${link(m)}`, '',
    ]),
  ].join('\n').trimEnd();

  const stripe = ['#2FB7A6', '#C7D84A', '#FFD44D', '#FFA35A', '#FF7D72']
    .map((color) => `<td width="20%" height="6" bgcolor="${color}" style="font-size:0;line-height:0">&nbsp;</td>`).join('');
  const cards = meetups.map((m) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fff9e5" style="border-radius:12px;margin:0 0 16px">
<tr><td align="center" style="padding:18px 14px;font-size:16px;line-height:1.6;overflow-wrap:anywhere">
<strong>${escapeHtml(m.league)}</strong><br>${escapeHtml(m.when)}<br>${emptySeats(m.seats)}
<p style="margin:12px 0 0"><strong>Available:</strong> ${escapeHtml(m.available.join(', '))}</p>
${m.gone.length ? `<p style="margin:4px 0 0;font-size:14px;color:#5e6577">No longer available: ${escapeHtml(m.gone.join(', '))}</p>` : ''}
<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:16px"><tr><td bgcolor="#127a6e" style="border-radius:12px">
<a href="${escapeHtml(link(m))}" style="display:block;padding:14px 28px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold">Choose a sub</a>
</td></tr></table>
</td></tr></table>`).join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f4f5f8;color:#141a2e;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f5f8">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:520px;border-radius:20px;overflow:hidden">
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${stripe}</tr></table></td></tr>
<tr><td align="center" style="padding:28px 6% 20px">
<table role="presentation" cellspacing="0" cellpadding="0"><tr>
<td><img alt="" src="${escapeHtml(new URL('/icon-192.png', data.origin).href)}" width="60" height="60" style="display:block"></td>
<td style="padding-left:9px;font-size:22px;letter-spacing:1px;font-weight:bold;color:#141a2e">Seven Bam</td>
</tr></table>
<h1 style="margin:28px 0 0;font-size:28px;line-height:1.2;letter-spacing:-0.6px;overflow-wrap:anywhere">${escapeHtml(title)}</h1>
<p style="margin:14px 0 22px;font-size:17px;line-height:1.5;overflow-wrap:anywhere">${escapeHtml(data.greeting)} ${intro}</p>
${cards}
</td></tr></table>
<p style="margin:20px 0;font-size:13px;color:#5e6577">Seven Bam &nbsp; · &nbsp; <a style="color:#127a6e" href="${escapeHtml(data.settingsUrl)}">Manage email settings</a></p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}
