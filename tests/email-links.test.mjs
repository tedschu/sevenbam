import assert from 'node:assert/strict';
import test from 'node:test';

import { emailUrl } from '../src/lib/email-links.ts';

const message = { to: 'me@test.local', bcc: ['a@test.local', 'b@test.local'], subject: 'Tuesday & after', body: 'Hi all,\n\n1 + 1' };

test('Gmail gets the whole draft, with the players in bcc', () => {
  const url = new URL(emailUrl('gmail', message));
  assert.equal(url.origin + url.pathname, 'https://mail.google.com/mail/');
  assert.equal(url.searchParams.get('view'), 'cm');
  assert.equal(url.searchParams.get('to'), 'me@test.local');
  assert.equal(url.searchParams.get('bcc'), 'a@test.local,b@test.local');
  assert.equal(url.searchParams.get('su'), 'Tuesday & after');
  assert.equal(url.searchParams.get('body'), 'Hi all,\n\n1 + 1');
});

test('the device link keeps players in bcc and never spells a space as a plus', () => {
  const url = emailUrl('device', message);
  assert.ok(url.startsWith('mailto:me@test.local?bcc=a%40test.local%2Cb%40test.local&subject=Tuesday%20%26%20after&body='));
  assert.ok(!url.includes('+'));
});

test('an address on its own stays a plain link', () => {
  assert.equal(emailUrl('device', { to: 'a@test.local' }), 'mailto:a@test.local');
});
