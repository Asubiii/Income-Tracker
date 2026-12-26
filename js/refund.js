// Estimates the tax refund for a year: what the paychecks withheld, minus what is owed.
// For a single person with pay up to $100,000. Money is in cents.
import { MARYLAND_DEDUCTION, taxesFor, taxOn, paycheck, periodFor, nextPeriod } from './pay.js';

export const MOST_PAY = 10000000;

// Tips can be deducted from federal tax through 2028. Maryland still taxes them.
const TIP_DEDUCTION = 2500000;
const TIP_DEDUCTION_ENDS = 2028;

// What a Maryland return charges, which is a little different from what paychecks withhold.
const MARYLAND_EXEMPTION = 320000; // not for someone claimed as a dependent
const MARYLAND_RETURN = [[100000, 0.02], [200000, 0.03], [300000, 0.04], [Infinity, 0.0475]];

const yearOf = period => Number(period.payday.slice(0, 4));
const finished = (period, now) => period.end < now && period.shifts.length > 0;

// The years with a finished paycheck, oldest first.
export const refundYears = (periods, now) =>
  [...new Set(periods.filter(p => finished(p, now)).map(yearOf))];

// The year's finished checks. "full" also counts an average check for each one still to come.
export function yearTotals(periods, year, now) {
  const checks = periods.filter(p => finished(p, now) && yearOf(p) === year)
    .map(p => paycheck(p.shifts, p.payday));
  const sum = pick => checks.reduce((total, check) => total + pick(check), 0);
  const soFar = {
    pay: sum(c => c.gross), tips: sum(c => c.tips),
    federal: sum(c => c.amounts.federal), maryland: sum(c => c.amounts.maryland),
  };
  let left = 0;
  for (let p = periodFor(now); yearOf(p) <= year; p = nextPeriod(p)) if (yearOf(p) === year) left += 1;
  const scale = checks.length ? 1 + left / checks.length : 1;
  const full = Object.fromEntries(Object.entries(soFar).map(([name, n]) => [name, Math.round(n * scale)]));
  return { checks: checks.length, left, soFar, full };
}

// "other" is for the rest of the year's jobs: { pay, federal, maryland }, the last two withheld.
export function refund(year, totals, { dependent = false, other = {} } = {}) {
  const taxes = taxesFor(year);
  const pay = totals.pay + (other.pay || 0);
  const tipDeduction = year <= TIP_DEDUCTION_ENDS ? Math.min(totals.tips, TIP_DEDUCTION) : 0;
  const federalOwed = Math.round(taxOn(pay - taxes.federalUntaxed - tipDeduction, taxes.federal));

  // Maryland only taxes people who have to file, which starts at the federal standard deduction.
  // From there it taxes all but its own, smaller, deductions.
  const taxed = pay < taxes.federalUntaxed ? 0
    : pay - MARYLAND_DEDUCTION - (dependent ? 0 : MARYLAND_EXEMPTION);
  const stateOwed = Math.round(taxOn(taxed, MARYLAND_RETURN));
  const countyOwed = Math.round(taxOn(taxed, taxes.county));

  const federalWithheld = totals.federal + (other.federal || 0);
  const marylandWithheld = totals.maryland + (other.maryland || 0);
  const federal = federalWithheld - federalOwed;
  const maryland = marylandWithheld - stateOwed - countyOwed;
  return {
    pay, tipDeduction, federalWithheld, federalOwed, marylandWithheld, stateOwed, countyOwed,
    federal, maryland, total: federal + maryland,
  };
}
