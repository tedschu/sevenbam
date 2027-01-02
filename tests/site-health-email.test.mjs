import { test } from 'node:test';
import assert from 'node:assert/strict';
import { change, changeFrom, siteHealthEmail } from '../supabase/functions/site-health-email/email.ts';
import { longChange, shortChange } from '../src/lib/site-health-math.ts';

const totals = { active: 23, web: 13, both: 10, app: 0, new: 1, new_leagues: 2, held: 0, scored: 0, paid: 500, fee: 25, refunded: 0 };
const health = {
  through: '2027-01-07', now: { 7: totals }, before: { 7: { ...totals, active: 5, new_leagues: 1, paid: 0, fee: 0 } },
  daily: { active: [9, 9, 2, 1, 1, 7, 10, 19, 4] }, accounts: 46, leagues: 6, league_people: 31, next7: 4, next30: 14,
  disputes: 0, stripe_ready: 1, stripe_total: 1, checks: [], errors: [], changes: [{ on: '2027-01-02', note: 'Tables <b>& subs</b>' }],
};

test('the email says changes the way the page does', () => {
  for (const [now, before] of [[24, 17], [3, 4], [5, 0], [0, 0], [3, undefined]]) {
    assert.equal(change(now, before), shortChange(now, before, 'w/w'));
    assert.equal(changeFrom(now, before), longChange(now, before));
  }
});

test('it covers the week, links to the live page and escapes what it is given', () => {
  const mail = siteHealthEmail(health, 'https://app.test');
  assert.equal(mail.subject, 'Seven Bam this week: 23 active');
  assert.match(mail.html, /January 1 to January 7/);
  assert.match(mail.html, /href="https:\/\/app\.test\/site-health"/);
  assert.match(mail.html, /\+360% w\/w/);
  assert.match(mail.text, /Each day: Fri 2, Sat 1, Sun 1, Mon 7, Tue 10, Wed 19, Thu 4/);
  assert.match(mail.html, /No open issues/);
  assert.doesNotMatch(mail.html, /<b>& subs/);
});

test('open issues are listed, dismissed ones are not', () => {
  const check = { key: 'emails', count: 101, oldest: '2026-09-03T18:00:00Z', dismissed: false };
  const mail = siteHealthEmail({ ...health, checks: [check, { ...check, key: 'jobs', dismissed: true }] }, 'https://app.test');
  assert.equal(mail.subject, 'Seven Bam this week: 23 active, 1 to check');
  assert.match(mail.text, /Meetup emails: 101 unsent \(Oldest: Sep 3\)/);
  assert.doesNotMatch(mail.html, /Background jobs|No open issues/);
});

test('broken things are listed until the warning is dismissed', () => {
  const errors = [{ source: 'Web', place: 'My Leagues', problem: 'TypeError: x is <undefined>', version: '1.1.0', times: 3, last: '2027-01-07T18:00:00Z' }];
  const check = { key: 'errors', count: 1, oldest: '2027-01-06T18:00:00Z', dismissed: false };
  const mail = siteHealthEmail({ ...health, errors, checks: [check] }, 'https://app.test');
  assert.match(mail.text, /App errors: 1 to fix \(Since Jan 6\)\n- My Leagues \(Web\), 3 times: TypeError/);
  assert.match(mail.html, /x is &lt;undefined&gt;/);
  assert.doesNotMatch(siteHealthEmail({ ...health, errors, checks: [{ ...check, dismissed: true }] }, 'https://app.test').text, /TypeError/);
});
