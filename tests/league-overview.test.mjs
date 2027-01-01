import test from 'node:test';
import assert from 'node:assert/strict';
import { meetupsToShow, nextMeetupLine, seasonSpan, setupSteps, unpaidLine } from '../src/lib/league-overview.ts';
import { priceLines } from '../src/lib/dues-math.ts';

const meetup = (id, date, more = {}) => ({ id, date_time: `${date}T18:00:00Z`, time_zone: 'America/Chicago', canceled_at: null, ...more });
const season = [meetup('d', '2027-03-04'), meetup('a', '2027-01-07'), meetup('c', '2027-02-04'), meetup('b', '2027-01-21')];
const at = (date) => Date.parse(`${date}T00:00:00Z`);
const ids = (list) => list.map((item) => item.id);

test('setup steps check off in any order and finish together', () => {
  assert.deepEqual(setupSteps(false, false), { meetups: 'now', players: 'next', finished: false });
  assert.deepEqual(setupSteps(true, false), { meetups: 'done', players: 'now', finished: false });
  assert.deepEqual(setupSteps(false, true), { meetups: 'now', players: 'done', finished: false });
  assert.equal(setupSteps(true, true).finished, true);
});

test('the short list is the next two meetups, and keeps an open one', () => {
  assert.deepEqual(ids(meetupsToShow(season, at('2027-01-10'), false, null)), ['b', 'c']);
  assert.deepEqual(ids(meetupsToShow(season, at('2027-01-10'), false, 'a')), ['a', 'b', 'c']);
  assert.deepEqual(ids(meetupsToShow(season, at('2027-01-10'), true, null)), ['a', 'b', 'c', 'd']);
});

test('a finished season shows its last two, and a canceled meetup is not next', () => {
  assert.deepEqual(ids(meetupsToShow(season, at('2027-06-01'), false, null)), ['c', 'd']);
  const canceled = season.map((item) => (item.id === 'b' ? { ...item, canceled_at: 'x' } : item));
  assert.deepEqual(ids(meetupsToShow(canceled, at('2027-01-10'), false, null)), ['c', 'd']);
});

test('a season is described by its months and meetups', () => {
  assert.equal(seasonSpan(season), 'January to March, 4 meetups');
  assert.equal(seasonSpan([season[1]]), 'January, 1 meetup');
  assert.equal(seasonSpan([]), 'No meetups yet');
});

test('unpaid players are named until there are too many', () => {
  assert.equal(unpaidLine([]), null);
  assert.equal(unpaidLine(['Lena Ortiz']), 'Lena hasn’t paid, so isn’t in the draw.');
  assert.equal(unpaidLine(['Lena Ortiz', 'Ruth Kim']), 'Lena and Ruth haven’t paid, so they’re not in the draw.');
  assert.equal(unpaidLine(['A', 'B', 'C', 'D']), '4 players haven’t paid, so they’re not in the draw.');
  assert.equal(unpaidLine([null]), '1 player hasn’t paid, so isn’t in the draw.');
});

test('prices read as one line each', () => {
  const prices = { is_on: true, regular_cents: 10000, early_bird_cents: 8500, early_bird_until: '2027-01-10T18:00:00Z', shared_cents: null, substitute_cents: 2500 };
  assert.deepEqual(priceLines(prices), { title: 'Regular $100, substitute $25', detail: 'Early bird $85 until January 10' });
  assert.equal(priceLines({ ...prices, early_bird_cents: null }).detail, undefined);
  assert.equal(priceLines({ ...prices, substitute_cents: null }).title, 'Regular $100, substitutes free');
  assert.equal(priceLines({ ...prices, is_on: false }).title, 'No prices yet');
  assert.equal(priceLines(undefined).title, 'No prices yet');
});

test('a league card says what is next', () => {
  assert.equal(nextMeetupLine(meetup('a', '2027-01-21')), 'Next: Thursday, January 21');
  assert.equal(nextMeetupLine('no season'), 'No season yet');
  assert.equal(nextMeetupLine('none'), 'No meetups coming up');
  assert.equal(nextMeetupLine(undefined), 'Seasons, meetups and standings');
});
