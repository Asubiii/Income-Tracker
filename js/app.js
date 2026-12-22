import * as store from './store.js';
import { el, dollars, toCents, shortDate, dayDate, clock } from './dom.js';
import {
  HOURLY_WAGE, TIP_OUT_PERCENT, today, hoursBetween, shiftPay, paycheck, groupByPeriod, periodDays,
} from './pay.js';
import { scanReceipt } from './scan.js';
import { isUnreadable } from './parse.js';

const root = document.getElementById('app');
let account = null;
let receiptUrl = null;
const BACKUP_REMINDER = 4; // changes since the last backup

function show(...content) {
  if (receiptUrl) { URL.revokeObjectURL(receiptUrl); receiptUrl = null; }
  root.replaceChildren(...content.flat().filter(Boolean));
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

function field(label, input, note) {
  return el('label', { className: 'field' }, el('span', { className: 'label' }, label), input,
    note && el('span', { className: 'note' }, note));
}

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
    el('header', { className: 'intro' },
      el('h1', {}, 'Tip Tracker'),
      el('p', {}, message || 'Snap your shift receipt and see what your next paycheck should be.')),
    el('section', { className: 'slip' }, form),
    el('button', { className: 'quiet', onclick: () => signUpScreen() }, 'First time here? Create an account'),
    backupPicker('Moving from another phone? Load a backup', signUpScreen));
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
    field('Username', username, 'A nickname works. You don’t need your real name.'),
    field('Pick a 4-digit code', pin, 'Don’t reuse your phone or bank code.'),
    field('Type the code again', again),
    el('button', { type: 'submit', className: 'main' }, 'Create account'));
  submitting(form, async () => {
    if (pin.value !== again.value) throw new Error('The two codes don’t match.');
    store.signUp(username.value, pin.value, backup);
    open();
  });
  show(
    el('header', { className: 'intro' }, el('h1', {}, 'Create your account'),
      backup && el('p', {}, `Your backup has ${count(backup.shifts.length)}. Pick a code for this phone.`)),
    needsHomeScreen() && el('section', { className: 'notice' },
      el('h2', {}, 'On an iPhone, do this first'),
      el('p', {}, 'Tap Share, then Add to Home Screen, and open Tip Tracker from there. Otherwise your iPhone can erase your shifts if you don’t open the site for a week.')),
    el('section', { className: 'slip' }, form),
    el('section', { className: 'facts' },
      el('h2', {}, 'Good to know'),
      el('ul', {},
        el('li', {}, 'Your shifts are saved only in this browser on this phone. Nobody else gets a copy.'),
        el('li', {}, 'Clearing your browser data or losing this phone erases them, so save a backup now and then.'),
        el('li', {}, 'Nobody can look up or reset a forgotten code. You can start again from a backup.'),
        el('li', {}, 'The code keeps nosy friends out. It isn’t strong protection, so keep your phone locked.'))),
    el('button', { className: 'quiet', onclick: () => signInScreen() }, 'I already have an account'));
}

// Backups --------------------------------------------------------------------

const count = n => (n === 1 ? '1 shift' : `${n} shifts`);

function backupPicker(label, onLoaded) {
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
  return el('div', {}, el('label', { className: 'quiet button' }, picker, label), problem);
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
  const status = el('p', { role: 'status' });
  const button = el('button', { className, onclick: async () => {
    try {
      if (await saveBackup()) status.textContent = 'Backup saved. Keep the file somewhere other than this phone.';
    } catch (error) {
      if (error instanceof store.SignedOut) { expired(); return; }
      status.textContent = error.message;
    }
  } }, 'Save a backup');
  return [button, status];
}

// Home -----------------------------------------------------------------------

function line(label, value, className) {
  return el('div', { className: `line ${className || ''}` }, el('dt', {}, label), el('dd', {}, value));
}

// Two rows of seven days: green when a shift is saved, red when a past day has none.
function calendar(period) {
  const says = { saved: 'shift saved', empty: 'no shift saved', ahead: 'not over yet' };
  const marks = { saved: '\u2713', empty: '\u2715', ahead: '' };
  return el('div', { className: 'calendar' },
    el('div', { className: 'days' },
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(name =>
        el('span', { className: 'weekday', 'aria-hidden': 'true' }, name)),
      periodDays(period, today()).map(({ date, shifts, state }) => {
        const content = [
          el('span', {}, String(Number(date.slice(8)))),
          el('span', { className: 'mark' }, marks[state]),
        ];
        const label = { className: `day ${state}`, 'aria-label': `${dayDate(date)}, ${says[state]}` };
        return date > today() ? el('span', { ...label, role: 'img' }, content)
          : el('button', { ...label, onclick: () => shiftScreen(shifts[0] || { date }) }, content);
      })),
    el('p', { className: 'key note' },
      el('span', { className: 'saved' }, '\u2713'), ' Shift saved ',
      el('span', { className: 'empty' }, '\u2715'), ' No shift saved'));
}

