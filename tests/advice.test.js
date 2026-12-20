import { describe, equal, ok, test } from './harness.js';
import * as act from '../js/core/actions.js';
import { adviceText, hasFigures } from '../js/core/advice.js';
import { monthSummary } from '../js/core/budget.js';
import { formatMoney } from '../js/core/money.js';
import { occurrenceId } from '../js/core/model.js';
import { P, TODAY, account, bill, goal, household, income, monthly, spend } from './fixtures.js';

const peso = (amount) => formatMoney(amount).replace('−', '-');

describe('Text for an AI assistant', () => {
  function home() {
    const s = household();
    const bank = account(s, 'Secret Bank 1234', 'bank', P(50000));
    const card = account(s, 'Secret Card', 'card', P(8000));
    const job = income(s, { label: 'Ana salary', notes: 'private note', accountId: bank.id, segment: { basis: 'gross', amount: P(50000), deductions: [{ id: 'd1', name: 'Salary loan', kind: 'fixed', value: P(5000) }] } });
    income(s, { label: 'Ben salary', segment: { amount: P(10000), schedule: monthly('2026-06-25') } });
    act.confirmIncome(s, occurrenceId(job.id, '2026-06-01'), { gross: P(50000), deductions: [{ name: 'Salary loan', amount: P(5000) }], net: null, date: '2026-06-01', accountId: bank.id, notes: '' }, TODAY);
    bill(s, { name: 'Rent | flat\n# two', amount: P(15000), schedule: monthly('2026-06-05'), notes: 'private note' });
    bill(s, { name: 'Card bill', kind: 'card', categoryId: null, cardAccountId: card.id, accountId: bank.id, amount: P(8000), schedule: monthly('2026-06-20') });
    act.setPlan(s, null, 'cat_food', { planned: P(9000), limit: P(10000) });
    spend(s, P(9500), { description: 'private lunch' });
    spend(s, P(700), {}, '2026-05-20');
    goal(s, { targetDate: '2026-12-31' });
    return s;
  }
  test('carries the same totals as the app', () => {
    const s = home();
    const before = JSON.stringify(s);
    const text = adviceText(s, TODAY);
    const { forecast, planned, actual, remainingToday } = monthSummary(s, '2026-06', TODAY);
    ok(text.includes(`| Take-home pay | ${peso(planned.net)} | ${peso(actual.net)} | ${peso(forecast.net)} |`));
    ok(text.includes(`| Left over | ${peso(planned.remaining)} | ${peso(actual.remaining)} | ${peso(forecast.surplus)} |`));
    ok(text.includes(`Left of the shared budget today: ${peso(remainingToday)}`));
    ok(/Overdue: 1 bill, ₱15,000.00/.test(text));
    ok(/due before Jun 25, 2026, overdue ones included: ₱23,000.00/.test(text));
    ok(/₱9,500.00 spent, ₱500.00 left/.test(text));
    ok(/Salary loan ₱5,000.00/.test(text));
    ok(/Owed on credit cards: ₱8,000.00/.test(text));
    ok(/Pointed summary/.test(text) && /Advice/.test(text));
    equal(JSON.stringify(s), before, 'reading changes nothing');
  });
  test('leaves out sources, account names, descriptions and notes', () => {
    equal(adviceText(home(), TODAY).match(/Ana|Ben|Secret|private|cat_|undefined|NaN|null|false/g), null);
  });
  test('a typed name cannot break a table or start a heading', () => {
    const text = adviceText(home(), TODAY);
    ok(text.includes('| Rent / flat # two |'));
    for (const block of text.split('\n\n').filter((b) => b.startsWith('|'))) equal(new Set(block.trim().split('\n').map((l) => l.split('|').length)).size, 1);
  });
  test('a month recorded only in part is marked and kept out of the averages', () => {
    const s = household();
    account(s, 'Bank', 'bank', P(30000));
    income(s, { segment: { amount: P(20000) } });
    bill(s, { amount: P(10000), schedule: monthly('2026-06-20') });
    spend(s, P(500), {}, '2026-05-20');
    const early = adviceText(s, TODAY);
    ok(/about 3 months of spending at this month's expected level/.test(early), 'not 60 months of 500 pesos');
    ok(/\| May 2026 \(from May 20\) \|/.test(early) && /May 2026 is incomplete and is left out/.test(early));
    equal(/Average of|In May 2026/.test(early), false);
    spend(s, P(14500), {}, '2026-04-02');
    const later = adviceText(s, TODAY);
    ok(/Average of the last 2 full months: take-home pay ₱0.00, spending ₱7,500.00/.test(later));
    ok(/about 4 months of average spending/.test(later));
    equal(/incomplete/.test(later), false);
  });
  test('many months short are summed up, a few are listed', () => {
    const s = household();
    income(s, { segment: { amount: P(20000) } });
    bill(s, { amount: P(12000), schedule: { freq: 'annual', start: '2026-08-10', end: null } });
    act.setPlan(s, null, 'cat_food', { planned: P(9000), limit: null });
    ok(/fall short in the next 12: August 2026 by ₱1,000.00\n/.test(adviceText(s, TODAY)));
    act.setPlan(s, null, 'cat_food', { planned: P(21000), limit: null });
    ok(/12 of the next 12 months are expected to fall short, starting with June 2026 by ₱1,000.00. The worst is August 2026 by ₱13,000.00/.test(adviceText(s, TODAY)));
  });
  test('says what is missing instead of showing it as zero', () => {
    const s = household();
    equal(hasFigures(s), false);
    ok(/No income has been added/.test(adviceText(s, TODAY)));
    spend(s, P(100));
    equal(hasFigures(s), true);
    ok(/no plan for everyday spending/.test(adviceText(s, TODAY)));
    equal(adviceText(s, TODAY).match(/undefined|NaN|null|false/g), null);
  });
});
