import test from 'node:test';
import assert from 'node:assert/strict';
import { hoursBetween, shiftPay, paycheck, periodFor, periodDays, listPeriods } from '../js/pay.js';

const shift = {
  date: '2026-12-09', kind: 'tipped', hours: 5, netSales: 50000,
  cardTips: 9000, cashTips: 500,
};

test('a tipped shift is tips minus tip-out plus wages', () => {
  assert.deepEqual(shiftPay(shift), { wages: 2000, tipOut: 3000, tips: 9500, total: 8500 });
});

test('every tipped shift uses the same rates, even one saved with others', () => {
  assert.equal(shiftPay({ ...shift, wage: 500, tipOutPercent: 5 }).total, 8500);
});

test('a training shift is only hours times pay', () => {
  assert.equal(shiftPay({ ...shift, kind: 'training', wage: 1600 }).total, 8000);
});

test('the paycheck leaves out cash tips and payroll tax on everything earned', () => {
  assert.deepEqual(paycheck([shift]),
    { total: 8500, cashTips: 500, socialSecurity: 527, medicare: 123, paycheck: 7350 });
});

test('hours can run past midnight', () => {
  assert.equal(hoursBetween('16:30', '00:15'), 7.75);
  assert.equal(hoursBetween('', '00:15'), null);
});

test('pay periods run two weeks and end on Sunday', () => {
  const period = { start: '2026-12-07', end: '2026-12-20', payday: '2026-12-25', pastFrom: '2026-12-28' };
  assert.deepEqual(periodFor('2026-12-07'), period);
  assert.deepEqual(periodFor('2026-12-20'), period);
  assert.equal(periodFor('2026-12-21').end, '2027-01-03');
  assert.equal(periodFor('2026-12-06').end, '2026-12-06');
  assert.equal(periodFor('2027-03-15').start, '2027-03-15');
});

test('a finished period is upcoming until the Monday after payday', () => {
  const stages = now => listPeriods([shift], now).map(p => [p.end, p.stage, p.shifts.length]);
  assert.deepEqual(stages('2026-12-20'), [['2026-12-06', 'past', 0], ['2026-12-20', 'current', 1]]);
  assert.deepEqual(stages('2026-12-27'), [['2026-12-20', 'upcoming', 1], ['2027-01-03', 'current', 0]]);
  assert.deepEqual(stages('2026-12-28'), [['2026-12-20', 'past', 1], ['2027-01-03', 'current', 0]]);
});

test('periods run without gaps back to the first shift', () => {
  assert.deepEqual(listPeriods([{ ...shift, date: '2026-11-10' }], '2026-12-22').map(p => p.end),
    ['2026-11-22', '2026-12-06', '2026-12-20', '2027-01-03']);
});

test('the calendar marks saved days, past days without a shift, and days still to come', () => {
  const days = periodDays({ ...periodFor('2026-12-09'), shifts: [shift] }, '2026-12-10');
  assert.equal(days.length, 14);
  assert.deepEqual([days[0].date, days[13].date], ['2026-12-07', '2026-12-20']);
  assert.deepEqual(days.slice(0, 5).map(d => d.state), ['empty', 'empty', 'saved', 'ahead', 'ahead']);
});
