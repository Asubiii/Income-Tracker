// Pay rules. Money is in cents, dates are 'YYYY-MM-DD'.

const DAY = 86400000;
const PERIOD_DAYS = 14;
const A_PERIOD_END = '2026-12-20'; // KPOT pay periods end every other Sunday
const PAYDAY_AFTER = 5; // paid the Friday after
const PAST_AFTER = 8; // moves to past paychecks the Monday after payday

// The same for everyone. Changing these also changes the estimates for past shifts.
export const HOURLY_WAGE = 400; // cents
export const TRAINING_WAGE = 1600; // cents, with no tips or tip-out
export const TRAINING_HOURS = 5; // filled in when a training shift has no times
export const TIP_OUT_PERCENT = 6; // of total net sales

// Employee share, set by federal law.
export const SOCIAL_SECURITY = 0.062;
export const MEDICARE = 0.0145;

// Income tax held back from each check. Yearly amounts in cents, brackets as [up to, rate].
const CHECKS_PER_YEAR = 26;

// Maryland withholding, as KPOT does it: the standard deduction, no exemptions and no county
// tax. 4.75% covers up to $100,000 a year. These are the 2026 amounts. Check them once the
// Comptroller publishes 2027.
export const MARYLAND_DEDUCTION = 340000;
const MARYLAND = [[Infinity, 0.0475]];

// By the year of the payday. Federal is for a single person with nothing extra on their W-4
// (IRS Publication 15-T). County is Montgomery's. It isn't taken out of paychecks, but people
// who live there owe it when they file.
const TAXES = {
  2026: {
    county: [[Infinity, 0.032]],
    federalUntaxed: 1610000,
    federal: [[1240000, 0.10], [5040000, 0.12], [Infinity, 0.22]],
  },
  2027: {
    county: [[5000000, 0.027], [15000000, 0.03], [Infinity, 0.033]],
    federalUntaxed: 1660000,
    federal: [[1280000, 0.10], [5202500, 0.12], [Infinity, 0.22]],
  },
};
export const taxesFor = year => (year < 2027 ? TAXES[2026] : TAXES[2027]);

const toDay = date => Date.parse(`${date}T00:00:00Z`) / DAY;
const toDate = day => new Date(day * DAY).toISOString().slice(0, 10);

export function today(now = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function hoursBetween(start, end) {
  if (!start || !end) return null;
  const minutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let length = minutes(end) - minutes(start);
  if (length <= 0) length += 24 * 60; // closed after midnight
  return Math.round((length / 60) * 100) / 100;
}

export function shiftPay(shift) {
  if (shift.kind === 'training') {
    const wages = Math.round(shift.hours * TRAINING_WAGE);
    return { wages, tipOut: 0, tips: 0, total: wages };
  }
  const wages = Math.round(shift.hours * HOURLY_WAGE);
  const tipOut = Math.round((shift.netSales * TIP_OUT_PERCENT) / 100);
  const tips = shift.cardTips + shift.cashTips;
  return { wages, tipOut, tips, total: tips - tipOut + wages };
}

export function periodFor(date) {
  const anchor = toDay(A_PERIOD_END);
  const end = anchor + Math.ceil((toDay(date) - anchor) / PERIOD_DAYS) * PERIOD_DAYS;
  return {
    start: toDate(end - PERIOD_DAYS + 1),
    end: toDate(end),
    payday: toDate(end + PAYDAY_AFTER),
    pastFrom: toDate(end + PAST_AFTER),
  };
}

export const nextPeriod = period => periodFor(toDate(toDay(period.end) + 1));

// Every day of a period, Monday first, with the shifts saved for it. A day without a
// shift is only "empty" once it is over and, with a schedule, only if it was a work day.
export function periodDays(period, now, schedule) {
  return Array.from({ length: PERIOD_DAYS }, (_, i) => {
    const date = toDate(toDay(period.start) + i);
    const shifts = period.shifts.filter(s => s.date === date);
    const known = schedule && date >= schedule.from && date <= schedule.to;
    const working = known && schedule.days.some(d => d.date === date);
    const state = shifts.length ? 'saved'
      : date < now ? (known && !working ? 'off' : 'empty')
        : working ? 'planned' : 'ahead';
    return { date, shifts, state };
  });
}

// Yearly tax on an amount, through the brackets.
export function taxOn(amount, brackets) {
  let tax = 0;
  let from = 0;
  brackets.forEach(([upTo, rate]) => {
    tax += Math.max(0, Math.min(amount, upTo) - from) * rate;
    from = upTo;
  });
  return tax;
}

// Tax withheld from one check: a year's worth of checks, minus what isn't taxed, through
// the brackets, then back to one check.
const withheld = (gross, untaxed, brackets) =>
  taxOn(gross * CHECKS_PER_YEAR - untaxed, brackets) / CHECKS_PER_YEAR;

// "gross" is the pay that gets taxed, and "tips" the part of it that is tips.
export function paycheck(shifts, payday) {
  const sum = pick => shifts.reduce((total, shift) => total + pick(shiftPay(shift), shift), 0);
  const earned = sum(pay => pay.tips + pay.wages);
  const tipOut = sum(pay => pay.tipOut);
  const gross = Math.max(0, earned - tipOut);
  const year = taxesFor(Number(payday.slice(0, 4)));
  const amounts = {
    tipOut,
    socialSecurity: Math.round(gross * SOCIAL_SECURITY),
    medicare: Math.round(gross * MEDICARE),
    maryland: Math.round(withheld(gross, MARYLAND_DEDUCTION, MARYLAND)),
    federal: Math.round(withheld(gross, year.federalUntaxed, year.federal) / 100) * 100, // whole dollars
    cashTips: sum((pay, shift) => (shift.kind === 'training' ? 0 : shift.cashTips)),
  };
  return {
    earned, gross, amounts,
    tips: Math.max(0, sum(pay => pay.tips) - tipOut),
    paycheck: Object.values(amounts).reduce((left, amount) => left - amount, earned),
  };
}

// Every pay period from the first saved shift to the one being worked, oldest first.
// The one before the current period is always there, so a late receipt has a place.
export function listPeriods(shifts, now) {
  const last = toDay(periodFor(now).end);
  const first = shifts.reduce((end, shift) => Math.min(end, toDay(periodFor(shift.date).end)), last - PERIOD_DAYS);
  const newestFirst = [...shifts].sort((a, b) =>
    b.date.localeCompare(a.date) || (b.start || '').localeCompare(a.start || ''));
  const periods = [];
  for (let end = first; end <= last; end += PERIOD_DAYS) {
    const period = periodFor(toDate(end));
    const stage = end === last ? 'current' : now < period.pastFrom ? 'upcoming' : 'past';
    periods.push({
      ...period, stage,
      shifts: newestFirst.filter(s => s.date >= period.start && s.date <= period.end),
    });
  }
  return periods;
}
