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
// shift is only "empty" once it is over.
export function periodDays(period, now) {
  return Array.from({ length: PERIOD_DAYS }, (_, i) => {
    const date = toDate(toDay(period.start) + i);
    const shifts = period.shifts.filter(s => s.date === date);
    const state = shifts.length ? 'saved' : date < now ? 'empty' : 'ahead';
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

// Groups shifts into the period being worked, the one about to be paid, and the rest.
export function groupByPeriod(shifts, now) {
  const groups = new Map();
  const add = period => {
    if (!groups.has(period.end)) groups.set(period.end, { ...period, shifts: [] });
    return groups.get(period.end);
  };
  const current = add(periodFor(now));
  [...shifts].sort((a, b) => b.date.localeCompare(a.date) || (b.start || '').localeCompare(a.start || ''))
    .forEach(shift => add(periodFor(shift.date)).shifts.push(shift));
  const ended = [...groups.values()].filter(g => g.end < current.end)
    .sort((a, b) => b.end.localeCompare(a.end));
  return {
    current,
    upcoming: ended.filter(g => now < g.pastFrom),
    past: ended.filter(g => now >= g.pastFrom),
  };
}
