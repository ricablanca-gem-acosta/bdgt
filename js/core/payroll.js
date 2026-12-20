// Philippine employee payroll deductions, versioned by effective date.
// Every figure below was read from the linked official document on `VERIFIED_ON`.
// To add a new schedule, append an entry with its own `from` date. Never edit an old one:
// confirmed receipts keep their own copy of the amounts and are not recomputed.

import { mulDiv, percentOf, shareOf } from './money.js';
import { monthOf } from './dates.js';
import { patternDates } from './schedule.js';

export const VERIFIED_ON = '2026-12-20';
const P = 100; // centavos in a peso

/** SSS employee share: 5% of the monthly salary credit, in ₱500 steps from ₱5,000 to ₱35,000. */
function sss2025(monthlyPay) {
  let credit;
  if (monthlyPay < 5250 * P) credit = 5000 * P;
  else if (monthlyPay >= 34_750 * P) credit = 35_000 * P;
  else credit = 5500 * P + Math.floor((monthlyPay - 5250 * P) / (500 * P)) * 500 * P;
  return percentOf(credit, 500);
}

/** PhilHealth: 5% of basic salary between ₱10,000 and ₱100,000, half paid by the employee. */
function philHealth2024(monthlyBasic) {
  const base = Math.min(Math.max(monthlyBasic, 10_000 * P), 100_000 * P);
  return percentOf(base, 250);
}

/** Pag-IBIG: 1% up to ₱1,500 of fund salary, otherwise 2%, on at most ₱10,000. */
function pagIbig2024(monthlyPay) {
  return percentOf(Math.min(monthlyPay, 10_000 * P), monthlyPay <= 1500 * P ? 100 : 200);
}

/** [over, base tax, rate in basis points], all in centavos. */
const BIR_2023 = {
  weekly: [[4808_00, 0, 1500], [7692_00, 432_60, 2000], [15_385_00, 1971_20, 2500], [38_462_00, 7740_45, 3000], [153_846_00, 42_355_65, 3500]],
  semimonthly: [[10_417_00, 0, 1500], [16_667_00, 937_50, 2000], [33_333_00, 4270_70, 2500], [83_333_00, 16_770_70, 3000], [333_333_00, 91_770_70, 3500]],
  monthly: [[20_833_00, 0, 1500], [33_333_00, 1875_00, 2000], [66_667_00, 8541_80, 2500], [166_667_00, 33_541_80, 3000], [666_667_00, 183_541_80, 3500]],
};

export function withholdingTax(taxable, period) {
  let tax = 0;
  for (const [over, base, rate] of BIR_2023[period]) {
    if (taxable >= over) tax = base + mulDiv(taxable - over, rate, 10_000);
  }
  return tax;
}

export const ITEMS = [['sss', 'SSS'], ['philhealth', 'PhilHealth'], ['pagibig', 'Pag-IBIG'], ['tax', 'Withholding tax']];

