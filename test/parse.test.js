import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReceipt, readMoney, isComplete } from '../js/parse.js';

// Made-up numbers in the layout of a Shift Review Summary.
const receipt = `Shift Review Summary
Sam Sample
Tue, 3/3/2026
4:05 PM - 10:20 PM
*** EMPLOYEE ACCOUNT ***
Cash in hand (collected cash sales)
Paid $52.00
*** SALES & TAXES SUMMARY ***
Category Quantity Net sales
Adult Dinner (20) $700.00
Soda (12) $300.00
Total net sales $1,000.00
Tax $60.00
Gross sales $1,060.00
Total gratuity and fees $20.00
Non-cash tips $150.00
Total amount $1,230.00
*** TOTAL DISCOUNTS ***
Open $ Check 1 $10.00
*** TOTAL CASH PAYMENTS ***
Amount (1) $52.00
Tips (15%) $8.00
Gratuity $0.00
Total cash $60.00
*** TOTAL CREDIT PAYMENTS ***
Amount (9) $1,008.00
Tips (14.9%) $150.00
Gratuity $20.00
Total credit $1,178.00
*** TOTAL PAYMENTS ***
Amount (10) $1,060.00
Tips (14.9%) $158.00
Gratuity $20.00
Total $1,238.00
Printed: 3/4/2026, 11:06 AM`;
const TODAY = '2026-03-05';

test('reads a clear receipt and counts gratuity as card tips', () => {
  const r = parseReceipt([receipt, receipt], TODAY);
  assert.equal(r.date.value, '2026-03-03');
  assert.deepEqual([r.times.start, r.times.end], ['16:05', '22:20']);
  assert.deepEqual([r.netSales.value, r.cardTips.value, r.cashTips.value], [100000, 17000, 800]);
  assert.ok(isComplete(r));
});

test('no cash section means no cash tips', () => {
  const text = receipt.replace(/\*\*\* TOTAL CASH[\s\S]*?Total cash.*\n/, '').replace('$158.00', '$150.00')
    .replace('$1,008.00', '$1,060.00').replace('$1,178.00', '$1,230.00');
  assert.deepEqual(parseReceipt([text], TODAY).cashTips, { value: 0, sure: true });
});

test('an unreadable cash section is not taken as no cash tips', () => {
  const text = receipt.replace(/\*\*\* TOTAL CASH[\s\S]*?Total cash.*\n/, '~~\n').replace('$158.00', '$150.00');
  assert.equal(parseReceipt([text], TODAY).cashTips.sure, false);
});

test('a misread number is corrected when the rest of the receipt agrees on another', () => {
  const tips = receipt.replace('Tips (15%) $8.00', 'Tips (15%) $3.00');
  assert.deepEqual(parseReceipt([tips], TODAY).cashTips, { value: 800, sure: true });
  const net = receipt.replace('sales $1,000.00', 'sales $9,000.00');
  assert.deepEqual(parseReceipt([net, net], TODAY).netSales, { value: 100000, sure: true });
  // The same digit misread in both places that print card tips.
  const card = receipt.replaceAll('$150.00', '$160.00');
  assert.deepEqual(parseReceipt([card, card], TODAY).cardTips, { value: 17000, sure: true });
});

test('a misread number that nothing else can settle is flagged', () => {
  const text = receipt.replace('Tips (15%) $8.00', 'Tips (15%) $3.00').replace('Total cash $60.00', 'Total cash ~');
  assert.equal(parseReceipt([text], TODAY).cashTips.sure, false);
});

test('net sales can be confirmed by the average per guest', () => {
  const text = receipt.replace('*** SALES', 'Total guests served 24\nAverage spend per guest $41.67\n*** SALES')
    .replace('Soda (12) $300.00', 'Soda (12) ~').replace('Tax $60.00', 'Tax ~');
  assert.deepEqual(parseReceipt([text], TODAY).netSales, { value: 100000, sure: true });
});

test('a dollar sign read twice and a garbled tax line are understood', () => {
  assert.deepEqual(readMoney('Total net sales $4512.30'), [451230, 51230]);
  assert.deepEqual(readMoney('Total net sales $4,512.30'), [451230]);
  const text = receipt.replace('Tax $60.00', 'Mr = $60.00').replace('Soda (12) $300.00', 'Soda (12) ~');
  assert.deepEqual(parseReceipt([text], TODAY).netSales, { value: 100000, sure: true });
});

test('the arithmetic picks the right reading when two disagree', () => {
  const wrong = receipt.replace('sales $1,000.00', 'sales $1,006.00');
  assert.deepEqual(parseReceipt([wrong, receipt], TODAY).netSales, { value: 100000, sure: true });
});

test('an unreadable line is worked out but still flagged', () => {
  const text = receipt.replace('sales $1,000.00', 'sales ~').replace('Soda (12) $300.00', 'Soda (12) ~');
  assert.deepEqual(parseReceipt([text], TODAY).netSales, { value: 100000, sure: false });
});

test('a photo of something else gives nothing', () => {
  const r = parseReceipt(['hello there', ''], TODAY);
  assert.equal(r.netSales.value, null);
  assert.equal(r.cashTips.value, null);
  assert.equal(r.date.value, '');
});

test('future and impossible dates are ignored', () => {
  assert.equal(parseReceipt([receipt.replace('3/3/2026', '3/9/2026')], TODAY).date.value, '');
  assert.equal(parseReceipt([receipt.replace('3/3/2026', '2/31/2026')], TODAY).date.value, '');
});

test('money survives common misreads', () => {
  assert.deepEqual(readMoney('Total net sales $1.432.60'), [143260]);
  assert.deepEqual(readMoney('Non-cash tips $217. 45'), [21745]);
  assert.deepEqual(readMoney('Non-cash tips 3112.50'), [311250, 11250]);
  assert.deepEqual(readMoney('Tips (12%)'), []);
});
