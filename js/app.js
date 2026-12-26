import * as store from './store.js';
import { el, dollars, toCents, shortDate, dayDate } from './dom.js';
import {
  HOURLY_WAGE, TIP_OUT_PERCENT, TRAINING_WAGE, TRAINING_HOURS, today, hoursBetween, shiftPay, paycheck, listPeriods, periodDays, periodFor, taxesFor,
} from './pay.js';
import { scanReceipt } from './scan.js';
import { isComplete, isUnreadable } from './parse.js';
import * as calendar from './calendar.js';
import { emptyCanvases, scanViewer } from './viewer.js';
import { stayUpdated } from './update.js';
import { dotsMenu } from './menu.js';
import { MOST_PAY, refundYears, yearTotals, refund } from './refund.js';

const root = document.getElementById('app');
let account = null;
let receiptUrl = null;
let answer = null; // from Google, waiting for the account to open
let idle = false; // on the home screen with nothing being picked, so a reload loses nothing
let viewing = null; // end date of the pay period on screen, or null for the current one
const BACKUP_REMINDER = 4; // changes since the last backup

function show(...content) {
  if (receiptUrl) { URL.revokeObjectURL(receiptUrl); receiptUrl = null; }
  idle = false;
  emptyCanvases(root);
  root.replaceChildren(...content.flat(Infinity).filter(Boolean));
  window.scrollTo(0, 0);
  const heading = root.querySelector('h1');
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}

