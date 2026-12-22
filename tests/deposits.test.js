import { describe, equal, ok, test } from './harness.js';
import * as act from '../js/core/actions.js';
import { apportion, depositPlan } from '../js/core/deposits.js';
import { monthSummary } from '../js/core/budget.js';
import { validateState } from '../js/core/backup.js';
import { P, TODAY, account, bill, goal, household, income, monthly } from './fixtures.js';

const JULY = '2026-07';
const brief = (places) => places.map((p) => [p.kind, p.accountId, p.amount, p.stays, p.items.map((i) => i.name)]);
const adds = (plan) => plan.incomes.every((i) => i.net === i.direct + i.gives + i.left);

describe('Deposit plan', () => {
  test('splits exactly, with the leftover centavos going to the largest remainders', () => {
    equal(apportion(100, [1, 1, 1]), [34, 33, 33]);
    equal(apportion(2400000, [3000000, 900000]), [1846154, 553846]);
    equal(apportion(P(1000), [0, 5]), [0, P(1000)]);
    equal(apportion(500, [0, 0]), [0, 0]);
    equal(apportion(0, [3]), [0]);
  });

  /** Two incomes paid into different accounts, a bill, everyday spending and a goal. */
  function twoIncomes() {
    const s = household();
    const payroll = account(s, 'Payroll');
    const wallet = account(s, 'Wallet', 'ewallet');
    const savings = account(s, 'Savings', 'savings');
    const alpha = income(s, { label: 'Alpha pay', accountId: payroll.id, segment: { amount: P(30000) } });
    const bravo = income(s, { label: 'Bravo pay', accountId: wallet.id, segment: { amount: P(10000), schedule: monthly('2026-06-05') } });
    bill(s, { name: 'Rent', categoryId: 'cat_other', amount: P(12000), accountId: payroll.id, schedule: monthly('2026-06-10') });
    bill(s, { name: 'Phone', amount: P(1000), schedule: monthly('2026-06-08'), funding: { sourceId: bravo.id, rule: 'first' } });
    act.setPlan(s, null, 'cat_food', { planned: P(8000), limit: null });
    goal(s, { monthly: P(4000), accountId: savings.id });
    return { s, payroll, wallet, savings, alpha, bravo };
  }

  test('each income gives the same share, and money stays where the account pays', () => {
    const { s, payroll, wallet, savings } = twoIncomes();
    equal(validateState(s), []);
    const plan = depositPlan(s, JULY, TODAY);
    const [alpha, bravo] = plan.incomes;
    equal([alpha.name, bravo.name], ['Alpha pay', 'Bravo pay'], 'in alphabetical order');
    equal([plan.needed, plan.pool, plan.uncovered], [P(24000), P(39000), []]);
    // 24,000 of 39,000 shared: about 61.5% of each income's shared money.
    equal([alpha.gives, bravo.gives], [1846154, 553846]);
    ok(Math.abs(alpha.gives / P(30000) - bravo.gives / P(9000)) < 0.000001, 'the same share of what each brings in');

    equal([bravo.direct, brief(bravo.directPlaces)], [P(1000), [['account', wallet.id, P(1000), true, ['Phone']]]], 'its own direct expense first');
    equal(brief(alpha.places), [
      ['account', payroll.id, P(12000), true, ['Rent']],
      ['everyday', null, 646154, false, ['Everyday spending']],
    ], 'rent stays in the account that pays it');
    equal(brief(bravo.places), [
      ['everyday', null, 153846, false, ['Everyday spending']],
      ['account', savings.id, P(4000), false, ['Emergency fund']],
    ]);
    equal([alpha.left, bravo.left], [1153846, 346154]);
    ok(adds(plan), 'each income adds up to its take-home pay');
    equal(plan.left, monthSummary(s, JULY, TODAY).forecast.surplus, 'what is left is Remaining on Home');
  });

  test('when the pay is not enough, bills come first, then everyday spending, then goals', () => {
    const s = household();
    income(s, { segment: { amount: P(10000) } });
    bill(s, { name: 'Rent', categoryId: 'cat_other', amount: P(6000), schedule: monthly('2026-06-10') });
    act.setPlan(s, null, 'cat_food', { planned: P(3000), limit: null });
    goal(s, { monthly: P(2000) });
    const plan = depositPlan(s, JULY, TODAY);
    const [pay] = plan.incomes;
    equal([pay.gives, pay.left, plan.left], [P(10000), 0, P(-1000)]);
    equal(plan.uncovered, [{ kind: 'goal', name: 'Emergency fund', amount: P(1000) }]);
    equal(brief(pay.places), [
      ['bill', null, P(6000), false, ['Rent']],
      ['everyday', null, P(3000), false, ['Everyday spending']],
      ['goal', null, P(1000), false, ['Emergency fund']],
    ], 'with no account set, the money is set aside by purpose');
    equal(plan.left, monthSummary(s, JULY, TODAY).forecast.surplus);
  });

  test('what a payday cannot cover goes where that bill is paid from', () => {
    const { s, payroll, wallet, bravo } = twoIncomes();
    bill(s, { name: 'Studio', amount: P(12000), schedule: monthly('2026-06-06'), funding: { sourceId: bravo.id, rule: 'first' } });
    const plan = depositPlan(s, JULY, TODAY);
    const [alpha, b] = plan.incomes;
    equal([b.direct, b.gives, b.left], [P(10000), 0, 0], 'all of it goes to the studio, which is due first');
    equal(brief(alpha.places).slice(0, 2), [
      ['account', payroll.id, P(12000), true, ['Rent']],
      ['account', wallet.id, P(3000), false, ['Studio', 'Phone']],
    ]);
    equal(alpha.places[1].items.map((i) => i.amount), [P(2000), P(1000)]);
    ok(adds(plan));
    equal(plan.left, monthSummary(s, JULY, TODAY).forecast.surplus);
  });

  test('money taken out of a goal is used before any income', () => {
    const s = household();
    const payroll = account(s, 'Payroll');
    const savings = account(s, 'Savings', 'savings');
    income(s, { accountId: payroll.id, segment: { amount: P(10000) } });
    bill(s, { name: 'Rent', categoryId: 'cat_other', amount: P(6000), accountId: payroll.id, schedule: monthly('2026-06-10') });
    const g = goal(s, { monthly: 0, accountId: savings.id });
    const entry = (type, amount, date) => act.addGoalEntry(s, { goalId: g.id, type, amount, date, fromAccountId: null, toAccountId: null }, TODAY);
    entry('extra', P(5000), '2026-05-10');
    entry('withdrawal', P(3000), '2026-06-12');
    const plan = depositPlan(s, '2026-06', TODAY);
    equal(plan.fromGoals.map((r) => [r.name, brief(r.places)]), [['Emergency fund', [['account', payroll.id, P(3000), false, ['Rent']]]]]);
    equal([plan.incomes[0].gives, plan.incomes[0].left, plan.left], [P(3000), P(7000), P(7000)]);
    equal(plan.left, monthSummary(s, '2026-06', TODAY).forecast.surplus);
  });
});
