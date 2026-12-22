import assert from 'node:assert/strict';
import test from 'node:test';
import { openLocalDb } from '../scripts/local-db.mjs';
import { sample } from '../scripts/shared-sample.mjs';

test('authenticated local preview keeps one standing per season registration', async t => {
  const db = await openLocalDb();
  t.after(() => db.close());
  const act = (action, options) => db.transaction(tx => sample(tx, { action, week: 1, ...options }));
  assert.equal((await act('reset')).roster.length, 9);
  const created = await act('create', { first: 'Karen', second: 'Lisa' });
  assert.deepEqual(created.weeks.map(w => w.primary), ['Karen','Lisa','Karen','Lisa']);
  const pending = await act('attendance', { player: true, choice: 'both' });
  assert.equal(pending.weeks[0].going, 8);
  assert.equal(pending.weeks[0].extra, 'requested');
  await assert.rejects(act('attendance', { player: true, choice: 'approve' }));
  const approved = await act('attendance', { choice: 'approve' });
  assert.equal(approved.weeks[0].going, 9);
  const drawn = await act('draw');
  assert.deepEqual(drawn.weeks[0].draw.map(table => table.length), [3,3,3]);
  await act('score');
  const { standings, scores } = await act('read');
  assert.equal(standings.length, 8);
  assert.equal(standings[0].name, 'Karen & Lisa');
  assert.equal(standings[0].points, 50.5);
  assert.deepEqual(scores, [{ label: 'Week 1', first: 60, second: 41, combined: 50.5 }]);
  assert.equal((await act('reset')).pair, null);
});
