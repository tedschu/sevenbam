import test from 'node:test';
import assert from 'node:assert/strict';
import { seatExit } from '../src/lib/seat-exit.ts';

const seat = { seated: true, isHost: false, finished: false };

test('a substitute from outside the league can leave the table', () => {
  assert.equal(seatExit(undefined, seat), 'leave');
});

test('league players keep the attendance path', () => {
  assert.equal(seatExit({ isRegular: true, mine: null }, seat), 'decline');
  assert.equal(seatExit({ isRegular: true, mine: 'out' }, seat), 'release');
  assert.equal(seatExit({ isRegular: false, mine: null }, seat), 'release');
});

test('no exit is offered after a failed read, a finished table or without a seat', () => {
  assert.equal(seatExit(null, seat), null);
  assert.equal(seatExit(undefined, { ...seat, finished: true }), null);
  assert.equal(seatExit(undefined, { ...seat, seated: false }), null);
  assert.equal(seatExit(undefined, { ...seat, isHost: true }), null);
});

test('shared players change their partnership plan instead of releasing a substitute seat', () => {
  assert.equal(seatExit({ isRegular: false, isShared: true, mine: null }, seat), null);
});
