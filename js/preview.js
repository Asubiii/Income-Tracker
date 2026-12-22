// Stands in for the database until config.js is filled in. It keeps everything in
// this browser and has no real protection: the code only picks which account opens.

const KEY = 'tip-tracker-preview';
const read = () => JSON.parse(localStorage.getItem(KEY) || '{}');
const write = accounts => localStorage.setItem(KEY, JSON.stringify(accounts));
const pinError = pin => {
  if (!/^\d{4}$/.test(pin)) return 'bad_pin';
  return /^(.)\1{3}$/.test(pin) || ['1234', '4321', '2580', '1212'].includes(pin) ? 'easy_pin' : null;
};
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b =>
  b.toString(16).padStart(2, '0')).join('');

const ACTIONS = {
  tt_sign_up(accounts, { p_username, p_pin }) {
    const name = p_username.trim();
    if (!/^[A-Za-z0-9_.-]{3,20}$/.test(name)) return { error: 'bad_username' };
    if (pinError(p_pin)) return { error: pinError(p_pin) };
    const key = name.toLowerCase();
    if (accounts[key]) return { error: 'taken' };
    accounts[key] = { username: name, pin: p_pin, wage: null, tipOutPercent: null, shifts: [] };
    return { token: key };
  },
  tt_sign_in(accounts, { p_username, p_pin }) {
    const key = p_username.trim().toLowerCase();
    return accounts[key] && accounts[key].pin === p_pin ? { token: key } : { error: 'wrong' };
  },
  tt_sign_out: () => null,
  tt_load(accounts, { p_token }) {
    const { pin, ...rest } = accounts[p_token];
    return rest;
  },
  tt_save_rates(accounts, { p_token, p_wage, p_tip_out }) {
    Object.assign(accounts[p_token], { wage: p_wage, tipOutPercent: p_tip_out });
    return null;
  },
  tt_save_shift(accounts, { p_token, p_shift }) {
    const account = accounts[p_token];
    const id = p_shift.id || newId();
    account.shifts = [...account.shifts.filter(s => s.id !== id), { ...p_shift, id }];
    return id;
  },
  tt_delete_shift(accounts, { p_token, p_id }) {
    accounts[p_token].shifts = accounts[p_token].shifts.filter(s => s.id !== p_id);
    return null;
  },
  tt_change_pin(accounts, { p_token, p_old, p_new }) {
    if (pinError(p_new)) return { error: pinError(p_new) };
    if (accounts[p_token].pin !== p_old) return { error: 'wrong' };
    accounts[p_token].pin = p_new;
    return { ok: true };
  },
  tt_delete_account(accounts, { p_token, p_pin }) {
    if (accounts[p_token].pin !== p_pin) return { error: 'wrong' };
    delete accounts[p_token];
    return { ok: true };
  },
};

export async function previewCall(name, args) {
  const accounts = read();
  if (args.p_token !== undefined && !accounts[args.p_token]) {
    return { error: 'signed_out' };
  }
  const result = ACTIONS[name](accounts, args);
  if (!result || !result.error) write(accounts);
  return result;
}
