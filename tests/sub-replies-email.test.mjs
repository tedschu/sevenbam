import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSubRepliesEmail } from '../supabase/functions/notify-dropouts/sub-replies-email.ts';

const near = { league: 'Clover Club', sessionId: 'abc', day: 'Thursday, January 7', when: 'Thursday, January 7 at 7:00 PM CST', seats: 1, available: ['June Park', 'Lena Ortiz'], gone: [] };
const render = (meetups) => renderSubRepliesEmail({ origin: 'https://example.test', settingsUrl: 'https://example.test/profile', greeting: 'Hi Pat,', meetups });

test('one meetup names the subs, the empty seat and a link to choose', () => {
  const mail = render([near]);
  assert.equal(mail.subject, '2 subs can play Thursday, January 7 · Clover Club');
  assert.match(mail.text, /1 empty seat\nAvailable: June Park, Lena Ortiz/);
  assert.ok(mail.text.includes('https://example.test/leagues?poolSession=abc'));
  assert.doesNotMatch(mail.text, /No longer available/);
});

test('several meetups share one email, each with its own link', () => {
  const mail = render([near, { ...near, league: 'Dragons', sessionId: 'def', seats: 3, available: ['Ruth Kim'], gone: ['Gail Price'] }]);
  assert.equal(mail.subject, 'Subs are available for 2 meetups');
  assert.match(mail.text, /3 empty seats\nAvailable: Ruth Kim\nNo longer available: Gail Price/);
  for (const id of ['abc', 'def']) assert.ok(mail.html.includes('poolSession=' + id));
});

test('names are escaped in the html', () => {
  const mail = render([{ ...near, available: ['<b>Bo</b>'] }]);
  assert.ok(mail.html.includes('&lt;b&gt;Bo&lt;/b&gt;'));
  assert.ok(!mail.html.includes('<b>Bo</b>'));
});
