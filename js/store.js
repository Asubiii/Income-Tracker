// Accounts and shifts, kept in this browser's storage. Nothing is sent anywhere.
// The code keeps a curious friend out of an account. It does not encrypt anything.

const ACCOUNTS = 'tip-tracker-accounts';
const LAST_USER = 'tip-tracker-last-user';
const OPEN = 'tip-tracker-open'; // cleared when the tab or app closes

export class SignedOut extends Error {}

function readAll() {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNTS)) || {};
  } catch {
    throw new Error('This browser is blocking saved data. Turn off private browsing and try again.');
  }
}

function writeAll(accounts) {
  try {
    localStorage.setItem(ACCOUNTS, JSON.stringify(accounts));
  } catch {
    throw new Error('This browser couldn’t save that. Its storage is full or turned off.');
  }
}

function change(work) {
  const accounts = readAll();
  const account = accounts[sessionStorage.getItem(OPEN)];
  if (!account) throw new SignedOut();
  work(account, accounts);
  writeAll(accounts);
}

const keyFor = username => username.trim().toLowerCase();
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b =>
  b.toString(16).padStart(2, '0')).join('');

function checkPin(pin) {
  if (!/^\d{4}$/.test(pin)) throw new Error('The code needs to be 4 numbers.');
  if (/^(.)\1{3}$/.test(pin) || ['1234', '4321', '2580', '1212'].includes(pin)) {
    throw new Error('That code is too easy to guess. Pick another one.');
  }
}

function openAccount(key, username) {
  sessionStorage.setItem(OPEN, key);
  localStorage.setItem(LAST_USER, username);
}

export const isSignedIn = () => Boolean(sessionStorage.getItem(OPEN));
export const lastUser = () => localStorage.getItem(LAST_USER) || '';
export const signOut = () => sessionStorage.removeItem(OPEN);

// "backup" is the result of readBackup, when moving from another phone.
export function signUp(username, pin, backup) {
  const name = username.trim();
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(name)) {
    throw new Error('Use 3 to 20 letters or numbers for the username. No spaces.');
  }
  checkPin(pin);
  const accounts = readAll();
  const key = keyFor(name);
  if (Object.hasOwn(accounts, key)) throw new Error('That username is already on this phone. Sign in instead.');
  accounts[key] = {
    username: name, pin,
    wage: backup ? backup.wage : null,
    tipOutPercent: backup ? backup.tipOutPercent : null,
    shifts: backup ? backup.shifts : [],
    unsaved: 0,
  };
  writeAll(accounts);
  openAccount(key, name);
  // Asks the browser not to clear this data to free up space. It may say no.
  navigator.storage?.persist?.().catch(() => {});
}

export function signIn(username, pin) {
  const accounts = readAll();
  const key = keyFor(username);
  if (!Object.hasOwn(accounts, key)) throw new Error('That username isn’t on this phone. Check the spelling, or create an account.');
  if (accounts[key].pin !== pin) throw new Error('That code is wrong.');
  openAccount(key, accounts[key].username);
}

export function load() {
  const account = readAll()[sessionStorage.getItem(OPEN)];
  if (!account) throw new SignedOut();
  return account;
}

export const saveRates = (wage, tipOutPercent) =>
  change(account => Object.assign(account, { wage, tipOutPercent }));

export const saveShift = shift => change(account => {
  const id = shift.id || newId();
  account.shifts = [...account.shifts.filter(s => s.id !== id), { ...shift, id }];
  account.unsaved += 1;
});

export const deleteShift = id => change(account => {
  account.shifts = account.shifts.filter(s => s.id !== id);
  account.unsaved += 1;
});

export function changePin(oldPin, newPin) {
  change(account => {
    if (account.pin !== oldPin) throw new Error('Your current code is wrong.');
    checkPin(newPin);
    account.pin = newPin;
  });
}

export function deleteAccount(pin) {
  change((account, accounts) => {
    if (account.pin !== pin) throw new Error('That code is wrong.');
    delete accounts[keyFor(account.username)];
  });
  localStorage.removeItem(LAST_USER);
  signOut();
}

// Backups --------------------------------------------------------------------

export function makeBackup({ username, wage, tipOutPercent, shifts }) {
  return JSON.stringify({ app: 'tip-tracker', version: 1, username, wage, tipOutPercent, shifts }, null, 1);
}

export const markBackedUp = () => change(account => { account.unsaved = 0; });

// Checks every value, so a damaged or edited file can't break the account.
export function readBackup(text) {
  const bad = new Error('That isn’t a Tip Tracker backup, or it’s damaged.');
  let data;
  try { data = JSON.parse(text); } catch { throw bad; }
  if (!data || data.app !== 'tip-tracker' || !Array.isArray(data.shifts)) throw bad;
  const cents = n => Number.isInteger(n) && n >= 0 && n <= 10000000;
  const percent = n => typeof n === 'number' && n >= 0 && n <= 100;
  const time = t => t === '' || (typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
  const isDate = d => typeof d === 'string' && /^20\d\d-\d\d-\d\d$/.test(d) &&
    !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  const shifts = data.shifts.map(s => {
    const ok = s && typeof s.id === 'string' && /^[0-9a-f]{24}$/.test(s.id) && isDate(s.date) &&
      ['tipped', 'training'].includes(s.kind) && time(s.start) && time(s.end) &&
      typeof s.hours === 'number' && s.hours > 0 && s.hours <= 24 &&
      [s.netSales, s.cardTips, s.cashTips, s.wage].every(cents) && percent(s.tipOutPercent);
    if (!ok) throw bad;
    const { id, date, kind, start, end, hours, netSales, cardTips, cashTips, wage, tipOutPercent } = s;
    return { id, date, kind, start, end, hours, netSales, cardTips, cashTips, wage, tipOutPercent };
  });
  return {
    username: typeof data.username === 'string' ? data.username.slice(0, 20) : '',
    wage: cents(data.wage) ? data.wage : null,
    tipOutPercent: percent(data.tipOutPercent) ? data.tipOutPercent : null,
    shifts,
  };
}

// Adds a backup's shifts to the open account. The backup wins where both have a shift.
export const mergeBackup = backup => change(account => {
  const ids = new Set(backup.shifts.map(s => s.id));
  account.shifts = [...account.shifts.filter(s => !ids.has(s.id)), ...backup.shifts];
});
