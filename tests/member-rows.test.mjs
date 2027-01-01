import test from 'node:test';
import assert from 'node:assert/strict';
import { contactFirst, countPeople, inFilter, memberRows, paidCount, paymentStatus } from '../src/lib/member-rows.ts';

const person = (id, name, more = {}) => ({ profile_id: id, role: 'member', is_regular: true, is_substitute: false, profile: { name }, ...more });
const members = [
  person('d', 'Dana', { role: 'organizer' }), person('b', 'Beth'), person('p', 'Priya'),
  person('g', 'Gail'), person('j', 'Joan', { is_regular: false, is_substitute: true }),
];
const pairs = [{ id: 'pair', first_player: 'b', second_player: 'g' }];
const dues = (statuses) => Object.entries(statuses).map(([profile_id, status]) => ({ profile_id, status }));

test('a shared membership is one row that counts as two people', () => {
  const rows = memberRows(members, pairs, [], 'd');
  assert.deepEqual(rows.map((row) => row.name), ['Dana (you)', 'Beth & Gail', 'Priya', 'Joan']);
  assert.equal(rows[1].role, 'Regular, shared membership');
  assert.equal(countPeople(rows, 'all'), 5);
});
test('a pair falls back to one row when the other partner has left', () => {
  const rows = memberRows(members.filter((m) => m.profile_id !== 'g'), pairs, [], 'd');
  assert.equal(rows.find((row) => row.ids.includes('b')).role, 'Regular');
});
test('whoever owes comes first, and a half paid pair says so', () => {
  const rows = memberRows(members, pairs, dues({ d: 'no_fee', b: 'paid_card', g: 'unpaid', p: 'paid_directly', j: 'unpaid' }), 'd');
  assert.deepEqual(rows.map((row) => row.key), ['pair', 'j', 'd', 'p']);
  assert.deepEqual(rows[0].status, { label: '1 of 2 paid', tone: 'soon' });
  assert.equal(rows[2].status, null);
  assert.equal(countPeople(rows, 'unpaid'), 2);
  assert.deepEqual(inFilter(rows, 'unpaid').map((row) => row.key), ['pair', 'j']);
  assert.deepEqual(inFilter(rows, 'subs').map((row) => row.key), ['j']);
});
test('payment labels', () => {
  assert.equal(paymentStatus([]), null);
  assert.equal(paymentStatus(dues({ a: 'waived' })).label, 'Waived');
  assert.equal(paymentStatus(dues({ a: 'waived', b: 'paid_card' })).label, 'Paid');
  assert.equal(paymentStatus(dues({ a: 'unpaid', b: 'unpaid' })).label, 'Unpaid');
});
test('roles are said in words', () => {
  const role = (more) => memberRows([person('x', 'X', more)], [], [], 'd')[0].role;
  assert.equal(role({ role: 'organizer', is_regular: false }), 'Organizer, not playing');
  assert.equal(role({ is_substitute: true }), 'Regular, also offered open seats');
});
test('the paid number leaves out anyone waived or without a fee', () => {
  assert.deepEqual(paidCount(dues({ a: 'paid_card', b: 'unpaid', c: 'waived', d: 'no_fee', e: 'paid_directly' })), { value: 2, of: 3 });
  assert.equal(paidCount(dues({ c: 'waived', d: 'no_fee' })), null);
  assert.equal(paidCount([]), null);
});

test('refunds and disputes show in the row', () => {
  const person = (status, rest = {}) => ({ profile_id: 'a', status, ...rest });
  assert.equal(paymentStatus([person('unpaid', { refunded_cents: 8500 })]).label, 'Refunded');
  assert.equal(paymentStatus([person('unpaid', { refunded_cents: 8500 }), person('unpaid')]).label, 'Unpaid');
  assert.equal(paymentStatus([person('paid_card', { disputed: true }), person('paid_card')]).label, 'Disputed');
  assert.equal(paymentStatus([person('paid_card', { refunded_cents: 2000 })]).label, 'Paid');
});

test('the organizer members can write to comes first', () => {
  const late = [...members.slice(1), members[0]];
  const found = contactFirst(memberRows(late, pairs, [], 'p'), late, 'Dana');
  assert.equal(found.key, 'd');
  assert.deepEqual(found.rows.map((row) => row.key), ['d', 'pair', 'p', 'j']);
  // Beth is not an organizer, so her name never picks up the contact details.
  assert.equal(contactFirst(memberRows(late, pairs, [], 'p'), late, 'Beth').key, null);
});
