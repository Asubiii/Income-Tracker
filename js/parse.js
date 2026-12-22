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
    ['average', /average|per\s+guest/i],
    ['paid', /^\W*\w?otal\s+am/i],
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
  const noSign = !match[1] && /^[3589]/.test(digits) && digits.length > 3;
  // Thousands are printed with a comma. "$4512.30" is "$512.30" with the sign read twice.
  const noComma = digits.length === 6 && /^\d{4}\D/.test(match[2]);
  if (noSign || noComma) values.push(Number(digits.slice(1)));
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
    const guests = section === 'top' && line.match(/guests\s+ser\w*\D*(\d{1,3})\W*$/i);
    if (guests) add('guests', [Number(guests[1])]);
    // The one line between net and gross sales is the tax, even when its name is garbled.
    if (section === 'top' && !label && found.net && !found.gross) add('tax', readMoney(line));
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

const EMPTY = { value: null, sure: false };

// Every value one line could have, given the lines it adds up with: the total minus the
// other parts. As strong as its weakest line.
function missing(total, others) {
  let results = total.slice(0, 4);
  for (const other of others) {
    results = results.flatMap(t => other.slice(0, 4).map(o =>
      ({ value: t.value - o.value, weight: Math.min(t.weight, o.weight) })));
  }
  return strongest(results.filter(r => r.value >= 0));
}

function sum(parts) {
  let results = [{ value: 0, weight: Infinity }];
  for (const part of parts) {
    results = results.flatMap(t => part.slice(0, 4).map(o =>
      ({ value: t.value + o.value, weight: Math.min(t.weight, o.weight) })));
  }
  return strongest(results);
}

function strongest(list) {
  const best = new Map();
  list.forEach(({ value, weight }) => best.set(value, Math.max(best.get(value) || 0, weight)));
  return [...best].map(([value, weight]) => ({ value, weight })).sort((a, b) => b.weight - a.weight);
}

// Puts several lists for the same amount together, adding up the votes.
function pool(...lists) {
  const votes = new Map();
  lists.flat().forEach(({ value, weight }) => votes.set(value, (votes.get(value) || 0) + weight));
  return [...votes].map(([value, weight]) => ({ value, weight })).sort((a, b) => b.weight - a.weight);
}

// Picks one value from what was read on its line ("read"), what the arithmetic says it
// should be ("sums", each from different lines) and other places it's printed ("copies").
// It's sure when two of those agree and no other value comes close. A copy is weaker than
// a sum, since the same digit can be misread the same way twice.
function settle(read, sums, copies = []) {
  const votes = new Map();
  const count = (list, kind) => list.forEach(({ value, weight }) => {
    const vote = votes.get(value) || { value, score: 0, read: 0, sums: 0, copies: 0 };
    vote.score += kind === 'sums' ? weight * 2 : weight;
    vote[kind] += 1;
    votes.set(value, vote);
  });
  count(read, 'read');
  sums.forEach(list => count(list, 'sums'));
  copies.forEach(list => count(list, 'copies'));
  const proof = v => v.sums + (v.read ? 1 : 0) + (v.copies ? 0.5 : 0);
  const ranked = [...votes.values()].map(v => ({ ...v, score: v.score * Math.max(1, proof(v)) }))
    .sort((a, b) => b.score - a.score);
  if (!ranked.length) return EMPTY;
  const [first, second] = ranked;
  const clear = !second || first.score >= second.score * 1.5;
  return { value: first.value, sure: clear && proof(first) >= 1.5 && (first.sums > 0 || first.read > 0) };
}

