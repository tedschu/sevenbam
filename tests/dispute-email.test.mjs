import test from 'node:test';
import assert from 'node:assert/strict';
import { disputeEmail } from '../supabase/functions/stripe-webhook/dispute-email.ts';

const paid = { player_name: 'Lena Ortiz', league_id: 'abc', league_name: 'Prairie Winds', amount_cents: 8550 };

test('the dispute email says who, how much, by when and where to go', () => {
  const { subject, text } = disputeEmail(paid, Date.UTC(2027, 0, 10, 23, 59, 59) / 1000, 'https://app.test/');
  assert.equal(subject, 'Lena Ortiz’s $85.50 dues payment was disputed');
  for (const part of ['Prairie Winds', 'by Sunday, January 10.', 'https://app.test/leagues?dues=abc']) assert.ok(text.includes(part), part);
});

test('it copes without a deadline or a name, and names cannot carry links', () => {
  assert.match(disputeEmail({ ...paid, player_name: null, amount_cents: 500 }, null, 'https://app.test').subject, /^A player’s \$5 /);
  const { subject, text } = disputeEmail({ ...paid, player_name: 'x\nhttps://evil.example' }, null, 'https://app.test');
  assert.doesNotMatch(subject + text, /evil\.example|\/\/evil/);
});
