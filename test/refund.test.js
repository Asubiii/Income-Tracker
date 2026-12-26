import test from 'node:test';
import assert from 'node:assert/strict';
import { listPeriods } from '../js/pay.js';
import { refundYears, yearTotals, refund } from '../js/refund.js';

// $1,000 after tip-out, of which $980 is tips.
const shift = { kind: 'tipped', hours: 5, netSales: 500000, cardTips: 120000, cashTips: 8000 };
const on = (...dates) => dates.map(date => ({ ...shift, date }));

test('only finished pay periods with shifts count, by the year they are paid', () => {
  const shifts = on('2026-12-09', '2026-12-22');
  assert.deepEqual(refundYears(listPeriods(shifts, '2026-12-26'), '2026-12-26'), [2026]);
  assert.deepEqual(refundYears(listPeriods(shifts, '2027-01-04'), '2027-01-04'), [2026, 2027]);
  assert.deepEqual(refundYears(listPeriods([], '2026-12-26'), '2026-12-26'), []);
});

test('a year that is over has nothing left to add', () => {
  const totals = yearTotals(listPeriods(on('2026-12-09'), '2026-12-26'), 2026, '2026-12-26');
  assert.deepEqual([totals.checks, totals.left], [1, 0]);
  assert.deepEqual(totals.soFar, { pay: 100000, tips: 98000, federal: 3800, maryland: 4129 });
  assert.deepEqual(totals.full, totals.soFar);
});

test('the rest of a year is filled in with average checks', () => {
  const now = '2027-01-04'; // the first of the 26 paydays in 2027 is January 8
  const totals = yearTotals(listPeriods(on('2026-12-22'), now), 2027, now);
  assert.deepEqual([totals.checks, totals.left], [1, 25]);
  assert.equal(totals.full.pay, 2600000);
});

test('low pay gets all income tax back', () => {
  const r = refund(2026, { pay: 100000, tips: 98000, federal: 3800, maryland: 4129 });
  assert.deepEqual([r.federal, r.maryland, r.total], [3800, 4129, 7929]);
});

test('a full year pays Maryland and county tax, and tips cut the federal tax', () => {
  const totals = { pay: 2600000, tips: 600000, federal: 98800, maryland: 107354 };
  const r = refund(2026, totals);
  // Federal: 26,000 - 16,100 - 6,000 = 3,900 at 10%. Maryland: 26,000 - 3,400 - 3,200 = 19,400.
  assert.equal(r.federalOwed, 39000);
  assert.equal(r.stateOwed, 9000 + 77900);
  assert.equal(r.countyOwed, 62080);
  assert.equal(r.total, 98800 - 39000 + 107354 - 86900 - 62080);
});

test('a dependent gets no Maryland exemption', () => {
  const totals = { pay: 2600000, tips: 0, federal: 0, maryland: 0 };
  const yes = refund(2026, totals, { dependent: true });
  const no = refund(2026, totals);
  assert.equal(yes.stateOwed - no.stateOwed, 15200);
  assert.equal(yes.countyOwed - no.countyOwed, 10240);
  assert.equal(yes.federalOwed, no.federalOwed);
});

test('Maryland tax starts at the filing level', () => {
  const at = pay => refund(2026, { pay, tips: 0, federal: 0, maryland: 0 }).stateOwed;
  assert.equal(at(1609999), 0);
  assert.equal(at(1610000), 9000 + 30875);
});

test('other jobs add pay and withholding', () => {
  const r = refund(2027, { pay: 100000, tips: 98000, federal: 3600, maryland: 4129 },
    { other: { pay: 2000000, federal: 50000, maryland: 80000 } });
  assert.equal(r.pay, 2100000);
  assert.equal(r.tipDeduction, 98000);
  assert.equal(r.federalOwed, 34200);
  assert.equal(r.countyOwed, Math.round((2100000 - 660000) * 0.027));
  assert.equal(r.federalWithheld, 53600);
});

test('tips are taxed again after 2028', () => {
  const totals = { pay: 2600000, tips: 2000000, federal: 0, maryland: 0 };
  assert.equal(refund(2028, totals).tipDeduction, 2000000);
  assert.equal(refund(2029, totals).tipDeduction, 0);
});
