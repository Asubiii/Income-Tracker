import test from 'node:test';
import assert from 'node:assert/strict';

const memory = () => {
  const data = new Map();
  return {
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: k => data.delete(k),
  };
};
globalThis.localStorage = memory();
globalThis.sessionStorage = memory();
const store = await import('../js/store.js');

const shift = {
  date: '2026-03-03', kind: 'tipped', start: '16:05', end: '22:20', hours: 6.25,
  netSales: 100000, cardTips: 17000, cashTips: 800,
};

test('accounts on one phone are separate and need their own code', () => {
  assert.throws(() => store.signUp('sam', '1234'), /easy/);
  store.signUp('Sam', '4826');
  store.saveShift(shift);
  store.signOut();
  assert.throws(() => store.load(), store.SignedOut);
  assert.throws(() => store.signUp('SAM', '7391'), /already/);
  store.signUp('lee', '7391');
  assert.equal(store.load().shifts.length, 0);
  store.signOut();
  assert.throws(() => store.signIn('sam', '7391'), /wrong/);
  assert.throws(() => store.signIn('constructor', '7391'), /isn’t on this phone/);
  store.signIn('sam', '4826');
  assert.equal(store.load().shifts.length, 1);
});

test('a backup moves shifts to another account, without the code', () => {
  const text = store.makeBackup(store.load());
  assert.ok(!text.includes('4826'));
  const backup = store.readBackup(text);
  store.signOut();
  store.signUp('sam_new', '3957', backup);
  assert.equal(store.load().shifts.length, 1);
  store.mergeBackup(backup);
  assert.equal(store.load().shifts.length, 1, 'loading it again adds no duplicates');
});

test('a backup made when people set their own rates still loads', () => {
  const old = JSON.parse(store.makeBackup(store.load()));
  Object.assign(old, { wage: 500, tipOutPercent: 5 });
  Object.assign(old.shifts[0], { wage: 500, tipOutPercent: 5 });
  assert.deepEqual(store.readBackup(JSON.stringify(old)).shifts, store.load().shifts);
});

test('damaged or unrelated files are refused', () => {
  const good = JSON.parse(store.makeBackup(store.load()));
  const withShift = change => JSON.stringify({ ...good, shifts: [{ ...good.shifts[0], ...change }] });
  for (const text of ['', 'null', '{}', '[]', withShift({ date: '2026-02-31' }),
    withShift({ cardTips: '17000' }), withShift({ hours: 99 }), withShift({ kind: 'other' }), withShift({ id: '<b>' })]) {
    assert.throws(() => store.readBackup(text), /isn’t a Tip Tracker backup/, text);
  }
});

test('changing the code and deleting the account need the current code', () => {
  assert.throws(() => store.changePin('0000', '6082'), /wrong/);
  store.changePin('3957', '6082');
  assert.throws(() => store.deleteAccount('3957'), /wrong/);
  store.deleteAccount('6082');
  assert.throws(() => store.signIn('sam_new', '6082'), /isn’t on this phone/);
  store.signIn('sam', '4826');
  assert.equal(store.load().shifts.length, 1, 'other accounts are untouched');
});

test('a reset erases the data and keeps the account', () => {
  store.signUp('robin', '5830');
  store.saveShift(shift);
  store.saveRefund(2026, { dependent: true, other: {} });
  store.saveSchedule({ updated: '2026-03-03', from: '2026-03-01', to: '2026-03-14', days: [] });
  store.reset();
  assert.deepEqual(store.load(), { username: 'robin', pin: '5830', shifts: [], unsaved: 0 });
  store.signOut();
  store.signIn('robin', '5830');
  assert.equal(store.load().username, 'robin');
});
