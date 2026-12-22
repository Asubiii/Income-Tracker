// Reads work days from the 7shifts calendar in someone's Google Calendar. The browser asks
// Google directly, with view-only access that lasts an hour. Only the days and times are
// kept, on this phone.

// From the Google Cloud console. It isn't a secret. Without one, the calendar is hidden.
export const CLIENT_ID = '125331493016-l87honga5le7kauafdlkgls2orsorn1b.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const API = 'https://www.googleapis.com/calendar/v3/';
const TIME_ZONE = 'America/New_York';
const WAITING = 'tip-tracker-google'; // the sign-in that is under way
const DAY = 86400000;
const DAYS_BACK = 90;
const DAYS_AHEAD = 28;

export const isAvailable = () => Boolean(CLIENT_ID);

// Leaves for Google's sign-in page, which comes back to this page with an answer.
export function connect() {
  const state = crypto.randomUUID();
  localStorage.setItem(WAITING, JSON.stringify({ state, at: Date.now() }));
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: location.origin + location.pathname,
    response_type: 'token',
    scope: SCOPE,
    state,
  });
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
}

// Google's answer from the address bar: { token }, { error } or null. An answer this
// phone didn't ask for in the last 10 minutes is ignored.
export function takeAnswer(hash, now = Date.now()) {
  const answer = new URLSearchParams(hash.replace(/^#/, ''));
  if (!answer.has('state')) return null;
  let waiting = null;
  try { waiting = JSON.parse(localStorage.getItem(WAITING)); } catch { /* treated as none */ }
  localStorage.removeItem(WAITING);
  if (!waiting || waiting.state !== answer.get('state') || now - waiting.at > 600000) return null;
  if (answer.get('access_token')) return { token: answer.get('access_token') };
  return { error: 'Google Calendar wasn’t connected.' };
}

const isShiftCalendar = c => /7shifts/i.test(`${c.summary} ${c.description || ''}`);
const isKpot = c => /kpot/i.test(c.summary);

export function pickCalendars(calendars) {
  const shifts = calendars.filter(isShiftCalendar);
  return shifts.some(isKpot) ? shifts.filter(isKpot) : shifts;
}

// One entry per work day. Two shifts on a day become one, from the first start to the last end.
export function workDays(events) {
  const days = new Map();
  events.filter(e => e.status !== 'cancelled' && e.start?.dateTime && e.end?.dateTime)
    .sort((a, b) => Date.parse(a.start.dateTime) - Date.parse(b.start.dateTime))
    .forEach(e => {
      const date = e.start.dateTime.slice(0, 10);
      const training = /·\s*training\s*$/i.test(e.summary || '');
      const day = days.get(date);
      if (!day) {
        days.set(date, { date, start: e.start.dateTime.slice(11, 16), end: e.end.dateTime.slice(11, 16), training, until: Date.parse(e.end.dateTime) });
        return;
      }
      day.training = day.training && training;
      if (Date.parse(e.end.dateTime) > day.until) {
        day.until = Date.parse(e.end.dateTime);
        day.end = e.end.dateTime.slice(11, 16);
      }
    });
  return [...days.values()].map(({ until, ...day }) => day);
}

async function ask(token, path, query) {
  let response;
  try {
    response = await fetch(`${API}${path}?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error('Google Calendar didn’t answer. Check your connection and try again.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('Google didn’t give access to your calendar. Connect again and allow it.');
  }
  if (!response.ok) throw new Error('Google Calendar had a problem. Try again later.');
  return response.json();
}

async function askAll(token, path, query) {
  const items = [];
  let pageToken;
  do {
    const page = await ask(token, path, { ...query, ...(pageToken && { pageToken }) });
    items.push(...(page.items || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return items;
}

export async function readSchedule(token, now = new Date()) {
  const calendars = pickCalendars(await askAll(token, 'users/me/calendarList', { showHidden: true }));
  if (!calendars.length) {
    throw new Error('There’s no 7shifts calendar in this Google account. In 7shifts, sync your schedule to Google Calendar, then connect again.');
  }
  const local = date => date.toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
  const from = new Date(now.getTime() - DAYS_BACK * DAY);
  const to = new Date(now.getTime() + DAYS_AHEAD * DAY);
  const events = await Promise.all(calendars.map(c =>
    askAll(token, `calendars/${encodeURIComponent(c.id)}/events`, {
      singleEvents: true, maxResults: 2500, timeZone: TIME_ZONE,
      timeMin: from.toISOString(), timeMax: to.toISOString(),
    })));
  // The first and last day may be cut off, so they don't count as covered.
  return {
    updated: local(now),
    from: local(new Date(from.getTime() + DAY)),
    to: local(new Date(to.getTime() - DAY)),
    days: workDays(events.flat()),
  };
}