export const RULES = {
  sss: [{
    id: 'sss-2025-01', from: '2025-01-01', compute: sss2025,
    summary: 'Employee share is 5% of the monthly salary credit (₱5,000 to ₱35,000), so ₱250 to ₱1,750 a month.',
    sources: [
      ['SSS Circular No. 2024-006', 'https://www.sss.gov.ph/wp-content/uploads/2024/12/CI-2024-006-Publication.pdf'],
      ['SSS contribution table', 'https://www.sss.gov.ph/sss-contribution-table/'],
    ],
  }],
  philhealth: [{
    id: 'philhealth-2024-01', from: '2024-01-01', compute: philHealth2024,
    summary: 'The premium is 5% of monthly basic salary (₱10,000 floor, ₱100,000 ceiling). The employee pays half, ₱250 to ₱2,500 a month.',
    sources: [
      ['PhilHealth Circular No. 2020-0005', 'https://www.philhealth.gov.ph/circulars/2020/circ2020-0005.pdf'],
      ['PhilHealth Advisory No. 2025-0002', 'https://www.philhealth.gov.ph/advisories/2025/PA2025-0002.pdf'],
      ['PhilHealth Advisory No. 2026-0042', 'https://www.philhealth.gov.ph/advisories/2026/PA2026-0042.pdf'],
    ],
  }],
  pagibig: [{
    id: 'pagibig-2024-02', from: '2024-02-01', compute: pagIbig2024,
    summary: 'Employee savings are 2% of fund salary up to ₱10,000, so at most ₱200 a month (1% when pay is ₱1,500 or less).',
    sources: [['DBM Circular Letter No. 2024-2, quoting Pag-IBIG Circular No. 460', 'https://www.dbm.gov.ph/wp-content/uploads/Issuances/2024/Circular-Letter/CIRCULAR-LETTER-NO-2024-2-DATED-FEBRUARY-01-2024.pdf']],
  }],
  tax: [{
    id: 'bir-2023-01', from: '2023-01-01', compute: withholdingTax,
    summary: 'Uses the weekly, semi-monthly or monthly BIR table on pay after mandatory contributions and any non-taxable pay.',
    sources: [
      ['BIR RR No. 11-2018, Annex E', 'https://bir-cdn.bir.gov.ph/local/pdf/Annex%20E%20RR%2011-2018.pdf'],
      ['BIR RR No. 11-2018', 'https://bir-cdn.bir.gov.ph/local/pdf/RR%20No.%2011-2018.pdf'],
    ],
  }],
};

export function ruleFor(item, date) {
  return RULES[item].filter((rule) => rule.from <= date).at(-1) ?? null;
}

/** Which BIR table a pay schedule maps to, or null when the published tables have no column for it. */
export function taxPeriod(s) {
  if (s.freq === 'monthly' || (s.freq === 'custom' && s.unit === 'month' && s.interval === 1)) return 'monthly';
  if (s.freq === 'semimonthly') return 'semimonthly';
  if (s.freq === 'weekly' || (s.freq === 'custom' && s.unit === 'week' && s.interval === 1)) return 'weekly';
  return null;
}

const hasMonthlyPattern = (s) => taxPeriod(s) !== null || s.freq === 'biweekly' || (s.freq === 'custom' && s.unit !== 'month');

/** When a monthly amount is taken. Only a person's own deductions can also be taken in full every payday. */
export const TIMINGS = [
  ['split', 'Split across the month’s paydays'],
  ['first', 'On the first payday of the month'],
  ['last', 'On the last payday of the month'],
];
export const EACH_PAYDAY = 'each';
export const DEDUCTION_TIMINGS = [...TIMINGS, [EACH_PAYDAY, 'This amount on every payday']];

const FIXED_DETAIL = { split: 'Fixed, split', first: 'Fixed, first payday', last: 'Fixed, last payday', each: 'Fixed, every payday' };

/** One payday's part of an amount given for the whole month. */
function shareFor(amount, timing, { count, index }) {
  if (timing === EACH_PAYDAY) return amount;
  if (timing === 'first') return index === 0 ? amount : 0;
  if (timing === 'last') return index === count - 1 ? amount : 0;
  return shareOf(amount, count, index);
}
/** Where a payday falls among all the paydays its month has, even ones before tracking began. */
function placeInMonth(schedule, original) {
  const paydays = patternDates(schedule, monthOf(original));
  return { count: Math.max(1, paydays.length), index: Math.max(0, paydays.indexOf(original)) };
}

export function defaultPreset() {
  const on = () => ({ enabled: true, override: null });
  return { monthlyBasic: null, nonTaxable: 0, timing: 'split', items: { sss: on(), philhealth: on(), pagibig: on(), tax: on() } };
}

/**
 * Estimate statutory deductions for one payday.
 * Contributions are monthly amounts: they are worked out once from the whole month's pay,
 * then split across that month's paydays (or taken on the first or last one). An amount the
 * person typed is a monthly amount too. Their own tax is always split, as tax is due each payday.
 */
