import assert from 'node:assert/strict';
import test from 'node:test';
import { inviteRedirect } from '../src/lib/invite-redirect.ts';

test('Google returns to the same origin with only the unsaved invite', () => {
  const target = inviteRedirect('https://example.org/leagues?invite=a%2Bb&other=x#unrelated');
  assert.equal(target, 'https://example.org/leagues?invite=a%2Bb');
});

test('ordinary sign-in keeps the existing origin redirect', () => {
  assert.equal(inviteRedirect('https://example.org/leagues?other=x'), 'https://example.org');
});