// Runs a form's save, with the button disabled and any problem shown in the form.
function submitting(form, work) {
  form.noValidate = true;
  const problem = el('p', { className: 'problem', role: 'alert' });
  form.querySelector('button[type=submit]').before(problem);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    problem.textContent = '';
    button.disabled = true;
    try {
      await work();
    } catch (error) {
      if (error instanceof store.SignedOut) return expired();
      problem.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

// The same top bar on every screen: a title, and at most one way out.
function bar(title, action, onclick) {
  return el('header', { className: 'bar' }, el('h1', {}, title),
    action && el('button', { type: 'button', className: 'link', onclick }, action));
}

const card = (...content) => el('section', { className: 'card' }, content);
const small = (...text) => el('p', { className: 'small' }, text);
const link = (text, onclick) => el('button', { type: 'button', className: 'link', onclick }, text);

function field(label, input) {
  return el('label', { className: 'field' }, el('span', { className: 'label' }, label), input);
}

const amountInput = value => el('input', { type: 'text', inputMode: 'decimal', value });
const pinInput = autocomplete => el('input', {
  type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete, className: 'pin',
});

function expired() {
  store.signOut();
  account = null;
  signInScreen('You’ve been signed out. Sign in again.');
}

function refresh() {
  account = store.load();
}

// Sign in and sign up --------------------------------------------------------

function signInScreen(message) {
  const username = el('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, value: store.lastUser() });
  const pin = pinInput('current-password');
  const form = el('form', {},
    field('Username', username),
    field('4-digit code', pin),
    el('button', { type: 'submit', className: 'main' }, 'Sign in'));
  submitting(form, async () => {
    store.signIn(username.value, pin.value);
    open();
  });
  show(
    bar('Tip Tracker'),
    message && el('p', { role: 'status' }, message),
    card(form),
    link('Create account', () => signUpScreen()));
}

// iPhones clear a website's saved data after a week without a visit, but not for
// sites added to the Home Screen. Those also keep their data apart from Safari's.
function needsHomeScreen() {
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isApple && !navigator.standalone;
}

function signUpScreen(backup) {
  const username = el('input', { type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: false, maxLength: 20, value: backup ? backup.username : '' });
  const pin = pinInput('new-password');
  const again = pinInput('new-password');
  const form = el('form', {},
    field('Username', username),
    el('div', { className: 'pair' }, field('4-digit code', pin), field('Repeat code', again)),
    el('button', { type: 'submit', className: 'main' }, 'Create account'));
  submitting(form, async () => {
    if (pin.value !== again.value) throw new Error('The two codes don’t match.');
    store.signUp(username.value, pin.value, backup);
    open();
  });
  show(
    bar(backup ? 'Load backup' : 'Create account'),
    backup && el('p', {}, `Your backup has ${count(backup.shifts.length)}. Pick a code for this phone.`),
    card(form),
    small(
      needsHomeScreen() && 'On iPhone, first tap Share, then Add to Home Screen, and sign up from there, or Safari may erase your shifts. ',
      'Shifts are saved only on this phone. Without a backup, they’re lost if you clear your browser or forget your code.'),
    !backup && el('div', { className: 'links' },
      store.hasAccounts() && link('Sign in', () => signInScreen()),
      backupPicker('Load backup', 'link', signUpScreen)));
}

// Backups --------------------------------------------------------------------

const count = n => (n === 1 ? '1 shift' : `${n} shifts`);

function backupPicker(label, className, onLoaded) {
  const problem = el('p', { className: 'problem', role: 'alert' });
  const picker = el('input', { type: 'file', accept: '.json,application/json', className: 'hidden', onchange: async () => {
    const [file] = picker.files;
    if (!file) return;
    problem.textContent = '';
    try {
      onLoaded(store.readBackup(await file.text()));
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      problem.textContent = error.message;
    }
    picker.value = '';
  } });
  return [el('label', { className }, picker, label), problem];
}

// Phones get the share sheet, which offers Files, email and so on. Others download.
async function saveBackup() {
  const file = new File([store.makeBackup(account)], `tip-tracker-${account.username}-${today()}.json`,
    { type: 'application/json' });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (error) {
      if (error.name === 'AbortError') return false;
      throw new Error('Your phone couldn’t share the backup. Try again.');
    }
  } else {
    const link = el('a', { href: URL.createObjectURL(file), download: file.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }
  store.markBackedUp();
  refresh();
  return true;
}

function backupButton(className) {
  const status = el('p', { className: 'small', role: 'status' });
  const button = el('button', { type: 'button', className, onclick: async () => {
    try {
      if (await saveBackup()) status.textContent = 'Backup saved.';
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      status.textContent = error.message;
    }
  } }, 'Save backup');
  return [button, status];
}

// Home -----------------------------------------------------------------------

function line(label, value) {
  return el('div', { className: 'line' }, el('dt', {}, label), el('dd', {}, value));
}

// Two rows of seven days: green when a shift is saved, red when one is missing.
function dayGrid(period) {
  const says = { saved: 'shift saved', empty: 'no shift saved', off: 'day off', planned: 'scheduled', ahead: 'not over yet' };
  const marks = { saved: '\u2713', empty: '\u2715' };
  return el('div', { className: 'calendar' },
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(name =>
      el('span', { className: 'small', 'aria-hidden': 'true' }, name)),
    periodDays(period, today(), account.schedule).map(({ date, shifts, state }) => {
      const content = [
        el('span', {}, String(Number(date.slice(8)))),
        el('span', { className: 'mark' }, marks[state] || ''),
      ];
      const label = { className: `day ${state}`, 'aria-label': `${dayDate(date)}, ${says[state]}` };
      return date > today() ? el('span', { ...label, role: 'img' }, content)
        : el('button', { ...label, type: 'button', onclick: () => shiftScreen(shifts[0] || planned(date)) }, content);
    }));
}

const DEDUCTION_NAMES = {
  tipOut: 'Tip-out',
  socialSecurity: 'Social Security',
  medicare: 'Medicare',
  maryland: 'Maryland tax',
  federal: 'Federal tax',
  cashTips: 'Cash tips',
};
const deductionNames = Object.entries(DEDUCTION_NAMES);
const estimate = period => paycheck(period.shifts, period.payday);

function details(period) {
  const { earned, amounts } = estimate(period);
  return el('details', {}, el('summary', {}, 'Details'),
    period.shifts.length > 0 && el('ul', { className: 'rows' }, period.shifts.map(shift =>
      el('li', {}, el('button', { type: 'button', className: 'line', onclick: () => shiftScreen(shift) },
        el('span', {}, dayDate(shift.date)), el('span', {}, dollars(shiftPay(shift).tips + shiftPay(shift).wages)))))),
    el('dl', { className: 'rows' },
      line('Total earned', dollars(earned)),
      deductionNames.map(([name, label]) => line(label, dollars(-amounts[name])))));
}

// The fine print. It sits below the first screenful, so it's only seen by scrolling down.
function about() {
  const part = (title, text) => [el('h3', {}, title), small(text)];
  return el('footer', { className: 'about' },
    el('h2', {}, 'About'),
    part('Receipt photos', CAMERA_TIP),
    part('Shift total', `Card tips, gratuity and cash tips, minus a ${TIP_OUT_PERCENT}% tip-out on total net sales, plus ${dollars(HOURLY_WAGE)} an hour. Training shifts are ${dollars(TRAINING_WAGE)} an hour.`),
    part('Paycheck', 'An estimate: everything you earned, minus tip-out, taxes and cash tips. Cash tips come out because you already have them. Social Security is 6.2% and Medicare is 1.45%.'),
    part('Income tax', 'Maryland tax is 4.75% after the standard deduction, with no exemptions. Federal tax assumes you’re single with nothing extra on your W-4. County tax isn’t taken out of checks, but you may owe it when you file. Tax refund in the \u22ee menu counts it.'),
    part('Calendar', `Green days have a saved shift and red days are missing one. ${account.schedule
      ? 'Days off stay gray, going by your 7shifts calendar.' : 'Days off are red too.'}`),
    part('Pay periods', 'Two weeks ending on a Sunday, paid the following Friday.'));
}

// A new shift for a day, with the calendar's times when it has them.
function planned(date) {
  const day = account.schedule?.days.find(d => d.date === date);
  return { date, ...(day && { start: day.start, end: day.end, kind: day.training ? 'training' : 'tipped' }) };
}

const STAGES = { current: 'Current paycheck', upcoming: 'Upcoming paycheck', past: 'Past paycheck' };

const menuItem = (text, onclick) => el('button', { type: 'button', className: 'line item', onclick }, text);

function homeScreen() {
  const periods = listPeriods(account.shifts, today());
  const found = periods.findIndex(p => p.end === viewing);
  const index = found < 0 ? periods.length - 1 : found;
  const period = periods[index];
  const arrow = (step, symbol, label) => el('button', {
    type: 'button', className: 'arrow', 'aria-label': label, disabled: !periods[index + step],
    onclick: () => { viewing = periods[index + step].end; homeScreen(); },
  }, symbol);
  const menu = dotsMenu('Menu',
    menuItem('Tax refund', () => refundScreen()),
    menuItem('Type in a shift', () => shiftScreen({})),
    calendar.isAvailable() && menuItem(account.schedule ? 'Update calendar' : 'Connect calendar', calendar.connect),
    menuItem('Settings', settingsScreen),
    menuItem('Reset', resetScreen));
  show(el('div', { className: 'screen' },
    el('header', { className: 'bar' }, el('h1', {}, 'Tip Tracker'), menu),
    card(
      el('div', { className: 'period' },
        arrow(-1, '\u2039', 'Earlier pay period'),
        el('div', {},
          el('h2', {}, STAGES[period.stage]),
          small(`${shortDate(period.start)} – ${shortDate(period.end)}, paid ${shortDate(period.payday)}`)),
        arrow(1, '\u203a', 'Later pay period')),
      el('p', { className: 'figure' }, dollars(estimate(period).paycheck)),
      dayGrid(period),
      details(period)),
    photoPicker('Choose receipt photos'),
    account.unsaved >= BACKUP_REMINDER && el('div', { className: 'links' }, backupButton('link'))),
  about());
  idle = true;
}

// Tax refund -----------------------------------------------------------------

// Opens on last year until the April 15 deadline, when there is one to file.
function refundScreen(chosen) {
  const now = today();
  const periods = listPeriods(account.shifts, now);
  const years = refundYears(periods, now);
  if (!years.length) {
    show(bar('Tax refund', 'Done', homeScreen),
      el('p', {}, 'Your estimate shows up here once a pay period with saved shifts is over.'));
    return;
  }
  const thisYear = Number(now.slice(0, 4));
  const filing = thisYear - (now.slice(5) <= '04-15' ? 1 : 0);
  const year = chosen || (years.includes(filing) ? filing : years.at(-1));
  const index = years.indexOf(year);
  const arrow = (step, symbol, label) => el('button', {
    type: 'button', className: 'arrow', 'aria-label': label, disabled: !years[index + step],
    onclick: () => refundScreen(years[index + step]),
  }, symbol);
  const { checks, left, soFar, full } = yearTotals(periods, year, now);
  const saved = account.refund?.[year] || {};

  const verdict = el('h3', {});
  const figure = el('p', { className: 'figure' });
  const note = el('p', { className: 'small' });
  const rows = el('div', { className: 'group' });
  const problem = el('p', { className: 'problem', role: 'alert' });
  const result = n => (n < 0 ? 'owed' : 'refund');

  function update(answers) {
    const r = refund(year, full, answers);
    const stopped = refund(year, soFar, answers);
    const tooMuch = r.pay > MOST_PAY;
    verdict.textContent = tooMuch ? '' : r.total < 0 ? 'You may owe' : 'Estimated refund';
    figure.textContent = tooMuch ? '' : dollars(Math.abs(r.total));
    note.textContent = tooMuch ? 'This estimate only works for pay up to $100,000 a year.'
      : left ? `If your ${left} remaining ${year} paychecks are like your ${checks === 1 ? 'first one' : `first ${checks}`}.` : '';
    rows.replaceChildren(...(tooMuch ? [] : [
      el('dl', { className: 'rows' },
        line(`Federal ${result(r.federal)}`, dollars(Math.abs(r.federal))),
        line(`Maryland ${result(r.maryland)}`, dollars(Math.abs(r.maryland))),
        left > 0 && line(`If you stopped now, ${result(stopped.total)}`, dollars(Math.abs(stopped.total)))),
      el('details', {}, el('summary', {}, 'Details'), el('dl', { className: 'rows' },
        line('Taxable pay', dollars(r.pay)),
        line('Tips deducted from federal', dollars(r.tipDeduction)),
        line('Federal withheld', dollars(r.federalWithheld)),
        line('Federal tax', dollars(-r.federalOwed)),
        line('Maryland withheld', dollars(r.marylandWithheld)),
        line('Maryland tax', dollars(-r.stateOwed)),
        line('County tax', dollars(-r.countyOwed)))),
    ]));
  }

  const money = cents => (cents ? (cents / 100).toFixed(2) : '');
  const dependent = el('select', {}, el('option', { value: '' }, 'No'), el('option', { value: 'yes' }, 'Yes'));
  dependent.value = saved.dependent ? 'yes' : '';
  const other = Object.fromEntries(['pay', 'federal', 'maryland'].map(name =>
    [name, amountInput(money(saved.other?.[name]))]));
  function answer() {
    const amounts = Object.entries(other).map(([name, input]) => [name, input.value.trim() ? toCents(input.value) : 0]);
    problem.textContent = amounts.some(([, n]) => n === null) ? 'Enter dollar amounts, or leave them empty.' : '';
    if (problem.textContent) return;
    const answers = { dependent: dependent.value === 'yes', other: Object.fromEntries(amounts) };
    try {
      store.saveRefund(year, answers);
      refresh();
      update(answers);
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      problem.textContent = error.message;
    }
  }

  const part = (title, text) => [el('h3', {}, title), small(text)];
  show(bar('Tax refund', 'Done', homeScreen),
    card(
      el('div', { className: 'period' },
        arrow(-1, '\u2039', 'Earlier year'),
        el('div', {}, el('h2', {}, String(year)), small(checks === 1 ? '1 paycheck' : `${checks} paychecks`)),
        arrow(1, '\u203a', 'Later year')),
      el('div', { className: 'verdict', role: 'status' }, verdict, figure, note),
      rows),
    el('form', { oninput: answer, onsubmit: event => event.preventDefault() },
      field('Can someone claim you as a dependent?', dependent),
      el('details', { className: 'card', open: Boolean(saved.other?.pay) }, el('summary', {}, `Other jobs in ${year}`), el('div', { className: 'group' },
        field('Total pay before taxes', other.pay),
        el('div', { className: 'pair' }, field('Federal withheld', other.federal), field('Maryland withheld', other.maryland)))),
      problem),
    el('footer', { className: 'about' },
      el('h2', {}, 'About'),
      part('What it assumes', 'You’re single, live in Montgomery County all year and take the standard deduction. It uses your saved shifts, so go by your W-2 when you file.'),
      part('Tips', 'Tips you keep, up to $25,000, come off your federal pay through 2028. Gratuity added automatically, like for a large party, doesn’t count, but it’s included here because receipts don’t say which is which. Maryland taxes all tips.'),
      part('Maryland', `Below about ${dollars(taxesFor(year).federalUntaxed).replace('.00', '')} for the year you owe nothing and get back everything withheld. At or above it you owe state and county tax, and checks don’t take out county tax.`),
      part('Not counted', 'Social Security and Medicare don’t come back. Credits, like the one for low earners 25 to 64, could make your refund bigger.')));
  update(saved);
}

// Google Calendar ------------------------------------------------------------

async function calendarScreen({ token, error }) {
  show(bar('Google Calendar'), el('p', { role: 'status' }, 'Reading your shifts'), el('div', { className: 'progress' }));
  try {
    if (error) throw new Error(error);
    store.saveSchedule(await calendar.readSchedule(token));
    refresh();
    homeScreen();
  } catch (problem) {
    if (problem instanceof store.SignedOut) return expired();
    show(bar('Google Calendar', 'Cancel', homeScreen),
      el('p', { role: 'alert' }, problem.message),
      el('button', { type: 'button', className: 'main', onclick: calendar.connect }, 'Try again'));
  }
}

function calendarSettings() {
  const { schedule } = account;
  return el('details', { className: 'card' }, el('summary', {}, 'Google Calendar'), el('div', { className: 'group' },
    small(schedule ? `Last updated ${shortDate(schedule.updated)}.`
      : 'Uses your 7shifts calendar to mark the days you worked. Only the days and times are kept, on this phone.'),
    el('button', { type: 'button', className: 'main', onclick: calendar.connect }, schedule ? 'Update calendar' : 'Connect calendar'),
    schedule && link('Disconnect', () => {
      store.saveSchedule(null);
      refresh();
      settingsScreen();
    })));
}

// Scanning -------------------------------------------------------------------

// Websites can't remove "Take Photo" from an iPhone's photo menu, and what it takes is
// too soft to read. So the About section and the "too blurry" screen say to use the Camera app.
const CAMERA_TIP = 'Take the photo in your Camera app, then choose it here. “Take Photo” on this site comes out blurry.';

function photoPicker(label) {
  const picker = el('input', { type: 'file', accept: 'image/*', multiple: true, className: 'hidden', onchange: () => {
    const files = [...picker.files];
    if (files.length === 1) scanScreen(files[0]);
    else if (files.length) importScreen(files);
  } });
  return el('label', { className: 'main' }, picker, label);
}

function unreadableScreen(scan) {
  show(
    bar('Photo too blurry', 'Cancel', homeScreen),
    el('p', {}, 'Lay the receipt flat in good light and get all of it in the picture.'),
    el('p', {}, CAMERA_TIP),
    photoPicker('Choose another photo'),
    link('Type it in', () => shiftScreen({}, scan)));
}

async function scanScreen(file) {
  const status = el('p', { role: 'status' }, 'Opening your photo');
  const viewer = scanViewer();
  let cancelled = false;
  show(
    bar('Reading receipt', 'Cancel', () => { cancelled = true; homeScreen(); }),
    viewer.node,
    status);
  try {
    const scan = withSchedule(await scanReceipt(file, (text, picture = {}) => {
      status.textContent = text;
      if (!cancelled) viewer.show(picture);
    }));
    if (cancelled) return;
    if (isUnreadable(scan)) unreadableScreen(scan);
    else shiftScreen({}, scan);
  } catch (error) {
    if (cancelled) return;
    console.error(error);
    shiftScreen({}, null, error.message);
  }
}

// When the receipt's times couldn't be read, the calendar's are offered to check.
function withSchedule(scan) {
  const day = !scan.times.start && account.schedule?.days.find(d => d.date === scan.date.value);
  return day ? { ...scan, times: { start: day.start, end: day.end, sure: false } } : scan;
}

// Several receipts at once: read them all, then one list to save or check.
async function importScreen(files) {
  const title = el('p', { role: 'status' });
  const status = el('p', { className: 'small' }, 'Opening your photos');
  const viewer = scanViewer();
  let cancelled = false;
  show(
    bar('Reading receipts', 'Cancel', () => { cancelled = true; homeScreen(); }),
    title, viewer.node, status);
  // Keeps the screen on, since a locked phone stops reading. Not every browser can.
  const awake = await navigator.wakeLock?.request('screen').catch(() => null);
  const items = [];
  for (const [i, file] of files.entries()) {
    if (cancelled) break;
    title.textContent = `Receipt ${i + 1} of ${files.length}`;
    try {
      items.push({ scan: withSchedule(await scanReceipt(file, (text, picture = {}) => {
        status.textContent = text;
        if (!cancelled) viewer.show(picture);
      })) });
    } catch (error) {
      console.error(error);
      items.push({ problem: error.message });
    }
  }
  awake?.release().catch(() => {});
  if (!cancelled) importList(items);
}

function shiftFrom(scan) {
  const { start, end } = scan.times;
  return {
    date: scan.date.value, kind: 'tipped', start, end, hours: hoursBetween(start, end),
    netSales: scan.netSales.value, cardTips: scan.cardTips.value, cashTips: scan.cashTips.value,
  };
}

// "ready" can be saved as read. "check" needs a look first, also when the day already
// has a different shift. "others" are the shifts from receipts higher up in the list.
function importState({ scan, done }, others) {
  if (done) return 'saved';
  if (!scan) return 'unread';
  const same = s => s.date === scan.date.value && ['netSales', 'cardTips', 'cashTips'].every(key => s[key] === scan[key].value);
  if (account.shifts.some(same)) return 'saved';
  if (others.some(same)) return 'repeat';
  const sameDay = [...account.shifts, ...others].filter(s => s.date === scan.date.value);
  if (isUnreadable(scan)) return 'unread';
  return isComplete(scan) && !scan.otherTips && !sameDay.length ? 'ready' : 'check';
}

function importList(items) {
  const says = { saved: 'Saved', repeat: 'Same receipt', unread: 'Too blurry', check: 'Check' };
  const found = [];
  const states = items.map(item => {
    const state = importState(item, found);
    if (state === 'ready') found.push(shiftFrom(item.scan));
    return state;
  });
  const ready = items.filter((item, i) => states[i] === 'ready');
  const back = () => importList(items);
  const problem = el('p', { className: 'problem', role: 'alert' });
  const save = () => {
    try {
      ready.forEach(item => {
        store.saveShift(shiftFrom(item.scan));
        item.done = true;
      });
      refresh();
      if (states.some(s => s === 'check' || s === 'unread')) back();
      else homeScreen();
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      problem.textContent = error.message;
    }
  };
  show(
    bar('Receipts', 'Done', homeScreen),
    card(
      el('ul', { className: 'rows' }, items.map((item, i) => {
        const { scan } = item;
        const row = [
          el('span', {}, scan?.date.value ? dayDate(scan.date.value) : `Receipt ${i + 1}`),
          el('span', { className: states[i] === 'check' || states[i] === 'unread' ? 'flag' : '' },
            item.problem && states[i] === 'unread' ? 'Not read' : says[states[i]] || dollars(shiftPay(shiftFrom(scan)).total)),
        ];
        return el('li', {}, states[i] === 'saved' || states[i] === 'repeat' ? el('div', { className: 'line' }, row)
          : el('button', { type: 'button', className: 'line', onclick: () =>
            shiftScreen({}, scan, item.problem, saved => { if (saved) item.done = true; back(); }) }, row));
      })),
      problem,
      ready.length > 0 && el('button', { type: 'button', className: 'main', onclick: save }, `Save ${count(ready.length)}`)),
    states.some(s => s === 'check' || s === 'unread') && small('Tap a yellow one to check it or type it in.'));
}

// Add, check or edit a shift -------------------------------------------------

// "leave" is told whether the shift was saved. Without it, both ways out go home.
function shiftScreen(shift, scan, message, leave = homeScreen) {
  const editing = Boolean(shift.id);
  const money = cents => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2));
  const from = (key, scanned) => (scan ? scanned.value : shift[key]);

  const inputs = {
    date: el('input', { type: 'date', max: today(), value: (scan ? scan.date.value : shift.date) || '' }),
    start: el('input', { type: 'time', value: (scan ? scan.times.start : shift.start) || '' }),
    end: el('input', { type: 'time', value: (scan ? scan.times.end : shift.end) || '' }),
    hours: amountInput(shift.hours ?? ''),
    netSales: amountInput(money(from('netSales', scan?.netSales))),
    cardTips: amountInput(money(from('cardTips', scan?.cardTips))),
    cashTips: amountInput(money(from('cashTips', scan?.cashTips))),
  };
  const training = el('input', { type: 'checkbox', checked: shift.kind === 'training' });

  // Fields the scan couldn't confirm are marked until the person changes them.
  const checks = scan ? {
    date: scan.date.sure, start: scan.times.sure, end: scan.times.sure,
    netSales: scan.netSales.sure, cardTips: scan.cardTips.sure, cashTips: scan.cashTips.sure,
  } : {};
  const row = (name, label) => {
    const node = field(label, inputs[name]);
    if (checks[name] === false) {
      const flag = el('span', { className: 'flag' }, 'Check');
      node.classList.add('check');
      node.firstChild.append(flag);
      inputs[name].addEventListener('input', () => { node.classList.remove('check'); flag.remove(); }, { once: true });
    }
    return node;
  };

  const tipped = el('div', { className: 'group' },
    row('netSales', 'Total net sales'),
    el('div', { className: 'pair' }, row('cardTips', 'Card tips + gratuity'), row('cashTips', 'Cash tips')));
  const total = el('output', { className: 'total' });

  function read() {
    const isTraining = training.checked;
    const amount = name => (isTraining ? 0 : toCents(inputs[name].value));
    return {
      id: shift.id,
      date: inputs.date.value,
      kind: isTraining ? 'training' : 'tipped',
      start: inputs.start.value,
      end: inputs.end.value,
      hours: Number(inputs.hours.value.trim() || NaN),
      netSales: amount('netSales'),
      cardTips: amount('cardTips'),
      cashTips: amount('cashTips'),
    };
  }

  function problemWith(s) {
    if (!s.date) return 'Add the date of the shift.';
    if (s.date > today()) return 'That date is in the future.';
    if (!(s.hours > 0 && s.hours <= 24)) return 'Add your start and end times, or type the hours.';
    if (s.netSales === null) return 'Enter total net sales as a dollar amount.';
    if (s.cardTips === null) return 'Enter card tips as a dollar amount.';
    if (s.cashTips === null) return 'Enter cash tips as a dollar amount, or 0.';
    return '';
  }

  function update() {
    tipped.hidden = training.checked;
    const s = read();
    if (problemWith(s)) { total.replaceChildren(); return; }
    const pay = shiftPay(s);
    total.replaceChildren(...[
      pay.tipOut > 0 && el('span', { className: 'line small' }, el('span', {}, 'Earned'), el('span', {}, dollars(pay.tips + pay.wages))),
      pay.tipOut > 0 && el('span', { className: 'line small' }, el('span', {}, 'Tip-out'), el('span', {}, dollars(-pay.tipOut))),
      el('span', { className: 'line' }, el('strong', {}, 'Shift total'), el('strong', {}, dollars(pay.total))),
    ].filter(Boolean));
  }
  const fillHours = () => {
    const hours = hoursBetween(inputs.start.value, inputs.end.value);
    if (hours !== null) inputs.hours.value = hours;
  };
  // Ticking "Training shift" fills in the usual hours if there are none. Unticking takes them out.
  let filledHours = false;
  const fillTraining = () => {
    const hours = inputs.hours.value.trim();
    if (training.checked && !hours) {
      inputs.hours.value = TRAINING_HOURS;
      filledHours = true;
    } else if (!training.checked && filledHours && hours === String(TRAINING_HOURS) && !inputs.end.value) {
      inputs.hours.value = '';
    }
  };
  if (!editing) fillHours();
  fillTraining();
  training.addEventListener('input', fillTraining);
  inputs.start.addEventListener('input', fillHours);
  inputs.end.addEventListener('input', fillHours);

  const form = el('form', { oninput: update },
    el('div', { className: 'pair' }, row('date', 'Date'), row('hours', 'Hours')),
    el('div', { className: 'pair' }, row('start', 'Start'), row('end', 'End')),
    tipped,
    el('label', { className: 'tick' }, training, 'Training shift'),
    total,
    el('button', { type: 'submit', className: 'main' }, editing ? 'Save changes' : 'Save shift'));

  let repeatAllowed = false;
  submitting(form, async () => {
    const s = read();
    const problem = problemWith(s);
    if (problem) throw new Error(problem);
    const sameDay = account.shifts.some(o => o.id !== s.id && o.date === s.date);
    if (sameDay && !repeatAllowed) {
      repeatAllowed = true;
      throw new Error(`You already have a shift on ${dayDate(s.date)}. If this is a second one, tap save again.`);
    }
    store.saveShift(s);
    refresh();
    viewing = periodFor(s.date).end;
    leave(true);
  });

  let removing = false;
  const remove = editing && el('button', { type: 'button', className: 'link', onclick: async () => {
    if (!removing) { removing = true; remove.textContent = 'Tap again to delete'; return; }
    remove.disabled = true;
    try {
      store.deleteShift(shift.id);
      refresh();
      homeScreen();
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      remove.disabled = false;
      remove.textContent = error.message;
    }
  } }, 'Delete shift');

  const unsure = Object.values(checks).some(sure => !sure);
  const image = scan && scan.image && URL.createObjectURL(scan.image);
  show(
    bar(editing ? 'Edit shift' : scan ? 'Check shift' : 'Add shift', 'Cancel', () => leave(false)),
    message && el('p', { role: 'alert' }, message),
    scan && el('p', {}, unsure ? 'Compare the yellow boxes with your receipt.' : 'Compare these with your receipt.'),
    scan && scan.otherTips > 0 && el('p', {},
      `The receipt also shows ${dollars(scan.otherTips)} in other tips. Add it to card tips if it’s paid to you.`),
    image && el('details', { className: 'card' }, el('summary', {}, 'Show receipt'),
      el('img', { src: image, alt: 'Your receipt, straightened' })),
    card(form),
    remove);
  receiptUrl = image || null;
  update();
}

// Settings -------------------------------------------------------------------

function resetScreen() {
  const shifts = account.shifts.length;
  const form = el('form', {},
    el('p', {}, `This erases ${shifts ? `your ${count(shifts)}, ` : ''}your connected calendar and your tax refund answers from this phone. It can’t be undone.`),
    small('Your username and code stay the same.'),
    shifts > 0 && backupButton('link'),
    el('button', { type: 'submit', className: 'main' }, 'Erase everything'));
  submitting(form, async () => {
    store.reset();
    viewing = null;
    refresh();
    homeScreen();
  });
  show(bar('Reset your data?', 'Cancel', homeScreen), form);
}

function settingsScreen() {
  const oldPin = pinInput('current-password');
  const newPin = pinInput('new-password');
  const pinForm = el('form', {},
    el('div', { className: 'pair' }, field('Current code', oldPin), field('New code', newPin)),
    el('button', { type: 'submit', className: 'main' }, 'Change code'));
  submitting(pinForm, async () => {
    store.changePin(oldPin.value, newPin.value);
    pinForm.replaceChildren(el('p', { role: 'status' }, 'Your code is changed.'));
  });

  const deletePin = pinInput('current-password');
  const deleteForm = el('form', {},
    small('This erases every shift on this account. It can’t be undone.'),
    field('4-digit code', deletePin),
    el('button', { type: 'submit', className: 'main' }, 'Delete account'));
  submitting(deleteForm, async () => {
    store.deleteAccount(deletePin.value);
    account = null;
    signInScreen('Your account and shifts are deleted.');
  });

  show(
    bar('Settings', 'Done', homeScreen),
    card(el('h2', {}, 'Backup'),
      small('Shifts are only on this phone. Use a backup file to move them to another one. Anyone with the file can read it.'),
      backupButton('main'),
      backupPicker('Load backup', 'link', backup => {
        store.mergeBackup(backup);
        refresh();
        homeScreen();
      })),
    calendar.isAvailable() && calendarSettings(),
    el('details', { className: 'card' }, el('summary', {}, 'Change code'), pinForm),
    el('details', { className: 'card' }, el('summary', {}, 'Delete account'), deleteForm),
    link(`Sign out ${account.username}`, () => {
      store.signOut();
      account = null;
      signInScreen();
    }),
    small('Not made by or connected to KPOT. ', el('a', { href: 'privacy.html' }, 'Privacy')));
}

// Start ----------------------------------------------------------------------

function open() {
  viewing = null;
  refresh();
  if (!answer) return homeScreen();
  const reply = answer;
  answer = null;
  calendarScreen(reply);
}

function begin() {
  try {
    if (location.hash) {
      answer = calendar.takeAnswer(location.hash);
      history.replaceState(null, '', location.pathname); // keeps access out of the history
    }
    if (store.isSignedIn()) open();
    else if (store.hasAccounts()) signInScreen();
    else signUpScreen();
  } catch (error) {
    if (error instanceof store.SignedOut) return expired();
    show(bar('Tip Tracker'), el('p', { role: 'alert' }, error.message));
  }
}

// Choosing a photo can leave the site and come back, which must not reload it.
document.addEventListener('click', event => {
  if (event.target.matches('input[type=file]')) idle = false;
}, true);

begin();
stayUpdated(() => idle);
