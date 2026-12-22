import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
globalThis.localStorage = {
  getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k),
};
const { workDays, pickCalendars, takeAnswer, readSchedule } = await import('../js/calendar.js');
const { periodDays, periodFor } = await import('../js/pay.js');

const event = (start, end, summary = 'Sam Lee · Server') => ({ summary, start: { dateTime: start }, end: { dateTime: end } });

test('two shifts on a day become one, and all-day events are skipped', () => {
  assert.deepEqual(workDays([
    event('2026-12-14T16:00:00-05:00', '2026-12-15T00:30:00-05:00'),
    event('2026-12-14T11:00:00-05:00', '2026-12-14T16:00:00-05:00'),
    event('2026-12-08T11:00:00-05:00', '2026-12-08T16:00:00-05:00', 'Sam Lee · 11am - 4pm · Training'),
    { summary: 'Time off', start: { date: '2026-12-16' }, end: { date: '2026-12-17' } },
  ]), [
    { date: '2026-12-08', start: '11:00', end: '16:00', training: true },
    { date: '2026-12-14', start: '11:00', end: '00:30', training: false },
  ]);
});

test('only the 7shifts calendar is read, and KPOT wins over another job', () => {
  const kpot = { summary: 'KPOT: Sam Lee', description: 'Schedule from app.7shifts.com' };
  const cafe = { summary: 'Cafe: Sam Lee', description: 'Schedule from app.7shifts.com' };
  const own = { summary: 'KPOT birthday dinner' };
  assert.deepEqual(pickCalendars([own, cafe, kpot]), [kpot]);
  assert.deepEqual(pickCalendars([own, cafe]), [cafe]);
  assert.deepEqual(pickCalendars([own]), []);
});

test('an answer from Google only counts if this phone just asked for it', () => {
  const ask = () => data.set('tip-tracker-google', JSON.stringify({ state: 'abc', at: 1000 }));
  assert.equal(takeAnswer('#access_token=t&state=abc', 2000), null);
  ask(); assert.deepEqual(takeAnswer('#access_token=t&state=abc', 2000), { token: 't' });
  assert.equal(takeAnswer('#access_token=t&state=abc', 2000), null);
  ask(); assert.equal(takeAnswer('#access_token=t&state=other', 2000), null);
  ask(); assert.equal(takeAnswer('#access_token=t&state=abc', 700000), null);
  ask(); assert.ok(takeAnswer('#error=access_denied&state=abc', 2000).error);
  assert.equal(takeAnswer(''), null);
});

test('the schedule follows every page and says which days it covers', async () => {
  globalThis.fetch = async (url, { headers }) => {
    assert.equal(headers.Authorization, 'Bearer t');
    const u = new URL(url);
    const body = u.pathname.endsWith('calendarList')
      ? { items: [{ id: 'a@b', summary: 'KPOT', description: '7shifts' }] }
      : u.searchParams.get('pageToken')
        ? { items: [event('2026-12-22T16:00:00-05:00', '2026-12-22T22:30:00-05:00')] }
        : { items: [event('2026-12-20T16:00:00-05:00', '2026-12-20T22:30:00-05:00')], nextPageToken: 'p' };
    return { ok: true, status: 200, json: async () => body };
  };
  const schedule = await readSchedule('t', new Date('2026-12-22T17:00:00Z'));
  assert.deepEqual(schedule.days.map(d => d.date), ['2026-12-20', '2026-12-22']);
  assert.deepEqual([schedule.from, schedule.updated, schedule.to], ['2026-09-24', '2026-12-22', '2027-01-18']);
});

test('with a schedule, only missed work days are red', () => {
  const period = { ...periodFor('2026-12-22'), shifts: [{ date: '2026-12-21' }] };
  const schedule = { from: '2026-12-01', to: '2027-01-18', days: ['2026-12-21', '2026-12-22', '2026-12-26'].map(date => ({ date })) };
  const states = s => periodDays(period, '2026-12-24', s).slice(0, 6).map(d => d.state).join(' ');
  assert.equal(states(), 'saved empty empty ahead ahead ahead');
  assert.equal(states(schedule), 'saved empty off ahead ahead planned');
});