function periodSlip(title, period, emptyText) {
  const sums = paycheck(period.shifts);
  return el('section', { className: 'slip' },
    el('h2', {}, title),
    el('p', { className: 'dates' },
      `${shortDate(period.start)} to ${shortDate(period.end)}, paid ${dayDate(period.payday)}`),
    calendar(period),
    period.shifts.length ? [
      el('p', { className: 'total' }, dollars(sums.paycheck)),
      el('dl', {},
        line('Everything you earned', dollars(sums.total)),
        line('Cash tips you already have', dollars(-sums.cashTips)),
        line('Social Security (6.2%)', dollars(-sums.socialSecurity)),
        line('Medicare (1.45%)', dollars(-sums.medicare)),
        line('Estimated paycheck', dollars(sums.paycheck), 'sum')),
      shiftList(period.shifts),
    ] : el('p', { className: 'empty' }, emptyText));
}

function shiftList(shifts) {
  return el('ul', { className: 'shifts' }, shifts.map(shift =>
    el('li', {}, el('button', { onclick: () => shiftScreen(shift) },
      el('span', {}, dayDate(shift.date)),
      el('span', { className: 'note' }, shift.kind === 'training' ? 'Training' : `${shift.hours} hr`),
      el('span', { className: 'amount' }, dollars(shiftPay(shift).total))))));
}

function homeScreen() {
  const { current, upcoming, past } = groupByPeriod(account.shifts, today());
  show(
    el('header', { className: 'bar' },
      el('h1', {}, 'Tip Tracker'),
      el('button', { className: 'quiet', onclick: settingsScreen }, account.username)),
    photoPicker('Choose a receipt photo'),
    el('p', { className: 'note' }, CAMERA_TIP),
    el('button', { className: 'quiet', onclick: () => shiftScreen({}) }, 'Type a shift in instead'),
    account.unsaved >= BACKUP_REMINDER && el('section', { className: 'notice' },
      el('p', {}, 'You have changes that aren’t backed up. If you lose this phone, they’re gone.'),
      backupButton('quiet')),
    upcoming.map(p => periodSlip('Upcoming paycheck', p)),
    periodSlip('Current pay period', current, 'No shifts yet. Add your first receipt and the estimate starts here.'),
    past.length > 0 && el('section', { className: 'past' },
      el('h2', {}, 'Past paychecks'),
      past.map(p => el('details', {},
        el('summary', {}, el('span', {}, `Paid ${shortDate(p.payday)}, ${p.payday.slice(0, 4)}`),
          el('span', { className: 'amount' }, dollars(paycheck(p.shifts).paycheck))),
        calendar(p), shiftList(p.shifts)))),
    el('p', { className: 'note' },
      `These are estimates, using ${dollars(HOURLY_WAGE)} an hour and a tip-out of ${TIP_OUT_PERCENT}% of your net sales. They leave out federal and state income tax and anything else your employer takes out. This site isn’t made by or connected to KPOT.`));
}

// Scanning -------------------------------------------------------------------

// Websites can't remove "Take Photo" from an iPhone's photo menu, and what it takes is
// too soft to read. So the page says to use the Camera app.
const CAMERA_TIP = 'Take the picture with your Camera app first, then pick it from your photo library. ' +
  'Skip “Take Photo” if your phone offers it, because those come out too blurry to read.';

function photoPicker(label) {
  const picker = el('input', { type: 'file', accept: 'image/*', className: 'hidden', onchange: () => {
    if (picker.files[0]) scanScreen(picker.files[0]);
  } });
  return el('label', { className: 'main button' }, picker, label);
}

function unreadableScreen(scan) {
  show(
    el('header', { className: 'intro' },
      el('h1', {}, 'That photo is too blurry to read'),
      el('p', {}, CAMERA_TIP),
      el('p', {}, 'Lay the receipt flat in good light and get all of it in the picture.')),
    photoPicker('Choose another photo'),
    el('button', { className: 'quiet', onclick: () => shiftScreen({}, scan) }, 'Fill in the numbers myself'),
    el('button', { className: 'quiet', onclick: homeScreen }, 'Go back'));
}

