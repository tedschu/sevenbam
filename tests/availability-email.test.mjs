import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availabilityEmail } from '../supabase/functions/notify-dropouts/availability-email.ts';

test('availability email gives the league, local time, RSVP actions and a league link', () => {
  const mail = availabilityEmail('Clover Club', 'Thursday', 'Thursday at 7 PM CST', 'Hi Pat,', 'https://example.test/');
  assert.match(mail.subject, /Thursday.*Clover Club/);
  assert.match(mail.text, /Hi Pat,/);
  assert.match(mail.text, /Thursday at 7 PM CST/);
  assert.match(mail.text, /down as going/);
  assert.match(mail.text, /tap “Can’t make it”/);
  assert.ok(mail.text.includes('https://example.test/leagues'));
});

test('sub email asks for availability without promising a seat', () => {
  const mail = availabilityEmail('Clover', 'Thursday', '7 PM', 'Hi Nina,', 'https://example.test', 'substitute');
  assert.match(mail.text, /Available to sub.*Unavailable/);
  assert.match(mail.text, /doesn’t reserve a seat/);
  assert.doesNotMatch(mail.text, /table draw by default/);
});

test('shared email explains that either partner can confirm the scheduled player', () => {
  const mail = availabilityEmail('Clover', 'Thursday', '7 PM', 'Hi Lee,', 'https://example.test', 'shared');
  assert.match(mail.text, /One reply covers both/);
  assert.match(mail.text, /even if the schedule is right/);
  assert.match(mail.text, /Neither playing.*Both playing/);
});
