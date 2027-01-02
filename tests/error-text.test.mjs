import { test } from 'node:test';
import assert from 'node:assert/strict';
import { problemFrom, problemFromResponse, scrub } from '../src/lib/error-text.ts';

test('nothing personal is left in a report', () => {
  assert.equal(scrub(`Key (email)=(ann@test.local) for "Ann Lee" at https://app.test/leagues?invite=abc`), 'Key (email)=([email]) for [text] at [link]');
  assert.equal(scrub("Bad value 'Ann' for 0b8f6c1e-1111-4222-8333-444455556666, call 6305551234"), 'Bad value [text] for [id], call [number]');
  assert.equal(scrub("Cannot read properties of undefined (reading 'name')"), 'Cannot read properties of undefined (reading name)');
  assert.equal(scrub("Can't find variable: foo"), "Can't find variable: foo");
});

test('a real error is kept, and things we cannot fix are not', () => {
  assert.equal(problemFrom(new TypeError('x is not a function')), 'TypeError: x is not a function');
  for (const cause of [new TypeError('Failed to fetch'), new TypeError('Load failed'), new TypeError('Network request failed'), 'Script error.',
    new Error('ResizeObserver loop completed with undelivered notifications.'), new DOMException('The user aborted a request.', 'AbortError'), null, undefined, {}]) {
    assert.equal(problemFrom(cause), null);
  }
});

test('the failed requests seen on a normal day are not reported', () => {
  const at = (path) => `https://x.supabase.co${path}`;
  for (const [path, status] of [['/auth/v1/token?grant_type=password', 400], ['/auth/v1/recover', 429], ['/rest/v1/rpc/my_league_invites', 401],
    ['/rest/v1/rpc/delete_league', 400], ['/rest/v1/profiles?id=eq.1', 406], ['/functions/v1/dues-checkout', 502], ['/rest/v1/rpc/report_error', 500], ['/rest/v1/rpc/site_health', 200]]) {
    assert.equal(problemFromResponse(at(path), status), null, path);
  }
  assert.equal(problemFromResponse(at('/rest/v1/rpc/site_health?x=ann@test.local'), 500), 'rpc/site_health answered 500');
  assert.equal(problemFromResponse(at('/rest/v1/rpc/gone'), 404), 'rpc/gone answered 404');
  assert.equal(problemFromResponse(at('/functions/v1/dues-checkout'), 503), 'dues-checkout answered 503');
});