async function scanScreen(file) {
  const status = el('p', { role: 'status' }, 'Opening your photo');
  let cancelled = false;
  show(
    el('header', { className: 'intro' }, el('h1', {}, 'Reading your receipt'), status),
    el('div', { className: 'progress' }),
    el('button', { className: 'quiet', onclick: () => { cancelled = true; homeScreen(); } }, 'Cancel'));
  try {
    const scan = await scanReceipt(file, text => { status.textContent = text; });
    if (cancelled) return;
    if (isUnreadable(scan)) unreadableScreen(scan);
    else shiftScreen({}, scan);
  } catch (error) {
    if (cancelled) return;
    console.error(error);
    shiftScreen({}, null, `${error.message} You can type the shift in below.`);
  }
}

// Add, check or edit a shift -------------------------------------------------

function shiftScreen(shift, scan, message) {
  const editing = Boolean(shift.id);
  const money = cents => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2));
  const from = (key, scanned) => (scan ? scanned.value : shift[key]);
  const wasTraining = shift.kind === 'training';

  const inputs = {
    date: el('input', { type: 'date', max: today(), value: (scan ? scan.date.value : shift.date) || '' }),
    start: el('input', { type: 'time', value: (scan ? scan.times.start : shift.start) || '' }),
    end: el('input', { type: 'time', value: (scan ? scan.times.end : shift.end) || '' }),
    hours: el('input', { type: 'text', inputMode: 'decimal', value: shift.hours ?? '' }),
    netSales: el('input', { type: 'text', inputMode: 'decimal', value: money(from('netSales', scan?.netSales)) }),
    cardTips: el('input', { type: 'text', inputMode: 'decimal', value: money(from('cardTips', scan?.cardTips)) }),
    cashTips: el('input', { type: 'text', inputMode: 'decimal', value: money(from('cashTips', scan?.cashTips)) }),
    wage: el('input', { type: 'text', inputMode: 'decimal', value: wasTraining ? money(shift.wage) : '' }),
  };
  const training = el('input', { type: 'checkbox', checked: wasTraining });

  // Fields the scan couldn't confirm are marked until the person changes them.
  const checks = scan ? {
    date: scan.date.sure, start: scan.times.sure, end: scan.times.sure,
    netSales: scan.netSales.sure, cardTips: scan.cardTips.sure, cashTips: scan.cashTips.sure,
  } : {};
  const row = (name, label, note) => {
    const node = field(label, inputs[name], note);
    if (checks[name] === false) {
      const flag = el('span', { className: 'flag' },
        inputs[name].value ? 'Not sure about this one. Check it.' : 'Couldn’t read this. Fill it in.');
      node.classList.add('check');
      node.append(flag);
      inputs[name].addEventListener('input', () => { node.classList.remove('check'); flag.remove(); }, { once: true });
    }
    return node;
  };

  const tipped = el('div', { className: 'group' },
    row('netSales', 'Total net sales ($)'),
    row('cardTips', 'Card tips ($)', 'Tips plus gratuity under Total Credit Payments.'),
    row('cashTips', 'Cash tips ($)', 'Tips under Total Cash Payments. Enter 0 if there were none.'));
  const trainingWage = el('div', { className: 'group' },
    row('wage', 'Training pay per hour ($)'));
  const preview = el('p', { className: 'result', role: 'status' });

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
      ...(isTraining && { wage: toCents(inputs.wage.value) }),
    };
  }

  function problemWith(s) {
    if (!s.date) return 'Add the date of the shift.';
    if (s.date > today()) return 'That date is in the future.';
    if (!(s.hours > 0 && s.hours <= 24)) return 'Add your start and end times, or type the hours.';
    if (s.netSales === null) return 'Enter total net sales as a dollar amount.';
    if (s.cardTips === null) return 'Enter card tips as a dollar amount.';
    if (s.cashTips === null) return 'Enter cash tips as a dollar amount, or 0.';
    if (s.wage === null) return 'Enter the training pay per hour.';
    return '';
  }

  function update() {
    tipped.hidden = training.checked;
    trainingWage.hidden = !training.checked;
    const s = read();
    if (problemWith(s)) { preview.textContent = ''; return; }
    const pay = shiftPay(s);
    preview.textContent = s.kind === 'training'
      ? `${s.hours} hours at ${dollars(s.wage)} makes ${dollars(pay.total)}.`
      : `${dollars(pay.tips)} tips, minus ${dollars(pay.tipOut)} tip-out (${TIP_OUT_PERCENT}% of net sales), plus ${dollars(pay.wages)} wages (${s.hours} hours at ${dollars(HOURLY_WAGE)}) makes ${dollars(pay.total)}.`;
  }
  const fillHours = () => {
    const hours = hoursBetween(inputs.start.value, inputs.end.value);
    if (hours !== null) inputs.hours.value = hours;
  };
  if (!editing) fillHours();
  inputs.start.addEventListener('input', fillHours);
  inputs.end.addEventListener('input', fillHours);

  const form = el('form', { oninput: update },
    el('div', { className: 'group' },
      row('date', 'Date'),
      el('div', { className: 'pair' }, row('start', 'Start'), row('end', 'End')),
      row('hours', 'Hours', 'Worked out from the times. Change it if you took an unpaid break.')),
    el('label', { className: 'tick' }, training, 'Training shift, paid by the hour with no tips'),
    tipped, trainingWage, preview,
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
    homeScreen();
  });

  let removing = false;
  const remove = editing && el('button', { className: 'quiet danger', onclick: async () => {
    if (!removing) { removing = true; remove.textContent = 'Tap again to delete this shift'; return; }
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
  } }, 'Delete this shift');

  const unsure = Object.values(checks).some(sure => !sure);
  let intro = message || '';
  if (scan) {
    intro = unsure ? 'Fix the marked fields and compare the rest with your receipt.'
      : 'Everything adds up. Give it a quick look before saving.';
  }
  const image = scan && scan.image && URL.createObjectURL(scan.image);
  show(
    el('header', { className: 'intro' },
      el('h1', {}, editing ? 'Edit shift' : scan ? 'Check your shift' : 'Add a shift'),
      intro && el('p', {}, intro),
      scan && scan.otherTips > 0 && el('p', {},
        `This receipt also shows ${dollars(scan.otherTips)} in tips under Total Other Payments. Add it to card tips if it’s paid to you.`)),
    image && el('details', { className: 'receipt' }, el('summary', {}, 'See your receipt'),
      el('img', { src: image, alt: 'Your receipt, straightened' })),
    el('section', { className: 'slip' }, form),
    remove,
    el('button', { className: 'quiet', onclick: homeScreen }, 'Go back without saving'));
  receiptUrl = image || null;
  update();
}