export function estimatePreset({ preset, schedule, gross, regularGross = gross, date, original = date }) {
  const lines = [];
  const gaps = [];
  const place = placeInMonth(schedule, original);
  const monthlyPay = gross + regularGross * (place.count - 1);
  let contributions = 0;

  for (const [key, name] of ITEMS) {
    const item = preset.items[key];
    if (!item.enabled) continue;
    let amount = null;
    let detail = 'Set by you';
    if (item.override !== null) {
      amount = shareFor(item.override, key === 'tax' ? 'split' : preset.timing, place);
    } else if (gross > 0) {
      const rule = ruleFor(key, date);
      if (!rule) {
        gaps.push(`${name}: BDGT has no verified rule for pay dated before ${RULES[key][0].from}.`);
      } else if (key === 'tax') {
        const period = taxPeriod(schedule);
        if (!period) {
          gaps.push('Withholding tax: the published BIR tables BDGT uses cover weekly, twice-a-month and monthly pay only.');
        } else {
          const taxable = Math.max(0, gross - contributions - (preset.nonTaxable || 0));
          amount = rule.compute(taxable, period);
          detail = 'Estimate';
        }
      } else if (!hasMonthlyPattern(schedule)) {
        gaps.push(`${name}: this is a monthly contribution and this pay schedule has no regular monthly amount to base it on.`);
      } else {
        const monthly = rule.compute(key === 'philhealth' && preset.monthlyBasic ? preset.monthlyBasic : monthlyPay);
        amount = shareFor(monthly, preset.timing, place);
        detail = 'Estimate';
      }
    }
    if (amount === null) continue;
    if (key !== 'tax') contributions += amount;
    lines.push({ id: key, name, amount, estimated: item.override === null, detail });
  }
  return { lines, gaps };
}

/** Full deduction breakdown for one payment: statutory items first, then the user's own. */
export function estimateDeductions({ segment, gross = segment.amount, date, original = date }) {
  if (segment.basis === 'net') return { gross: null, lines: [], gaps: [], net: gross };
  const preset = segment.preset
    ? estimatePreset({ preset: segment.preset, schedule: segment.schedule, gross, regularGross: segment.amount, date, original })
    : { lines: [], gaps: [] };
  const place = placeInMonth(segment.schedule, original);
  const custom = segment.deductions.map((d) => ({
    id: d.id,
    name: d.name,
    amount: d.kind === 'percent' ? percentOf(gross, d.value) : shareFor(d.value, d.timing, place),
    estimated: false,
    detail: d.kind === 'percent' ? `${d.value / 100}% of gross` : place.count > 1 ? FIXED_DETAIL[d.timing ?? 'split'] : 'Fixed amount',
  }));
  // A payday cannot have more taken out than it pays, so the lines stop at what is left.
  let net = gross;
  const lines = [...preset.lines, ...custom].map((line) => {
    const amount = Math.min(line.amount, net);
    net -= amount;
    return { ...line, amount };
  });
  const asked = [...preset.lines, ...custom].reduce((total, line) => total + line.amount, 0);
  const gaps = gross > 0 && asked > gross ? [...preset.gaps, 'These deductions add up to more than the payment, so the estimate stops at its gross amount.'] : preset.gaps;
  return { gross, lines, gaps, net };
}

/** The same breakdown for every payday in the month, added up. `count` is how many there are. */
export function estimateMonth({ segment, gross = segment.amount, date, original = date }) {
  const paydays = patternDates(segment.schedule, monthOf(original));
  const lines = new Map();
  let total = 0;
  let net = 0;
  for (const day of paydays) {
    const e = estimateDeductions(day === original ? { segment, gross, date, original } : { segment, date: day });
    total += e.gross ?? 0;
    net += e.net;
    for (const line of e.lines) lines.set(line.id, { ...line, amount: line.amount + (lines.get(line.id)?.amount ?? 0) });
  }
  return { count: paydays.length, gross: segment.basis === 'net' ? null : total, lines: [...lines.values()], net };
}
