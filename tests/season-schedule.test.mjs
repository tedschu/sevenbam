import assert from 'node:assert/strict';
import test from 'node:test';
import { loadSeasonSchedule } from '../src/lib/season-schedule.ts';

test('a shared registration failure keeps meetups and pool data available for retry', async () => {
  const sessions = Promise.resolve([{ id: 'week-1' }]);
  const pool = Promise.resolve({ 'week-1': { people: [] } });
  const failed = await loadSeasonSchedule(sessions, pool, Promise.reject(new Error('offline')));
  assert.deepEqual(failed, [await sessions, await pool, null]);

  const empty = { pairs: [], plans: [] };
  const retried = await loadSeasonSchedule(sessions, pool, Promise.resolve(empty));
  assert.deepEqual(retried, [await sessions, await pool, empty]);
});

test('a failed meetup request still triggers the schedule error', async () => {
  await assert.rejects(loadSeasonSchedule(
    Promise.reject(new Error('meetups unavailable')), Promise.resolve({}), Promise.resolve({}),
  ), /meetups unavailable/);
});
