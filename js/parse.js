// Turns the text of a "Shift Review Summary" receipt into shift details.
//
// The receipt is read several times with different settings. Each reading casts a
// vote, and the receipt's own arithmetic (net sales + tax = gross sales, and so on)
// decides which numbers are right. Anything that can't be confirmed is flagged so
// the person checks it before saving. All money is in whole cents.

const SECTION_NAMES = [
  ['end', /GIFT|CARDS\s+S|BREAKD/],
  ['cash', /C[A-Z]SH\s+P[A-Z]/],
  ['credit', /CR[A-Z]{2,4}\s*T?\s+P[A-Z]/],
  ['other', /[O0D][TI]?[HI]?ER\s+P[A-Z]+/],
  ['discounts', /DISCOUN/],
  ['all', /AL\s+P[A-Z]YM/],
];

const LABELS = {
  top: [
    ['net', /net\s*sa.?les?\b/i],
    ['tax', /^\W*tax\b/i],
    ['gross', /gross/i],
    ['fees', /gratuity\s+and|and\s+fees/i],
    ['nonCash', /non.?cash/i],
  ],
  payments: [
    ['total', /tota.?\W*\s*(cash|credit|other)|^\W*total\b/i],
    ['tips', /^\W*\w{0,2}ips\b|^\W*t\w{2,3}\s*\(/i],
    ['gratuity', /grat/i],
    ['amount', /am\w{2,4}t\s*\(|^\W*amount/i],
  ],
};

// "$1,432.60" -> [143260]. A "$" is often misread as 3, 8, 9 or S, so when the
// sign is missing the number without its first digit is offered as well.
export function readMoney(text) {
  const match = text.match(/([$S£§]?)\s*(\d[\d\s,.]*[.,]\s*\d\s*\d)\D{0,3}$/);
  if (!match) return [];
  const digits = match[2].replace(/\D/g, '');
  if (digits.length < 3 || digits.length > 7) return [];
  const values = [Number(digits)];
  if (!match[1] && /^[3589]/.test(digits) && digits.length > 3) values.push(Number(digits.slice(1)));
  return values;
}

function readPass(text) {
  const found = {};
  const add = (key, values) => {
    if (values.length && !found[key]) found[key] = values;
  };
  let section = 'top';
  const sections = new Set();
  let items = null; // category lines, which add up to "Total net sales"
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const letters = line.replace(/[^A-Za-z]/g, '');
    const isHeading = letters.length > 6 &&
      letters.replace(/[^A-Z]/g, '').length / letters.length > 0.75;
    if (isHeading) {
      const heading = SECTION_NAMES.find(([, pattern]) => pattern.test(line.toUpperCase()));
      if (heading) { section = heading[0]; sections.add(section); continue; }
    }
    if (section === 'discounts' || section === 'end') continue;
    const labels = section === 'top' ? LABELS.top : LABELS.payments;
    const label = labels.find(([, pattern]) => pattern.test(line));
    if (section === 'top' && /categ|quant/i.test(line)) { items = []; continue; }
    if (items && label && label[0] === 'net') {
      if (items.length && items.every(i => i !== undefined)) {
        add('itemSum', [items.reduce((sum, v) => sum + v, 0)]);
      }
      items = null;
    } else if (items && /[a-z]{3}/.test(line)) {
      items.push(readMoney(line)[0]);
    }
    if (label) add(section === 'top' ? label[0] : `${section}.${label[0]}`, readMoney(line));
  }
  return { found, sections };
}

function readDate(texts, today) {
  const votes = new Map();
  texts.forEach(text => {
    for (const line of text.split('\n')) {
      if (/print/i.test(line)) continue;
      const m = line.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(20\d{2})(?!.*:)/);
      if (!m) continue;
      const date = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      const real = new Date(`${date}T00:00:00Z`);
      if (Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date) continue;
      if (date > today || real < new Date(`${today}T00:00:00Z`) - 400 * 86400000) continue;
      votes.set(date, (votes.get(date) || 0) + 1);
      break;
    }
  });
  return topVote(votes);
}

function readTimes(texts) {
  const votes = new Map();
  texts.forEach(text => {
    for (const line of text.split('\n')) {
      const m = line.match(
        /(\d{1,2})[:;.](\d{2})\s*([AP])\S?\s*[^\dA-Za-z]{1,4}\s*(\d{1,2})[:;.](\d{2})\s*([AP])/i);
      if (!m) continue;
      const start = to24(m[1], m[2], m[3]);
      const end = to24(m[4], m[5], m[6]);
      if (!start || !end) continue;
      const key = `${start} ${end}`;
      votes.set(key, (votes.get(key) || 0) + 1);
      break;
    }
  });
  const best = topVote(votes);
  if (!best.value) return { start: '', end: '', sure: false };
  const [start, end] = best.value.split(' ');
  return { start, end, sure: best.sure };
}

