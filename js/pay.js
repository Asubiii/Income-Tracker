// Pay rules. Money is in cents, dates are 'YYYY-MM-DD'.

const DAY = 86400000;
const PERIOD_DAYS = 14;
const A_PERIOD_END = '2026-12-20'; // KPOT pay periods end every other Sunday
const PAYDAY_AFTER = 5; // paid the Friday after
const PAST_AFTER = 8; // moves to past paychecks the Monday after payday

// The same for everyone. Changing these also changes the estimates for past shifts.
export const HOURLY_WAGE = 400; // cents
export const TIP_OUT_PERCENT = 6; // of total net sales

// Employee share, set by federal law.
export const SOCIAL_SECURITY = 0.062;
export const MEDICARE = 0.0145;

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
    const wages = Math.round(shift.hours * shift.wage);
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

export function paycheck(shifts) {
  const sum = pick => shifts.reduce((total, shift) => total + pick(shift), 0);
  const total = sum(s => shiftPay(s).total);
  const cashTips = sum(s => (s.kind === 'training' ? 0 : s.cashTips));
  const socialSecurity = Math.round(total * SOCIAL_SECURITY);
  const medicare = Math.round(total * MEDICARE);
  return {
    total, cashTips, socialSecurity, medicare,
    paycheck: total - cashTips - socialSecurity - medicare,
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