export function parseReceipt(texts, today) {
  const passes = texts.map(readPass);
  const get = key => candidates(passes, key);
  const seen = name => passes.some(p => p.sections.has(name));
  const ZERO = [{ value: 0, weight: texts.length }];
  const line = (section, name) => (seen(section) || get(`${section}.${name}`).length ? get(`${section}.${name}`) : ZERO);

  // Gross sales is printed at the top and again as the amount of all payments.
  const gross = pool(get('gross'), get('all.amount'),
    sum(['cash', 'credit', 'other'].map(section => line(section, 'amount'))));
  const guests = get('guests')[0];
  const average = get('average')[0];
  const perGuest = guests && average ? guests.value * average.value : null;
  const fitsGuests = ({ value }) => perGuest !== null && Math.abs(value - perGuest) <= guests.value / 2 + 1;
  const net = [get('net'), missing(gross, [get('tax')]), get('itemSum')];
  const netSales = settle(net[0], [net[1], net[2], strongest(net.flat().filter(fitsGuests)).slice(0, 1)]);

  // Tips and gratuity under each kind of payment: amount + tips + gratuity = total.
  const other = seen('other') ? {
    tips: settle(get('other.tips'), [missing(get('other.total'), [get('other.amount'), get('other.gratuity')])]).value || 0,
    gratuity: get('other.gratuity')[0]?.value || 0,
  } : { tips: 0, gratuity: 0 };
  const known = value => [{ value, weight: texts.length }];
  const cardTips = list => missing(list, [known(other.tips)]); // non-cash tips without the other kinds

  let card = EMPTY;
  if (seen('credit') || get('credit.tips').length) {
    const gratuity = settle(get('credit.gratuity'),
      [missing(get('credit.total'), [get('credit.amount'), get('credit.tips')])],
      [missing(get('fees'), [line('cash', 'gratuity'), known(other.gratuity)])]);
    const tips = settle(get('credit.tips'), [
      missing(get('credit.total'), [get('credit.amount'), gratuity.value === null ? [] : known(gratuity.value)]),
      missing(get('all.tips'), [get('cash.tips'), known(other.tips)]),
      cardTips(missing(get('paid'), [gross, get('fees')])),
    ], [cardTips(get('nonCash'))]);
    if (tips.value !== null) {
      card = {
        value: tips.value + (gratuity.value || 0), sure: tips.sure && gratuity.sure,
        tips: tips.value, gratuity: gratuity.value || 0,
      };
    }
  }

  let cash = EMPTY;
  if (seen('cash') || get('cash.tips').length) {
    const gratuity = settle(get('cash.gratuity'),
      [missing(get('cash.total'), [get('cash.amount'), get('cash.tips')])],
      [missing(get('fees'), [card.value === null ? [] : known(card.gratuity), known(other.gratuity)])]);
    const tips = settle(get('cash.tips'), [
      missing(get('cash.total'), [get('cash.amount'), known(gratuity.value || 0)]),
      card.value === null ? [] : missing(get('all.tips'), [known(card.tips), known(other.tips)]),
    ]);
    if (tips.value !== null) {
      cash = { value: tips.value + (gratuity.value || 0), sure: tips.sure && gratuity.sure };
    }
  }

  const noCashSection = !seen('cash') && !get('cash.tips').length;
  if (card.sure && noCashSection) {
    // The cash part isn't printed when nobody paid cash. A garbled heading looks the
    // same, so it only counts as confirmed when the other payments cover all the sales.
    const others = seen('other') ? get('other.amount') : ZERO;
    const paid = sum([get('credit.amount'), others]);
    const allPaidByCard = paid.some(p => get('gross').some(g => g.value === p.value));
    if (get('all.tips').some(a => a.value === card.tips + other.tips)) cash = { value: 0, sure: allPaidByCard };
  }

  const strip = ({ value, sure }) => ({ value, sure });
  return {
    date: readDate(texts, today),
    times: readTimes(texts),
    netSales: strip(netSales),
    cardTips: strip(card),
    cashTips: strip(cash),
    otherTips: other.tips + other.gratuity,
  };
}

// Too little was read to be worth correcting by hand. Usually a soft or distant photo.
export const isUnreadable = ({ netSales, cardTips, cashTips }) => {
  const money = [netSales, cardTips, cashTips];
  return money.filter(m => m.value === null).length >= 2 || !money.some(m => m.sure);
};

export const isComplete = r =>
  [r.date, r.times, r.netSales, r.cardTips, r.cashTips].every(field => field.sure);
