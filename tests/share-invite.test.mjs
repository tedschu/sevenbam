import test from 'node:test';
import assert from 'node:assert/strict';
import { shareInviteLink } from '../src/lib/share-invite.ts';

const url = 'https://example.invalid/leagues?invite=sample';

test('sharing and dismissing both finish silently', async () => {
  for (const action of ['sharedAction', 'dismissedAction']) {
    await shareInviteLink(url, async content => {
      assert.deepEqual(content, { message: url, url });
      return { action };
    });
  }
});

test('native user cancellation and abort rejections are silent', async () => {
  for (const cause of [{ code: 'ENSCOCOAERRORDOMAIN3072' }, { name: 'AbortError' }]) {
    await shareInviteLink(url, () => Promise.reject(cause));
  }
});

test('share failures still reach the error handler', async () => {
  for (const cause of [new Error('Failed to open share dialog'), { code: 'ENSCOCOAERRORDOMAIN4' }]) {
    await assert.rejects(shareInviteLink(url, () => Promise.reject(cause)), error => error === cause);
  }
});