// Settings -------------------------------------------------------------------

function settingsScreen() {
  const oldPin = pinInput('current-password');
  const newPin = pinInput('new-password');
  const pinForm = el('form', {},
    field('Current code', oldPin), field('New 4-digit code', newPin),
    el('button', { type: 'submit', className: 'main' }, 'Change code'));
  submitting(pinForm, async () => {
    store.changePin(oldPin.value, newPin.value);
    pinForm.replaceChildren(el('p', { role: 'status' }, 'Your code is changed.'));
  });

  const deletePin = pinInput('current-password');
  const deleteForm = el('form', {},
    el('p', {}, 'This erases your account and every shift in it from this phone. It can’t be undone.'),
    field('Your code', deletePin),
    el('button', { type: 'submit', className: 'main' }, 'Delete my account'));
  submitting(deleteForm, async () => {
    store.deleteAccount(deletePin.value);
    account = null;
    signInScreen('Your account and shifts are deleted.');
  });

  show(
    el('header', { className: 'bar' }, el('h1', {}, 'Settings'),
      el('button', { className: 'quiet', onclick: homeScreen }, 'Back')),
    el('section', { className: 'slip' }, el('h2', {}, 'Backup'),
      el('p', { className: 'note' }, 'Your shifts are only on this phone. A backup file lets you move them to another one. Anyone who has the file can read it.'),
      backupButton('main'),
      backupPicker('Load a backup into this account', backup => {
        store.mergeBackup(backup);
        refresh();
        homeScreen();
      })),
    el('details', {}, el('summary', {}, 'Change my code'), pinForm),
    el('details', {}, el('summary', {}, 'Delete my account'), deleteForm),
    el('button', { className: 'quiet', onclick: () => {
      store.signOut();
      account = null;
      signInScreen('You’re signed out.');
    } }, 'Sign out'));
}

// Start ----------------------------------------------------------------------

function open() {
  refresh();
  homeScreen();
}

function begin() {
  if (!store.isSignedIn()) return signInScreen();
  try {
    open();
  } catch (error) {
    if (error instanceof store.SignedOut) return expired();
    show(el('h1', {}, 'Tip Tracker'), el('p', { role: 'alert' }, error.message));
  }
}

begin();
