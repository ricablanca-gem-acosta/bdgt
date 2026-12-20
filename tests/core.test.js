import { describe, equal, ok, test } from './harness.js';
import { amountToInput, formatMoney, formatPercent, mulDiv, parseAmount, parsePercent, percentOf, shareOf } from '../js/core/money.js';
import { addDays, addMonths, diffMonths, isDate, monthEnd, timeUntil, todayKey, weekday } from '../js/core/dates.js';
import { describeSchedule, patternDates, scheduleDates, scheduleProblem } from '../js/core/schedule.js';
import { defaultPreset, estimateDeductions, estimateMonth, estimatePreset, ruleFor, withholdingTax } from '../js/core/payroll.js';
import { P, monthly } from './fixtures.js';

describe('Money', () => {
  test('parses pesos into exact centavos', () => {
    equal(parseAmount('125.50'), 12550);
    equal(parseAmount('₱1,234.5'), 123450);
    equal(parseAmount('0.29'), 29);
    equal(parseAmount('.5'), 50);
    equal(parseAmount('1005.15'), 100515);
  });
  test('rejects anything that is not an amount', () => {
    for (const bad of ['', '.', 'abc', '1.234', '-5', '1e3', '12.3.4', '99999999999999']) equal(parseAmount(bad), null, bad);
    equal(parseAmount('-5', { allowNegative: true }), -500);
  });
  test('formats with the peso sign, separators and a true minus', () => {
    equal(formatMoney(123456789), '₱1,234,567.89');
    equal(formatMoney(-5), '−₱0.05');
    equal(formatMoney(100, { plus: true }), '+₱1.00');
    equal(amountToInput(12550), '125.50');
    equal(amountToInput(10000), '100');
  });
  test('rounds half away from zero without floating point', () => {
    equal(mulDiv(5, 1, 2), 3);
    equal(mulDiv(-5, 1, 2), -3);
    equal(percentOf(9_999_999_999_999, 10_000), 9_999_999_999_999);
    equal(percentOf(333, 250), 8);
    equal(parsePercent('2.5%'), 250);
    equal(parsePercent('101'), null);
    equal(formatPercent(250), '2.5%');
  });
  test('splits without losing a centavo', () => {
    const shares = [0, 1, 2].map((i) => shareOf(10000, 3, i));
    equal(shares, [3333, 3333, 3334]);
  });
});

describe('Dates', () => {
  test('handles month ends, leap years and year boundaries', () => {
    equal(monthEnd('2028-02'), '2028-02-29');
    equal(addMonths('2026-12', 1), '2027-01');
    equal(addMonths('2026-01', -1), '2025-12');
    equal(diffMonths('2025-11', '2026-02'), 3);
    equal(addDays('2026-12-31', 1), '2027-01-01');
    ok(isDate('2028-02-29') && !isDate('2026-02-29') && !isDate('2026-13-01') && !isDate('2026-1-1'));
    equal(weekday('2026-12-20'), 'Sunday');
  });
  test('uses the local calendar day', () => {
    equal(todayKey(new Date(2026, 0, 31, 23, 59)), '2026-01-31');
  });
  test('describes time remaining', () => {
    equal(timeUntil('2026-06-15', '2026-06-15'), 'due today');
    equal(timeUntil('2026-06-16', '2026-06-15'), 'due tomorrow');
    equal(timeUntil('2026-06-12', '2026-06-15'), '3 days late');
  });
});

