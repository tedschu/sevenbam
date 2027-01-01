import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteEmail, plain } from '../supabase/functions/invite-player/email.ts';

test('the invite says who, which league and which address to use', () => {
  const { subject, text } = inviteEmail('Prairie Winds', 'Dana Ellis', 'lena@example.com', 'https://app.test/', 'i-1');
  assert.equal(subject, 'You’re invited to Prairie Winds on Seven Bam');
  assert.match(text, /Dana Ellis invited you to join Prairie Winds/);
  assert.match(text, /\(lena@example\.com\)/);
  assert.match(text, /^https:\/\/app\.test\/leagues\?emailInvite=i-1$/m);
});

test('a name cannot carry a link or extra lines', () => {
  assert.equal(plain('Win at https://evil.com/x\r\nBcc: a'), 'Win at https evil com/x Bcc: a');
  assert.equal(plain('Mt. Prospect Mahjong'), 'Mt. Prospect Mahjong');
  assert.equal(inviteEmail('www.evil.com', null, 'a@b.co', 'https://app.test', 'i-1').text.match(/https?:|\w\.com/g).length, 1);
});
