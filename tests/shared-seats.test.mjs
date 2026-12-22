import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseAttendance, resolveExtra, attendingPlayers, sharedMeetupPoints, sharedSeasonPoints, balancedSharedDraw, unassigned } from '../src/lib/shared-seats.ts';
const pair = ['Karen','Lisa'];
test('alternating players replace one another, neither releases the seat', () => {
  let a = chooseAttendance(pair, unassigned, 'Karen', false);
  assert.deepEqual(attendingPlayers(pair,a),['Karen']);
  a=chooseAttendance(pair,a,'Lisa',false);
  assert.deepEqual(attendingPlayers(pair,a),['Lisa']);
  assert.deepEqual(attendingPlayers(pair,chooseAttendance(pair,a,'neither',false)),[]);
});
test('both requires organizer approval and preserves the previously chosen player', () => {
  const a=chooseAttendance(pair,{primary:'Lisa',extra:'none'},'both',false);
  assert.deepEqual(attendingPlayers(pair,a),['Lisa']);
  assert.throws(()=>resolveExtra(a,true,false));
  assert.deepEqual(attendingPlayers(pair,resolveExtra(a,true,true)),pair);
  assert.deepEqual(attendingPlayers(pair,resolveExtra(a,false,true)),['Lisa']);
  assert.deepEqual(attendingPlayers(pair,chooseAttendance(pair,unassigned,'both',true)),pair);
});
test('scores average by meetup, including zero and fractional points',()=>{
  assert.equal(sharedSeasonPoints([[50,null],[null,35],[60,40],[null,45]]),180);
  assert.equal(sharedMeetupPoints([0,5]),2.5);
  assert.equal(sharedMeetupPoints([null,null]),null);
  assert.equal(sharedSeasonPoints([[50,null],[1,2]]),51.5);
});
test('balanced draw uses approved attendance, never duplicates players or exceeds four',()=>{
  const regular=['A','B','C','D','E','F','G'];
  const a=chooseAttendance(pair,unassigned,'both',false);
  assert.deepEqual(balancedSharedDraw([...regular,...attendingPlayers(pair,a)]).map(t=>t.length),[4,4]);
  const approved=resolveExtra(a,true,true);
  const tables=balancedSharedDraw([...regular,...attendingPlayers(pair,approved)]);
  assert.deepEqual(tables.map(t=>t.length),[3,3,3]);
  assert.equal(new Set(tables.flat()).size,9);
  assert.throws(()=>balancedSharedDraw(['Karen','Karen']));
});
