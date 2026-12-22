import { DATABASE_URL, PUBLISHABLE_KEY } from '../config.js';
import { previewCall } from './preview.js';

export const isPreview = !DATABASE_URL;
const TOKEN = 'tip-tracker-session';

const MESSAGES = {
  bad_username: 'Use 3 to 20 letters or numbers for the username. No spaces.',
  bad_pin: 'The code needs to be 4 numbers.',
  easy_pin: 'That code is too easy to guess. Pick another one.',
  taken: 'That username is taken. Pick another one, or sign in if it’s yours.',
  wrong: 'That username and code don’t match.',
  locked: 'Too many wrong codes. Wait 15 minutes or more, then try again.',
  slow_down: 'Too many tries from this network. Try again in an hour.',
  full: 'There’s no room for more right now.',
};

export class SignedOut extends Error {}

async function call(name, args) {
  const body = isPreview ? await previewCall(name, args) : await callDatabase(name, args);
  if (body && body.error === 'signed_out') throw new SignedOut();
  if (body && body.error) throw new Error(MESSAGES[body.error] || 'Something went wrong. Try again.');
  return body;
}

async function callDatabase(name, args) {
  let response;
  try {
    response = await fetch(`${DATABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
  } catch {
    throw new Error('Can’t reach the server. Check your connection and try again.');
  }
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* not JSON, handled below */ }
  if (!response.ok) {
    if (body && body.message === 'signed_out') return { error: 'signed_out' };
    throw new Error((body && MESSAGES[body.message]) || 'That didn’t save. Try again in a minute.');
  }
  return body;
}

const token = () => localStorage.getItem(TOKEN);
const start = ({ token: value }) => localStorage.setItem(TOKEN, value);
export const forgetSession = () => localStorage.removeItem(TOKEN);
export const isSignedIn = () => Boolean(token());

export const signUp = async (username, pin) =>
  start(await call('tt_sign_up', { p_username: username, p_pin: pin }));
export const signIn = async (username, pin) =>
  start(await call('tt_sign_in', { p_username: username, p_pin: pin }));
export async function signOut() {
  try { await call('tt_sign_out', { p_token: token() }); } finally { forgetSession(); }
}
export const load = () => call('tt_load', { p_token: token() });
export const saveRates = (wage, tipOutPercent) =>
  call('tt_save_rates', { p_token: token(), p_wage: wage, p_tip_out: tipOutPercent });
export const saveShift = shift => call('tt_save_shift', { p_token: token(), p_shift: shift });
export const deleteShift = id => call('tt_delete_shift', { p_token: token(), p_id: id });
export const changePin = (oldPin, newPin) =>
  call('tt_change_pin', { p_token: token(), p_old: oldPin, p_new: newPin });
export async function deleteAccount(pin) {
  await call('tt_delete_account', { p_token: token(), p_pin: pin });
  forgetSession();
}