function to24(hour, minute, half) {
  let h = Number(hour);
  if (h < 1 || h > 12 || Number(minute) > 59) return '';
  h = (h % 12) + (half.toUpperCase() === 'P' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${minute}`;
}

function topVote(votes) {
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { value: '', sure: false };
  const sure = ranked[0][1] >= 2 && (ranked.length === 1 || ranked[0][1] > ranked[1][1]);
  return { value: ranked[0][0], sure };
}

// Candidate values for one line of the receipt, most votes first.
function candidates(passes, key) {
  const votes = new Map();
  passes.forEach(({ found }) => (found[key] || []).forEach((value, i) => {
    votes.set(value, (votes.get(value) || 0) + (i ? 0.4 : 1));
  }));
  return [...votes].map(([value, weight]) => ({ value, weight })).sort((a, b) => b.weight - a.weight);
}

// Finds values for the parts and their total that add up. If only one line is
// unreadable, it is worked out from the others but not treated as confirmed.
function solve(parts, total) {
  let best = null;
  const pick = (index, chosen, sum, weight) => {
    if (index === parts.length) {
      const match = total.find(t => t.value === sum);
      if (match && (!best || weight + match.weight > best.weight)) {
        best = { values: chosen, weight: weight + match.weight };
      }
      return;
    }
    parts[index].slice(0, 5).forEach(c =>
      pick(index + 1, [...chosen, c.value], sum + c.value, weight + c.weight));
  };
  if (total.length && parts.every(p => p.length)) pick(0, [], 0, 0);
  return best && best.values;
}

const EMPTY = { value: null, sure: false };

function workOut(own, others, total) {
  if (own.length) return { value: own[0].value, sure: false };
  if (!total.length || others.some(o => !o.length)) return EMPTY;
  const value = total[0].value - others.reduce((sum, o) => sum + o[0].value, 0);
  return value >= 0 ? { value, sure: false } : EMPTY;
}

export function parseReceipt(texts, today) {
  const passes = texts.map(readPass);
  const get = key => candidates(passes, key);
  const seen = name => passes.some(p => p.sections.has(name));

  const [net, tax, gross, itemSum] = ['net', 'tax', 'gross', 'itemSum'].map(get);
  const sales = solve([net, tax], gross) || solve([net], itemSum) || solve([itemSum, tax], gross);
  const netSales = sales ? { value: sales[0], sure: true }
    : [net, itemSum].reduce((best, own) =>
      (best.value === null ? workOut(own, [tax], gross) : best), EMPTY);

  const tipsIn = section => {
    const [amount, tips, gratuity, total] =
      ['amount', 'tips', 'gratuity', 'total'].map(k => get(`${section}.${k}`));
    const added = solve([amount, tips, gratuity], total);
    if (added) return { value: added[1] + added[2], sure: true, tips: added[1], gratuity: added[2] };
    const extra = gratuity.length ? gratuity[0].value : 0;
    const guess = workOut(tips, [amount, gratuity], total);
    if (guess.value === null) return EMPTY;
    return { value: guess.value + extra, sure: false, tips: guess.value, gratuity: extra };
  };

  let card = seen('credit') || get('credit.tips').length ? tipsIn('credit') : EMPTY;
  let cash = seen('cash') || get('cash.tips').length ? tipsIn('cash') : EMPTY;
  const other = seen('other') ? tipsIn('other') : EMPTY;

  // "Non-cash tips" near the top repeats the credit tips, a second chance to confirm.
  const nonCash = get('nonCash');
  const otherTips = other.tips || 0;
  if (!card.sure && card.value !== null) {
    const match = get('credit.tips').find(c => nonCash.some(n => n.value === c.value + otherTips));
    if (match) card = { ...card, value: match.value + card.gratuity, tips: match.value, sure: get('credit.gratuity').length > 0 };
  }
  // Tips for all payments = cash tips + credit tips + other tips.
  const allTips = get('all.tips');
  const noCashSection = !seen('cash') && !get('cash.tips').length;
  if (card.sure && noCashSection) {
    // The cash part isn't printed when nobody paid cash. A garbled heading looks the
    // same, so it only counts as confirmed when the other payments cover all the sales.
    const others = seen('other') ? get('other.amount') : [{ value: 0, weight: 0 }];
    const allPaidByCard = Boolean(solve([get('credit.amount'), others], gross));
    if (allTips.some(a => a.value === card.tips + otherTips)) cash = { value: 0, sure: allPaidByCard };
  } else if (card.sure && !cash.sure && cash.value !== null) {
    const match = get('cash.tips').find(c =>
      allTips.some(a => a.value === c.value + card.tips + otherTips));
    if (match) {
      cash = { value: match.value + cash.gratuity, sure: get('cash.gratuity').length > 0 };
    }
  }

  if (cash.value === null && !noCashSection && allTips.length && card.value !== null) {
    const rest = allTips[0].value - card.tips - otherTips;
    if (rest >= 0) cash = { value: rest, sure: false };
  }

  const strip = ({ value, sure }) => ({ value, sure });
  return {
    date: readDate(texts, today),
    times: readTimes(texts),
    netSales: strip(netSales),
    cardTips: strip(card),
    cashTips: strip(cash),
    otherTips: other.value || 0,
  };
}

// Too little was read to be worth correcting by hand. Usually a soft or distant photo.
export const isUnreadable = ({ netSales, cardTips, cashTips }) => {
  const money = [netSales, cardTips, cashTips];
  return money.filter(m => m.value === null).length >= 2 || !money.some(m => m.sure);
};

export const isComplete = r =>
  [r.date, r.times, r.netSales, r.cardTips, r.cashTips].every(field => field.sure);
