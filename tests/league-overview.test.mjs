import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceGroups, attendanceLine, hasInvited, meetupsToShow, meetupSteps, meetupTally, nextMeetupLine, otherMeetupLine, otherMeetups, seasonSpan, setupProgress, setupSteps, tablesLine } from '../src/lib/league-overview.ts';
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

test('sending an invite or sharing the link finishes the players step before anyone joins', () => {
  assert.equal(hasInvited(1, { sent: [], linkShared: false }), false);
  assert.equal(hasInvited(1, null), false);
  assert.equal(hasInvited(1, { sent: [{ id: 'a' }], linkShared: false }), true);
  assert.equal(hasInvited(1, { sent: [], linkShared: true }), true);
  assert.equal(hasInvited(2, null), true);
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

const facts = (id, date, more = {}) => meetup(id, date, { tables: 0, unplayed_tables: 0, played: false, pool: { tables: [] }, ...more });
const drawn = (more = {}) => facts('x', '2027-01-21', { tables: 2, unplayed_tables: 2, pool: { tables: [{ free: 0 }, { free: 1 }] }, ...more });

test('before a draw, whoever owes dues is not counted as playing', () => {
  const night = facts('x', '2027-01-21', { unpaid: [{ would_play: true }, { would_play: true }, { would_play: false }] });
  const tally = meetupTally(night, { going: 10, not_going: 1 });
  assert.deepEqual(tally, { playing: 8, out: 1, unpaid: 2, seats: 8, open: 0 });
  assert.equal(attendanceLine(tally), '8 going, 1 can’t make it, 2 haven’t paid');
  assert.equal(tablesLine(night, tally), 'Enough for 2 full tables');
  assert.equal(tablesLine(night, meetupTally(night, { going: 9, not_going: 0 })), '1 more needed for 2 full tables');
  assert.equal(tablesLine(night, meetupTally(night, { going: 2, not_going: 0 })), 'Nobody can be drawn yet');
});

test('after a draw, the seats taken are what counts', () => {
  const tally = meetupTally(drawn(), { going: 12, not_going: 0 });
  assert.equal(tally.playing, 7);
  assert.equal(tablesLine(drawn(), tally), '2 tables drawn, 1 seat open');
  assert.equal(meetupTally(drawn({ pool: null }), { going: 8, not_going: 0 }), null);
  assert.equal(meetupTally(drawn(), undefined), null);
});

test('a meetup moves from attendance to tables to scores', () => {
  const night = facts('x', '2027-01-21');
  const steps = (item, going) => Object.values(meetupSteps(item, meetupTally(item, { going, not_going: 0 })));
  assert.deepEqual(steps(night, 0), ['now', 'next', 'next']);
  assert.deepEqual(steps(night, 8), ['done', 'now', 'next']);
  assert.deepEqual(steps(drawn(), 8), ['done', 'done', 'now']);
  assert.deepEqual(steps(drawn({ played: true, unplayed_tables: 1 }), 8), ['done', 'done', 'now']);
  assert.deepEqual(steps(drawn({ played: true, unplayed_tables: 0 }), 8), ['done', 'done', 'done']);
});

test('other meetups lead with missing scores, then the two after the next one', () => {
  const now = at('2027-01-15');
  const list = [facts('later', '2027-02-11'), facts('old', '2027-01-07', { tables: 2, played: true }), facts('owed', '2027-01-14', { tables: 2, unplayed_tables: 2 }),
    facts('next', '2027-01-21'), facts('c', '2027-01-28'), facts('d', '2027-02-04')];
  const short = otherMeetups(list, now, 'next', false);
  assert.deepEqual([ids(short.due), ids(short.rest), short.hidden], [['owed'], ['c', 'd'], 2]);
  const all = otherMeetups(list, now, 'next', true);
  assert.deepEqual([ids(all.rest), all.hidden], [['old', 'c', 'd', 'later'], 0]);
  assert.equal(otherMeetupLine(list[2], null, now), 'January 14. Scores are missing.');
  assert.equal(otherMeetupLine(list[1], null, now), 'January 7, scores are in');
  assert.equal(otherMeetupLine(list[4], { playing: 6, out: 0, unpaid: 0, seats: 8, open: 2 }, now), 'January 28, 6 going, 2 seats open');
  assert.equal(otherMeetupLine({ ...list[4], canceled_at: 'x' }, null, now), 'January 28, canceled');
});

test('setup says how much is left', () => {
  assert.equal(setupProgress(1), 'One step done, two to go');
  assert.equal(setupProgress(2), 'Two steps done, one to go');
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

test('a seat decides who is playing once tables are drawn', () => {
  const regulars = [{ id: 'a', out: false }, { id: 'b', out: true }, { id: 'c', out: false }, { id: 'd', out: false }];
  assert.deepEqual(attendanceGroups(regulars, ['c'], null), { out: ['b'], unpaid: ['c'], unseated: [], going: ['a', 'd'] });
  // c was seated and then refunded, d joined after the draw, and s is a substitute.
  assert.deepEqual(attendanceGroups(regulars, ['c'], ['a', 'c', 's']), { out: ['b'], unpaid: [], unseated: ['d'], going: ['a', 'c', 's'] });
});