describe('Recurrence', () => {
  test('monthly from January 31 uses the last day of short months and returns to 31', () => {
    equal(scheduleDates(monthly('2026-01-31'), '2026-01-01', '2026-05-31'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    equal(scheduleDates(monthly('2028-01-31'), '2028-02-01', '2028-02-29'), ['2028-02-29']);
  });
  test('keeps the intended day when a new version starts in February', () => {
    equal(scheduleDates(monthly('2026-02-28', { day: 31 }), '2026-02-01', '2026-03-31'), ['2026-02-28', '2026-03-31']);
  });
  test('twice a month uses two calendar dates', () => {
    const s = { freq: 'semimonthly', start: '2026-01-20', days: [30, 15], end: null };
    equal(scheduleDates(s, '2026-01-01', '2026-03-31'), ['2026-01-30', '2026-02-15', '2026-02-28', '2026-03-15', '2026-03-30']);
    ok(/February/.test(scheduleProblem({ ...s, days: [29, 31] })));
  });
  test('every two weeks is always 14 days, across months and years', () => {
    equal(scheduleDates({ freq: 'biweekly', start: '2026-12-11', end: null }, '2026-12-20', '2027-01-31'), ['2026-12-25', '2027-01-08', '2027-01-22']);
  });
  test('weekly, yearly, custom and one-time schedules', () => {
    equal(scheduleDates({ freq: 'weekly', start: '2026-06-01', end: '2026-06-15' }, '2026-06-01', '2026-06-30'), ['2026-06-01', '2026-06-08', '2026-06-15']);
    equal(scheduleDates({ freq: 'annual', start: '2024-02-29', end: null }, '2025-01-01', '2028-12-31'), ['2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']);
    equal(scheduleDates({ freq: 'custom', start: '2026-01-31', interval: 3, unit: 'month', end: null }, '2026-02-01', '2026-12-31'), ['2026-04-30', '2026-07-31', '2026-10-31']);
    equal(scheduleDates({ freq: 'custom', start: '2026-06-01', interval: 10, unit: 'day', end: null }, '2026-06-02', '2026-06-30'), ['2026-06-11', '2026-06-21']);
    equal(scheduleDates({ freq: 'once', start: '2026-06-09', end: null }, '2026-06-01', '2026-06-30'), ['2026-06-09']);
  });
  test('any window returns the same dates as one long walk', () => {
    for (const s of [monthly('2026-01-31'), { freq: 'weekly', start: '2026-01-05', end: null }, { freq: 'custom', start: '2026-01-31', interval: 5, unit: 'month', end: null }]) {
      const whole = scheduleDates(s, '2026-01-01', '2028-12-31');
      let month = '2026-01';
      const pieces = [];
      while (month <= '2028-12') {
        pieces.push(...scheduleDates(s, `${month}-01`, monthEnd(month)));
        month = addMonths(month, 1);
      }
      equal(pieces, whole);
    }
  });
  test('rejects impossible schedules', () => {
    ok(scheduleProblem(monthly('2026-02-30')));
    ok(scheduleProblem({ freq: 'custom', start: '2026-01-01', interval: 0, unit: 'day', end: null }));
    ok(scheduleProblem(monthly('2026-02-01', { end: '2026-01-01' })));
    equal(describeSchedule(monthly('2026-01-31')), '31st of each month');
  });
});

describe('Philippine payroll rules', () => {
  const rule = (item, pay, date = '2026-06-15') => ruleFor(item, date).compute(pay);
  test('SSS brackets match Circular 2024-006', () => {
    // [monthly pay, employee share] read from the published table
    for (const [pay, share] of [[1000, 250], [5249.99, 250], [5250, 275], [5749.99, 275], [5750, 300], [14750, 750], [20249.99, 1000], [20250, 1025], [24750, 1250], [34249.99, 1700], [34250, 1725], [34749.99, 1725], [34750, 1750], [200000, 1750]]) {
      equal(rule('sss', P(pay)), P(share), `pay ${pay}`);
    }
  });
  test('PhilHealth applies the floor, ceiling and half share', () => {
    for (const [pay, share] of [[5000, 250], [10000, 250], [10000.01, 250], [30000, 750], [99999.99, 2500], [100000, 2500], [250000, 2500]]) equal(rule('philhealth', P(pay)), P(share), `pay ${pay}`);
  });
  test('Pag-IBIG changes rate above ₱1,500 and stops at ₱200', () => {
    for (const [pay, share] of [[1500, 15], [1500.01, 30], [9999, 199.98], [10000, 200], [80000, 200]]) equal(rule('pagibig', P(pay)), P(share), `pay ${pay}`);
  });
  test('BIR tables at every bracket edge', () => {
    const cases = {
      monthly: [[20833, 0], [20834, 0.15], [33332, 1874.85], [33333, 1875], [66667, 8541.80], [166667, 33541.80], [666667, 183541.80], [666767, 183576.80]],
      semimonthly: [[10417, 0], [16667, 937.50], [33333, 4270.70], [83333, 16770.70], [333333, 91770.70]],
      weekly: [[4808, 0], [7692, 432.60], [15385, 1971.20], [38462, 7740.45], [153846, 42355.65]],
    };
    for (const [period, rows] of Object.entries(cases)) for (const [pay, tax] of rows) equal(withholdingTax(P(pay), period), P(tax), `${period} ${pay}`);
  });
  const estimate = (schedule, gross, original, preset = defaultPreset()) => estimatePreset({ preset, schedule, gross: P(gross), date: original });
  const amounts = (r) => Object.fromEntries(r.lines.map((l) => [l.id, l.amount]));

  test('a ₱50,000 monthly salary', () => {
    // SSS 1,750 + PhilHealth 1,250 + Pag-IBIG 200; tax on 46,800 = 1,875 + 20% of 13,467
    equal(amounts(estimate(monthly('2026-06-30'), 50000, '2026-06-30')), { sss: P(1750), philhealth: P(1250), pagibig: P(200), tax: P(4568.40) });
  });
  test('twice-monthly pay is charged one month of contributions, not two', () => {
    const schedule = { freq: 'semimonthly', start: '2026-06-15', days: [15, 30], end: null };
    const total = (preset) => ['2026-06-15', '2026-06-30'].map((d) => amounts(estimate(schedule, 25000, d, preset)).sss);
    equal(total(), [P(875), P(875)]);
    equal(total({ ...defaultPreset(), timing: 'first' }), [P(1750), 0]);
    equal(total({ ...defaultPreset(), timing: 'last' }), [0, P(1750)]);
  });
  test('a full month adds up every payday, whatever day tracking starts', () => {
    const schedule = { freq: 'semimonthly', start: '2026-06-30', days: [15, 30], end: null };
    const segment = { basis: 'gross', amount: P(25000), schedule, deductions: [{ id: 'd1', name: 'Loan', kind: 'fixed', value: P(500) }], preset: defaultPreset() };
    const one = estimateDeductions({ segment, date: '2026-06-30' });
    const month = estimateMonth({ segment, date: '2026-06-30' });
    equal([month.count, month.gross, month.net], [2, P(50000), one.net * 2]);
    equal(amounts(month), { sss: P(1750), philhealth: P(1250), pagibig: P(200), tax: amounts(one).tax * 2, d1: P(500) });
    // One different payday changes only its own share of the month.
    equal(estimateMonth({ segment: { ...segment, preset: null }, gross: P(30000), date: '2026-06-30' }).gross, P(55000));
    equal(estimateMonth({ segment: { ...segment, basis: 'net', deductions: [], preset: null }, date: '2026-06-30' }), { count: 2, gross: null, lines: [], net: P(50000) });
    equal(estimateMonth({ segment: { ...segment, schedule: monthly('2026-06-30') }, date: '2026-06-30' }).gross, P(25000));
    equal(estimateMonth({ segment: { ...segment, preset: null, schedule: { freq: 'weekly', start: '2026-07-24', end: null } }, date: '2026-07-24' }).count, 5);
  });
  test('a typed deduction counts once a month, however often pay comes', () => {
    const loan = (schedule, timing, over = {}) => {
      const segment = { basis: 'gross', amount: P(30000), schedule, preset: null, deductions: [{ id: 'd1', name: 'Loan', kind: 'fixed', value: P(5000.01), timing, ...over }] };
      const each = patternDates(schedule, '2026-06').map((date) => estimateDeductions({ segment, date }).lines[0].amount);
      equal(estimateMonth({ segment, date: '2026-06-05' }).lines[0].amount, each.reduce((a, b) => a + b, 0));
      return each;
    };
    const twice = { freq: 'semimonthly', start: '2026-06-01', days: [15, 30], end: null };
    equal(loan(twice), [P(2500), P(2500.01)]);
    equal(loan(twice, 'split'), [P(2500), P(2500.01)]);
    equal(loan(twice, 'first'), [P(5000.01), 0]);
    equal(loan(twice, 'last'), [0, P(5000.01)]);
    equal(loan(twice, 'each'), [P(5000.01), P(5000.01)]);
    equal(loan(twice, 'each', { kind: 'percent', value: 100 }), [P(300), P(300)], 'a percentage is already per payday');
    equal(loan(monthly('2026-06-05')), [P(5000.01)]);
    equal(loan({ freq: 'weekly', start: '2026-06-05', end: null }, 'split'), [P(1250), P(1250), P(1250), P(1250.01)]);
  });
  test('your own SSS amount follows the chosen payday, and your own tax is split', () => {
    const schedule = { freq: 'semimonthly', start: '2026-06-01', days: [15, 30], end: null };
    const own = (timing) => {
      const preset = { ...defaultPreset(), timing };
      preset.items.sss.override = P(1200);
      preset.items.tax.override = P(3000);
      return ['2026-06-15', '2026-06-30'].map((d) => { const { sss, tax } = amounts(estimate(schedule, 25000, d, preset)); return [sss, tax]; });
    };
    equal(own('split'), [[P(600), P(1500)], [P(600), P(1500)]]);
    equal(own('first'), [[P(1200), P(1500)], [0, P(1500)]]);
    equal(own('last'), [[0, P(1500)], [P(1200), P(1500)]]);
  });
  test('a schedule that starts mid-month still uses the full month for brackets', () => {
    const schedule = { freq: 'semimonthly', start: '2026-06-30', days: [15, 30], end: null };
    equal(amounts(estimate(schedule, 25000, '2026-06-30')).sss, P(875));
  });
  test('weekly contributions over a whole month add up to one monthly share', () => {
    const schedule = { freq: 'weekly', start: '2026-07-24', end: null };
    const paydays = patternDates(schedule, '2026-07');
    equal(paydays.length, 5);
    const sss = paydays.map((d) => amounts(estimate(schedule, 7001, d)).sss);
    equal(sss.reduce((a, b) => a + b), P(1750));
  });
  test('every-two-weeks pay explains that no BIR table covers it', () => {
    const r = estimate({ freq: 'biweekly', start: '2026-06-05', end: null }, 20000, '2026-06-05');
    equal(amounts(r).tax, undefined);
    ok(r.gaps.some((g) => /Withholding tax/.test(g)));
  });
  test('pay dated before a verified schedule is a gap, not a guess', () => {
    const r = estimate(monthly('2024-06-30'), 30000, '2024-06-30');
    equal(amounts(r).sss, undefined);
    ok(r.gaps.some((g) => /SSS/.test(g)));
    ok(amounts(r).philhealth > 0);
  });
  test('items can be turned off or overridden, and tax follows the contributions used', () => {
    const preset = defaultPreset();
    preset.items.sss.override = P(1000);
    preset.items.pagibig.enabled = false;
    equal(amounts(estimate(monthly('2026-06-30'), 50000, '2026-06-30', preset)), { sss: P(1000), philhealth: P(1250), tax: P(1875 + 0.2 * (47750 - 33333)) });
    preset.items.tax.override = 0;
    equal(amounts(estimate(monthly('2026-06-30'), 50000, '2026-06-30', preset)).tax, 0);
  });
  test('PhilHealth can use a separate basic salary', () => {
    equal(amounts(estimate(monthly('2026-06-30'), 50000, '2026-06-30', { ...defaultPreset(), monthlyBasic: P(40000) })).philhealth, P(1000));
  });
  test('custom deductions apply once, and net pay skips them all', () => {
    const segment = { basis: 'gross', amount: P(50000), schedule: monthly('2026-06-30'), preset: null, deductions: [{ id: 'a', name: 'Loan', kind: 'fixed', value: P(1500) }, { id: 'b', name: 'Insurance', kind: 'percent', value: 100 }] };
    equal(estimateDeductions({ segment, date: '2026-06-30' }).net, P(48000));
    const net = estimateDeductions({ segment: { ...segment, basis: 'net' }, date: '2026-06-30' });
    equal([net.gross, net.net, net.lines.length], [null, P(50000), 0]);
  });
});
