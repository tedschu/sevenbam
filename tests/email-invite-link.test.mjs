import assert from 'node:assert/strict';
import test from 'node:test';
import { splitEmailInvite } from '../src/lib/email-invite-link.ts';

const id = '956d8c91-acef-450b-8670-f909c2ff5af3';

test('takes the invite out of the address and leaves the rest alone', () => {
  assert.deepEqual(splitEmailInvite(`https://app.test/leagues?emailInvite=${id}&invite=abc`),
    { invite: id, rest: 'https://app.test/leagues?invite=abc' });
});

test('ignores an address with no invite, or one that is not an id', () => {
  assert.equal(splitEmailInvite('https://app.test/leagues').invite, null);
  assert.equal(splitEmailInvite('https://app.test/leagues?emailInvite=x%27y').invite, null);
});
