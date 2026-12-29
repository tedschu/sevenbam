type PoolEmail = {
  origin: string;
  settingsUrl: string;
  greeting: string;
  league: string;
  message: string;
  sessionId: string | null;
  event?: 'posted' | 'claimed' | 'filled' | 'reopened' | 'closed' | null;
  seats?: number | null;
  claims?: { name: string; table: number }[] | null;
  releases?: { name: string; table: number | null }[] | null;
  remaining?: number | null;
  day: string;
  when: string;
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function renderPoolEmail(data: PoolEmail) {
  const url = new URL('/leagues', data.origin);
  if (data.sessionId) url.searchParams.set('poolSession', data.sessionId);
  const logo = new URL('/icon-192.png', data.origin);
  const seats = data.seats ?? 0;
  const opening = data.sessionId && seats > 0;
  const confirmed = /^Your seat at Table \d+ is confirmed\.$/.test(data.message);
  const claimant = /^(.+) claimed a seat at Table \d+\.$/.exec(data.message)?.[1].trim();
  const releasedBy = /^(.+) released a seat at Table \d+\./.exec(data.message)?.[1].trim();
  const receipt = /^You released your seat at Table (\d+)\.$/.exec(data.message)?.[1];
  let title = 'Substitute update';
  if (opening) {
    if (data.event === 'claimed' || data.event === 'closed') {
      title = seats === 1 ? 'Only 1 seat left!' : `${seats} seats are still available!`;
    } else if (data.event === 'reopened') {
      title = seats === 1 ? '1 seat just opened up!' : `${seats} seats just opened up!`;
    } else {
      title = seats === 1 ? '1 seat is available!' : `${seats} seats are available!`;
    }
  } else if (data.event === 'filled') title = 'All seats have been filled!';
  else if (data.event === 'closed') title = 'Substitute openings closed';
  else if (receipt) title = 'Your seat has been released.';
  else if (releasedBy) title = `${releasedBy} released a seat!`;
  else if (confirmed) title = "You're confirmed!";
  else if (claimant) title = `${claimant} claimed a seat!`;
  const claims = data.claims ?? [];
  const releases = data.releases ?? [];
  const grouped = claims.length + releases.length > 1;
  if (grouped && releases.length) title = 'Substitute update';
  else if (releases.length) title = `${releases[0].name} released a seat!`;
  else if (grouped) title = `${claims.length} substitutes claimed seats!`;
  else if (claims.length) title = `${claims[0].name} claimed a seat!`;
  const action = opening ? 'Claim an open seat' : 'View meetup';
  let message = data.message;
  if (opening) {
    message = seats === 1
      ? `there’s one open seat for the next ${data.league} meetup. Can you play?`
      : `${data.league} has ${seats} open seats for substitutes. Can you play?`;
  } else if (data.event === 'filled') {
    message = 'thanks for being available! We’ll let you know if another seat opens up.';
  } else if (data.event === 'closed') {
    message = 'the organizer has closed the openings for this meetup.';
  }
  if (confirmed) message = data.message.replace(/^Your /, 'your ');
  if (receipt) message = `we’ve removed you from Table ${receipt} and marked you unavailable for this meetup.`;
  if (claims.length === 1) message = `${claims[0].name} claimed a seat at Table ${claims[0].table}.`;
  if (releases.length === 1) {
    const release = releases[0];
    message = `${release.name} released a seat${release.table == null ? '' : ' at Table ' + release.table}.`;
    if (data.message.endsWith('The seat is back in the substitute pool.')) message += ' The seat is back in the substitute pool.';
  }
  if (grouped) message = releases.length ? 'here’s what changed for your meetup.' : 'here’s who claimed a seat for your meetup.';
  // Zero posts can also mean the organizer closed a released seat.
  const replacements = claims.map(c => c.table);
  const covered = releases.every(release => {
    if (release.table == null) return false;
    const index = replacements.indexOf(release.table);
    if (index < 0) return false;
    replacements.splice(index, 1);
    return true;
  });
  const summary = !grouped || data.remaining == null ? ''
    : data.remaining === 0 ? (covered ? 'All posted seats have been filled!' : 'No seats are currently posted.')
    : data.remaining === 1 ? '1 seat is still available.' : `${data.remaining} seats are still available.`;
  const changes = [
    ...claims.map(c => ({ ...c, label: releases.length ? 'claimed a seat' : '' })),
    ...releases.map(c => ({ ...c, label: 'released a seat' })),
  ];
  const list = changes.map(c => [c.name, c.label, c.table == null ? '' : '— Table ' + c.table].filter(Boolean).join(' '));
  const hint = opening ? 'Choose a seat in Seven Bam to confirm your spot.' : '';
  const subject = `${title} · ${data.league} · ${data.day}`;
  const text = [data.greeting, '', message, '', ...(grouped ? [...list, '', summary, ''] : []), data.league, data.when, '',
    `${action}: ${url}`, hint].join('\n').trimEnd();
  const stripe = ['#2FB7A6', '#C7D84A', '#FFD44D', '#FFA35A', '#FF7D72']
    .map(color => `<td width="20%" height="6" bgcolor="${color}" style="font-size:0;line-height:0">&nbsp;</td>`).join('');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f4f5f8;color:#141a2e;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(message)} ${escapeHtml(data.when)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f4f5f8">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:520px;border-radius:20px;overflow:hidden">
<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${stripe}</tr></table></td></tr>
<tr><td align="center" style="padding:28px 6% 32px">
<table role="presentation" cellspacing="0" cellpadding="0"><tr>
<td><img alt="" src="${escapeHtml(logo.href)}" width="60" height="60" style="display:block"></td>
<td style="padding-left:9px;font-size:22px;letter-spacing:1px;font-weight:bold;color:#141a2e">Seven Bam</td>
</tr></table>
<p style="margin:28px 0 9px;color:#127a6e;font-size:12px;letter-spacing:1.8px;font-weight:bold">${opening ? 'SUBSTITUTE OPENING' : 'LEAGUE NEWS'}</p>
<h1 style="margin:0;font-size:30px;line-height:1.18;letter-spacing:-0.8px;overflow-wrap:anywhere">${escapeHtml(title)}</h1>
<p style="margin:16px 0 22px;font-size:17px;line-height:1.5;overflow-wrap:anywhere">${escapeHtml(data.greeting)} ${escapeHtml(message)}</p>
${grouped ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed">
${changes.map(c => `<tr>
<td style="padding:10px 12px;border-bottom:1px solid #e5e8ee;font-size:16px;font-weight:bold;overflow-wrap:anywhere">${escapeHtml(c.name)}${c.label ? `<br><span style="font-size:14px;font-weight:normal;color:#5e6577">${c.label}</span>` : ''}</td>
<td align="right" width="100" style="padding:10px 12px;border-bottom:1px solid #e5e8ee;color:#127a6e;font-size:16px;font-weight:bold">${c.table == null ? '' : 'Table ' + escapeHtml(String(c.table))}</td>
</tr>`).join('')}
</table><p style="font-size:15px;color:#127a6e;margin:16px 0 20px">${summary}</p>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#fff9e5"  style="border-radius:12px">
<tr><td align="center" style="padding:18px 12px;font-size:16px;line-height:1.6;overflow-wrap:anywhere">
<strong>${escapeHtml(data.league)}</strong><br>${escapeHtml(data.when)}
</td></tr></table>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:24px">
<tr><td bgcolor="#127a6e" style="border-radius:12px">
<a href="${escapeHtml(url.href)}" style="display:block;padding:16px 32px;color:#ffffff;text-decoration:none;font-size:17px;font-weight:bold">${action}</a>
</td></tr></table>
${hint ? `<p style="margin:16px 0 0;color:#5e6577;font-size:14px;line-height:1.5">${hint}</p>` : ''}
</td></tr></table>
<p style="margin:20px 0;font-size:13px;color:#5e6577">Seven Bam &nbsp; · &nbsp; <a style="color:#127a6e" href="${escapeHtml(data.settingsUrl)}">Manage email settings</a></p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}
