import test from 'node:test';
import assert from 'node:assert/strict';
import { matchDayKey, matchesVenueTime } from '../src/lib/venue-time.ts';

test('one instant falls on Thursday evening in Chicago and Friday morning in Tokyo', () => {
  const date_time = '2026-12-25T00:30:00Z';
  const chicago = { date_time, time_zone: 'America/Chicago' };
  const tokyo = { date_time, time_zone: 'Asia/Tokyo' };
  assert.equal(matchDayKey(chicago), '2026-12-24');
  assert.equal(matchDayKey(tokyo), '2026-12-25');
  assert.ok(matchesVenueTime(chicago, { days: [4], times: ['evening'] }));
  assert.ok(matchesVenueTime(tokyo, { days: [5], times: ['morning'] }));
  assert.ok(!matchesVenueTime(tokyo, { days: [4], times: [] }));
  assert.ok(!matchesVenueTime(chicago, { days: [], times: ['morning'] }));
});

test('midnight, noon and 5pm use the venue offset across daylight saving', () => {
  for (const [date_time, time] of [
    ['2026-03-08T06:00:00Z', 'morning'],
    ['2026-03-08T17:00:00Z', 'afternoon'],
    ['2026-03-08T22:00:00Z', 'evening'],
  ]) {
    const event = { date_time, time_zone: 'America/Chicago' };
    assert.ok(matchesVenueTime(event, { days: [0], times: [time] }));
  }
});

test('missing time zone uses the device calendar and clock', () => {
  const event = { date_time: new Date(2026, 11, 25, 0, 5).toISOString(), time_zone: null };
  assert.equal(matchDayKey(event), '2026-12-25');
  assert.ok(matchesVenueTime(event, { days: [5], times: ['morning'] }));
});
