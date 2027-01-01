import test from 'node:test';
import assert from 'node:assert/strict';
import { dayOf, dollars, endOfDay, feeEstimate, parsePrice, parseSubstitutePrice } from '../src/lib/dues-math.ts';

test('prices are read as cents, with blank meaning not offered', () => {
  assert.equal(parsePrice('$100'), 10000);
  assert.equal(parsePrice(' 85.50 '), 8550);
  assert.equal(parsePrice(''), null);
  for (const bad of ['4.99', '500.01', '-10', '1,000', 'ten', '10.999']) assert.equal(parsePrice(bad), undefined, bad);
});
test('fees match the figures shown in the design', () => {
  assert.deepEqual(feeEstimate(10000), { sevenBam: 500, stripe: 320, keep: 9180 });
  assert.deepEqual(feeEstimate(8500), { sevenBam: 425, stripe: 277, keep: 7798 });
});
test('whole dollars drop the cents', () => {
  assert.equal(dollars(10000), '$100');
  assert.equal(dollars(9180), '$91.80');
});
test('the early price lasts through the chosen day', () => {
  const end = endOfDay('2027-01-10');
  assert.equal(dayOf(end), '2027-01-10');
  assert.equal(new Date(end).getHours(), 23);
  for (const bad of ['2027-02-30', '01/10/2027', '']) assert.equal(endOfDay(bad), null, bad);
});

test('substitutes can be free, other prices cannot', () => {
  for (const free of ['0', '$0', '0.00', ' 0 ', '']) assert.equal(parseSubstitutePrice(free), null, free);
  assert.equal(parseSubstitutePrice('25'), 2500);
  for (const bad of ['4', '0.50', '-0', 'free']) assert.equal(parseSubstitutePrice(bad), undefined, bad);
  assert.equal(parsePrice('0'), undefined);
});
