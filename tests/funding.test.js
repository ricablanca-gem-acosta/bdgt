import { describe, equal, ok, test, throws } from './harness.js';
import * as act from '../js/core/actions.js';
import { EVERY, SHARED, billsFundedBy, coverageOf, directItems, fundingOf, fundingRules, openBills, paidFrom, paydaySplit, roomIn, suggestDirect } from '../js/core/funding.js';
import { accountBalance, billAlerts, billStatus, findOccurrence, missedPaydays, nextOccurrences, occurrenceId } from '../js/core/model.js';
import { everydayRows, expenses, monthSummary } from '../js/core/budget.js';
import { moneyFlow } from '../js/core/flow.js';
import { frameFor, layoutFlow } from '../js/core/flow-layout.js';
import { exportDocument, readBackup, validateState } from '../js/core/backup.js';
import { createStore, STORAGE_KEY } from '../js/core/store.js';
import { newScenario, runScenario } from '../js/core/simulator.js';
import { addMonths } from '../js/core/dates.js';
import { sum } from '../js/core/money.js';
import { P, TODAY, account, bill, fakeStorage, goal, household, income, monthly, once, spend } from './fixtures.js';

const MONTH = '2026-06';
const twice = (start = '2026-06-05') => ({ freq: 'semimonthly', start, days: [5, 20], end: null });
const receive = (s, source, date, over = {}, today = TODAY) => act.confirmIncome(s, occurrenceId(source.id, date), { gross: null, deductions: [], net: source.segments[0].amount, date, accountId: null, notes: '', ...over }, today);
const insurance = (s, source, over = {}) => bill(s, { name: 'Insurance', categoryId: 'cat_health', amount: P(3000), schedule: monthly('2026-06-10'), funding: { sourceId: source.id, rule: 'first' }, ...over });
const occ = (s, owner, date) => findOccurrence(s, occurrenceId(owner.id, date));
const summary = (s, month = MONTH, today = TODAY) => monthSummary(s, month, today);
const sound = (s) => equal(validateState(s), []);
const named = (flow, name) => flow.nodes.find((n) => n.name === name);

/** The twice-monthly household from the requirements. */
function twicePaid() {
  const s = household();
  const job = income(s, { label: 'Ana salary', segment: { amount: P(20000), schedule: twice() } });
  return { s, job, cover: insurance(s, job) };
}

describe('Expenses paid directly from income', () => {
  test('a salary pays its insurance, and only the remainder is shared', () => {
    const s = household();
    const job = income(s, { segment: { basis: 'gross', amount: P(50000), schedule: monthly('2026-06-12'), deductions: [{ id: 'd1', name: 'Salary loan', kind: 'fixed', value: P(5000) }] } });
    const cover = insurance(s, job, { schedule: monthly('2026-06-16') });
    const due = occurrenceId(cover.id, '2026-06-16');
    equal(billAlerts(s, TODAY).map((o) => o.id), [due]);
    equal([summary(s).actual.pool, summary(s).forecast.pool, summary(s).planned.pool], [0, P(42000), P(42000)], 'a scheduled payment only changes the projection');

    receive(s, job, '2026-06-12', { gross: P(50000), deductions: [{ name: 'Salary loan', amount: P(5000) }] });
    let { actual } = summary(s);
    equal([actual.gross, actual.deductions, actual.net, actual.direct, actual.pool], [P(50000), P(5000), P(45000), P(3000), P(42000)]);
    const paid = expenses(s);
    equal(paid.map((tx) => [tx.description, tx.categoryId, tx.amount, tx.occurrenceId]), [['Insurance', 'cat_health', P(3000), due]]);
    equal([billAlerts(s, TODAY).length, billStatus(occ(s, cover, '2026-06-16'), TODAY)], [0, 'paid']);

    spend(s, P(2000), { categoryId: 'cat_groceries' });
    ({ actual } = summary(s));
    equal([actual.spending, actual.shared, actual.remaining, summary(s).remainingToday, summary(s).forecast.surplus], [P(5000), P(2000), P(40000), P(40000), P(40000)]);
    sound(s);
  });

  test('a monthly bill comes out of the first of two paychecks', () => {
    const { s, job, cover } = twicePaid();
    const first = receive(s, job, '2026-06-05');
    const late = '2026-06-20';
    const second = receive(s, job, late, {}, late);
    equal([first, second].map((tx) => roomIn(s, tx)), [P(17000), P(20000)]);
    const flow = moneyFlow(s, MONTH, late);
    const branches = flow.links.filter((l) => l.role === 'direct');
    equal(branches.map((l) => [l.from, l.to, l.amount]), [['in:all', 'cat:cat_health', P(3000)]]);
    equal(flow.links.filter((l) => l.to === 'pool').map((l) => l.amount), [P(37000)]);

    const storage = fakeStorage();
    createStore(storage).replace(exportDocument(s));
    for (const state of [createStore(storage).state, readBackup(exportDocument(s)).state]) {
      equal(state, s);
      const again = JSON.parse(JSON.stringify(state));
      equal(act.confirmIncome(again, occurrenceId(job.id, '2026-06-05'), { gross: null, net: P(20000), deductions: [], date: '2026-06-05', accountId: null, notes: '' }, late).id, first.id);
      equal(paidFrom(again, first).map((tx) => tx.occurrenceId), [occurrenceId(cover.id, '2026-06-10')]);
      equal(again.transactions.length, 3);
    }
  });

  test('a receipt that is too small leaves the bill open and touches nothing else', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(2000) } });
    const cover = insurance(s, job);
    equal(coverageOf(s, occ(s, cover, '2026-06-10'), TODAY).gap, P(1000), 'flagged before it arrives');
    const receipt = receive(s, job, '2026-06-01');
    equal([expenses(s).length, occ(s, cover, '2026-06-10').status, coverageOf(s, occ(s, cover, '2026-06-10'), TODAY).gap], [0, 'pending', P(1000)]);
    const { actual, forecast, gaps } = summary(s);
    equal([actual.direct, actual.shared, actual.pool, actual.remaining], [0, 0, P(2000), P(2000)]);
    equal([forecast.direct, forecast.gap, forecast.shared, forecast.spending, forecast.surplus], [P(2000), P(1000), 0, P(3000), P(-1000)]);
    equal(gaps.map((b) => [b.o.id, b.gap]), [[occurrenceId(cover.id, '2026-06-10'), P(1000)]]);

    const pay = (input) => act.payBill(s, occurrenceId(cover.id, '2026-06-10'), { amount: P(3000), date: TODAY, accountId: null, ...input }, TODAY);
    throws(() => pay({}), /Choose a payment that has arrived, or the shared budget/);
    throws(() => pay({ receiptId: receipt.id }), /₱1,000.00 is not covered/);
    equal(expenses(s).length, 0);
    pay({ receiptId: receipt.id, amount: P(2000) });
    equal([summary(s).actual.direct, summary(s).actual.pool, summary(s).gaps.length], [P(2000), 0, 0]);
    sound(s);
  });

  test('a household surplus does not hide a gap', () => {
    const s = household();
    const small = income(s, { label: 'Side job', segment: { amount: P(2000) } });
    income(s, { segment: { amount: P(40000) } });
    insurance(s, small);
    const { forecast, planned, gaps } = summary(s);
    equal([forecast.surplus, forecast.gap, forecast.pool, gaps.length], [P(39000), P(1000), P(40000), 1]);
    equal([planned.remaining, planned.gap], [P(39000), P(1000)]);
  });

  test('switching one bill to the shared budget is a choice, and only for that one', () => {
    const { s, job, cover } = twicePaid();
    act.payBill(s, occurrenceId(cover.id, '2026-06-10'), { amount: P(3000), date: TODAY, accountId: null, receiptId: null }, TODAY);
    equal([summary(s).actual.direct, summary(s).actual.shared], [0, P(3000)]);
    receive(s, job, '2026-06-05');
    equal([expenses(s).length, summary(s).actual.direct], [1, 0], 'not paid again when the pay is confirmed');
    equal(fundingOf(s, occ(s, cover, '2026-07-10')).payday.original, '2026-07-05', 'next month is unchanged');
    sound(s);
  });

  test('every choice when confirming: pay, adjust, defer, leave open, withheld or shared', () => {
    const cases = {
      pay: (s, cover) => equal([expenses(s)[0].amount, occ(s, cover, '2026-06-10').status], [P(2500), 'done']),
      next: (s, cover) => {
        const o = occ(s, cover, '2026-06-10');
        equal([expenses(s).length, o.status, fundingOf(s, o).payday.original], [0, 'pending', '2026-06-20']);
        equal([summary(s).forecast.direct, summary(s).gaps.length], [P(3000), 0]);
      },
      later: (s, cover) => {
        const o = occ(s, cover, '2026-06-10');
        equal([expenses(s).length, o.status, fundingOf(s, o).payday.original], [0, 'pending', '2026-06-05']);
        equal(summary(s).forecast.direct, P(3000), 'still owed, and still from this pay');
      },
      withheld: (s, cover) => equal([expenses(s).length, occ(s, cover, '2026-06-10').status, summary(s).forecast.spending], [0, 'skipped', 0]),
      [SHARED]: (s, cover) => equal([occ(s, cover, '2026-06-10').status, fundingOf(s, occ(s, cover, '2026-06-10')), summary(s).forecast.direct, summary(s).forecast.shared], ['pending', null, 0, P(3000)]),
    };
    for (const [choice, check] of Object.entries(cases)) {
      const { s, job, cover } = twicePaid();
      const id = occurrenceId(cover.id, '2026-06-10');
      receive(s, job, '2026-06-05', { direct: [{ id, choice, amount: P(2500) }] });
      check(s, cover);
      equal(fundingOf(s, occ(s, cover, '2026-07-10')).payday.original, '2026-07-05', `${choice} leaves later bills alone`);
      sound(s);
    }
    const { s, job, cover } = twicePaid();
    throws(() => receive(s, job, '2026-06-05', { direct: [{ id: occurrenceId(cover.id, '2026-06-10'), choice: 'pay', amount: P(20001) }] }));
  });

  test('reuses a payment that is already recorded', () => {
    const { s, job, cover } = twicePaid();
    const receipt = receive(s, job, '2026-06-05');
    act.deleteTransaction(s, receipt.id, SHARED);
    equal([expenses(s).length, summary(s).actual.shared], [1, P(3000)]);
    const items = directItems(s, occ(s, job, '2026-06-05'));
    equal(items.map((i) => [i.o.owner.id, Boolean(i.recorded)]), [[cover.id, true]]);
    const again = receive(s, job, '2026-06-05');
    equal([expenses(s).length, expenses(s)[0].receiptId, summary(s).actual.direct], [1, again.id, P(3000)]);
    sound(s);
  });

  test('every payment follows the paydays, including ones that move', () => {
    const { s, job } = twicePaid();
    const dues = bill(s, { name: 'Dues', amount: P(500), schedule: { freq: 'monthly', start: '2026-06-01', end: null }, funding: { sourceId: job.id, rule: EVERY } });
    equal(nextOccurrences(s, dues, TODAY, 4).map((o) => o.date), ['2026-06-05', '2026-06-20', '2026-07-05', '2026-07-20']);
    act.changeOccurrence(s, occurrenceId(job.id, '2026-06-20'), { date: '2026-06-18', amount: P(20000) });
    equal(nextOccurrences(s, dues, TODAY, 2)[1].date, '2026-06-18');
    equal([summary(s).planned.direct, summary(s, '2026-07').forecast.direct], [P(4000), P(4000)]);
    receive(s, job, '2026-06-05');
    equal(expenses(s).map((tx) => tx.description).sort(), ['Dues', 'Insurance']);
    act.skipOccurrence(s, occurrenceId(job.id, '2026-06-20'));
    equal(summary(s).gaps.map((b) => [b.o.owner.name, b.gap]), [['Dues', P(500)]], 'no pay, so nothing covers it');
    act.setPaused(s, job.id, true, '2026-07-01');
    equal(nextOccurrences(s, dues, '2026-07-01', 4).map((o) => o.original), ['2026-06-20'], 'paused income has no payments');
    sound(s);
    throws(() => act.saveBill(s, { id: dues.id, name: 'Dues', kind: 'expense', categoryId: 'cat_other', accountId: null, reminderDays: 3, notes: '', amount: P(500), variable: false, schedule: dues.segments[0].schedule, funding: null }));
  });

  test('a one-time expense can wait for one payment', () => {
    const { s, job } = twicePaid();
    const gift = bill(s, { name: 'Gift', categoryId: 'cat_shopping', amount: P(1500), schedule: once('2026-06-20'), funding: { sourceId: job.id, rule: 'before' } });
    receive(s, job, '2026-06-20', {}, '2026-06-20');
    equal([occ(s, gift, '2026-06-20').status, nextOccurrences(s, gift, '2026-06-20').length], ['done', 0]);
  });

  test('changing when the income is paid keeps its linked bills in step', () => {
    const { s, job } = twicePaid();
    const dues = bill(s, { name: 'Dues', amount: P(500), schedule: monthly('2026-06-01'), funding: { sourceId: job.id, rule: EVERY } });
    receive(s, job, '2026-06-05');
    const change = (schedule, applyFrom) => act.saveIncomeSource(s, { ...job, segment: { ...job.segments[0], schedule }, applyFrom });
    throws(() => change(monthly('2026-06-05'), '2026-06-05'), /already settled/);
    act.changeOccurrence(s, occurrenceId(dues.id, '2026-06-20'), { date: '2026-06-20', amount: P(700) });
    change(monthly('2026-06-30'), '2026-06-20');
    equal(nextOccurrences(s, dues, TODAY, 2).map((o) => [o.date, o.amount]), [['2026-06-30', P(500)], ['2026-07-30', P(500)]]);
    equal(Object.keys(s.occurrences), []);
    sound(s);
  });

  test('a missing payday is flagged until someone decides', () => {
    const { s, job, cover } = twicePaid();
    const id = occurrenceId(cover.id, '2026-06-10');
    act.skipOccurrence(s, occurrenceId(job.id, '2026-06-05'));
    const gap = () => coverageOf(s, findOccurrence(s, id), TODAY).gap;
    equal([gap(), summary(s).forecast.shared, summary(s).forecast.gap], [P(3000), 0, P(3000)]);
    act.fundOccurrence(s, id, occurrenceId(job.id, '2026-06-20'));
    equal([gap(), summary(s).forecast.direct], [0, P(3000)]);
    act.fundOccurrence(s, id, SHARED);
    equal([coverageOf(s, findOccurrence(s, id), TODAY), summary(s).forecast.shared], [null, P(3000)]);
    act.fundOccurrence(s, id, null);
    equal([gap(), Object.keys(s.occurrences).length], [P(3000), 1]);
  });

  test('a one-off can be paid from a receipt, and moved to the shared budget', () => {
    const { s, job } = twicePaid();
    const receipt = receive(s, job, '2026-06-05');
    const tx = spend(s, P(1000), { receiptId: receipt.id });
    equal([summary(s).actual.direct, summary(s).actual.pool, summary(s).actual.everyday], [P(4000), P(16000), 0]);
    throws(() => spend(s, P(16001), { receiptId: receipt.id }), /₱1.00 is not covered/);
    throws(() => act.updateExpense(s, tx.id, { ...tx, date: '2026-05-31' }, TODAY), /arrived in June 2026/);
    act.updateExpense(s, tx.id, { ...tx, amount: P(17000) }, TODAY);
    equal(roomIn(s, receipt), 0);
    act.updateExpense(s, tx.id, { ...tx, amount: P(1000), receiptId: null }, TODAY);
    equal([summary(s).actual.direct, summary(s).actual.everyday], [P(3000), P(1000)]);
  });

  test('one-off direct expenses use up the everyday plan', () => {
    const { s, job } = twicePaid();
    const receipt = receive(s, job, '2026-06-05');
    act.setPlan(s, null, 'cat_food', { planned: P(5000), limit: null });
    spend(s, P(1000), { receiptId: receipt.id });
    equal(everydayRows(s, MONTH).find((r) => r.id === 'cat_food').left, P(4000));
    equal([summary(s).forecast.spending, summary(s).forecast.everyday, summary(s).forecast.direct], [P(8000), P(4000), P(4000)]);
  });

  test('never counts an item payroll already took', () => {
    const s = household();
    const loan = { id: 'd1', name: 'Insurance', kind: 'fixed', value: P(500) };
    const job = income(s, { segment: { basis: 'gross', amount: P(30000), deductions: [loan] } });
    throws(() => insurance(s, job));
    const other = insurance(s, job, { name: 'Car insurance' });
    throws(() => act.saveIncomeSource(s, { ...job, segment: { ...job.segments[0], deductions: [loan, { ...loan, id: 'd2', name: 'car insurance' }] }, applyFrom: '2026-06-01' }));
    const deductions = [{ name: 'CAR INSURANCE', amount: P(3000) }];
    equal(suggestDirect(directItems(s, occ(s, job, '2026-06-01')), P(27000), deductions)[0].choice, 'withheld');
    receive(s, job, '2026-06-01', { gross: P(30000), deductions });
    equal([expenses(s).length, occ(s, other, '2026-06-10').status, summary(s).actual.pool], [0, 'skipped', P(27000)]);
  });

  test('editing or deleting a receipt keeps its expenses honest', () => {
    const { s, job, cover } = twicePaid();
    const receipt = receive(s, job, '2026-06-05');
    const edit = (over) => act.updateReceipt(s, receipt.id, { ...receipt, ...over }, TODAY);
    throws(() => edit({ net: P(2999) }), /Change those first/);
    edit({ net: P(3000), date: '2026-06-07' });
    equal([expenses(s)[0].date, summary(s).actual.pool], ['2026-06-07', 0]);
    throws(() => act.deleteTransaction(s, receipt.id), /Choose what happens/);
    act.deleteTransaction(s, receipt.id, 'delete');
    equal([s.transactions.length, occ(s, cover, '2026-06-10').status, summary(s).actual.net], [0, 'pending', 0]);

    receive(s, job, '2026-06-05');
    act.deleteTransaction(s, expenses(s)[0].id);
    equal([occ(s, cover, '2026-06-10').status, summary(s).actual.pool, summary(s).forecast.direct], ['pending', P(20000), P(3000)]);
    sound(s);
  });

  test('removing income that pays bills leaves them flagged', () => {
    const { s, job, cover } = twicePaid();
    equal([act.canRemoveSource(s, job.id), billsFundedBy(s, job.id).length], [false, 1]);
    act.removeIncomeSource(s, job.id);
    equal([job.archived, summary(s).forecast.gap, coverageOf(s, occ(s, cover, '2026-06-10'), TODAY).payday], [true, P(3000), null]);
    sound(s);
  });

  test('the same account receives the pay and covers the expense', () => {
    const s = household();
    const bank = account(s, 'Bank', 'bank', P(1000));
    const wallet = account(s, 'Wallet', 'ewallet', P(5000));
    const job = income(s, { segment: { amount: P(20000) } });
    insurance(s, job);
    bill(s, { name: 'Phone', amount: P(600), accountId: wallet.id, funding: { sourceId: job.id, rule: 'first' } });
    receive(s, job, '2026-06-01', { accountId: bank.id });
    equal([accountBalance(s, bank), accountBalance(s, wallet)], [P(18000), P(4400)]);
  });

  test('each open bill belongs to exactly one month', () => {
    const { s, job } = twicePaid();
    insurance(s, job, { name: 'Rent', schedule: monthly('2026-05-03'), funding: { sourceId: job.id, rule: 'before' } });
    insurance(s, job, { name: 'Club', schedule: monthly('2026-06-30'), funding: { sourceId: job.id, rule: 'last' } });
    act.changeOccurrence(s, occurrenceId(job.id, '2026-07-05'), { date: '2026-09-04', amount: P(20000) });
    const months = Array.from({ length: 8 }, (_, i) => addMonths(MONTH, i));
    const seen = months.flatMap((m) => openBills(s, m, TODAY).map((b) => b.o.id));
    equal(new Set(seen).size, seen.length, 'a bill is in two months');
    for (const owner of s.bills) for (const o of nextOccurrences(s, owner, TODAY, 5)) ok(seen.includes(o.id), `${owner.name} ${o.date} is missing`);
    const rent = s.bills.find((b) => b.name === 'Rent');
    equal(openBills(s, MONTH, TODAY).filter((b) => b.o.owner === rent).map((b) => [b.o.date, Boolean(b.payday)]), [['2026-05-03', false], ['2026-06-03', false], ['2026-07-03', true]]);
  });

  test('linking a recorded expense to a bill asks what paid for it', () => {
    const { s, job, cover } = twicePaid();
    const id = occurrenceId(cover.id, '2026-06-10');
    const tx = spend(s, P(3000), { categoryId: 'cat_health' });
    throws(() => act.linkPayment(s, id, tx.id));
    const receipt = receive(s, job, '2026-06-05', { direct: [{ id, choice: 'later' }] });
    act.linkPayment(s, id, tx.id, receipt.id);
    equal([occ(s, cover, '2026-06-10').status, summary(s).actual.direct, expenses(s).length], ['done', P(3000), 1]);
    act.unlinkPayment(s, tx.id);
    equal([occ(s, cover, '2026-06-10').status, tx.receiptId], ['pending', receipt.id]);
  });

  test('an existing bill can be linked to income from its next due date', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(20000), schedule: twice() } });
    const net = bill(s, { schedule: monthly('2026-05-31') });
    act.payBill(s, occurrenceId(net.id, '2026-05-31'), { amount: P(3000), date: '2026-05-31', accountId: null }, TODAY);
    act.fundBill(s, net.id, { sourceId: job.id, rule: 'last' }, '2026-06-30');
    equal(nextOccurrences(s, net, TODAY, 2).map((o) => [o.date, fundingOf(s, o).payday.original]), [['2026-06-30', '2026-06-20'], ['2026-07-31', '2026-07-20']]);
    equal([summary(s, '2026-05').actual.shared, summary(s).forecast.direct], [P(3000), P(3000)]);
  });
});

describe('Direct expenses in Money Flow', () => {
  const withTrip = () => {
    const { s, job } = twicePaid();
    receive(s, job, '2026-06-05');
    goal(s, { name: 'Trip', starting: P(5000), monthly: P(2000) });
    act.addGoalEntry(s, { goalId: s.goals[0].id, type: 'withdrawal', amount: P(500), date: TODAY, fromAccountId: null, toAccountId: null, notes: '' }, TODAY);
    return s;
  };
  /** Two earners, direct bills in two categories, shared spending in one of them, and a gap. */
  function mixed() {
    const s = household();
    const job = income(s, { label: 'Ana salary', segment: { amount: P(20000), schedule: twice() } });
    insurance(s, job);
    const side = income(s, { label: 'Ben shop', type: 'business', segment: { basis: 'gross', amount: P(4000), schedule: monthly('2026-06-12'), deductions: [{ id: 'd1', name: 'Fees', kind: 'fixed', value: P(400) }] } });
    receive(s, job, '2026-06-05');
    receive(s, side, '2026-06-12', { gross: P(4000), deductions: [{ name: 'Fees', amount: P(400) }] });
    bill(s, { name: 'Phone', amount: P(900), schedule: monthly('2026-06-21'), funding: { sourceId: job.id, rule: 'last' } });
    bill(s, { name: 'Stall rent', categoryId: 'cat_other', amount: P(5000), schedule: monthly('2026-06-25'), funding: { sourceId: side.id, rule: 'first' } });
    bill(s, { name: 'Clinic plan', categoryId: 'cat_health', amount: P(1200), schedule: monthly('2026-06-22') });
    spend(s, P(700), { categoryId: 'cat_health' });
    spend(s, P(300), { categoryId: 'cat_food' });
    return s;
  }
  const views = [{}, { projected: true }, { showSources: true }, { projected: true, showSources: true }];

  test('a category adds up direct and shared payments, and the pool gets the rest', () => {
    const flow = moneyFlow(mixed(), MONTH, TODAY);
    const health = named(flow, 'Health');
    equal([health.amount, health.direct, health.entries.length, health.details.map((d) => d.amount)], [P(3700), P(3000), 2, [P(3000), P(700)]]);
    const { net, direct, pool, shared, spending, remaining } = flow.totals;
    equal([net, direct, pool, shared, spending, remaining], [P(23600), P(3000), P(20600), P(1000), P(4000), P(19600)]);
    equal(named(flow, 'Shared budget').amount, P(20600));
  });
  test('agrees with the monthly summary, gap included', () => {
    const s = mixed();
    for (const month of [MONTH, '2026-07', '2026-12']) {
      const { actual, forecast } = monthSummary(s, month, TODAY);
      const pick = (t) => [t.net, t.direct, t.pool, t.shared, t.gap, t.spending];
      for (const showSources of [false, true]) {
        const now = moneyFlow(s, month, TODAY, { showSources }).totals;
        const then = moneyFlow(s, month, TODAY, { projected: true, showSources }).totals;
        equal([...pick(now), now.remaining], [...pick(actual), actual.remaining]);
        equal([...pick(then), then.remaining], [...pick(forecast), forecast.surplus]);
      }
    }
    const gap = named(moneyFlow(s, MONTH, TODAY, { projected: true }), 'Not covered by pay');
    equal([gap.amount, gap.due.map((o) => o.owner.name)], [P(1400), ['Stall rent']]);
  });
  test('each band is in one place: what enters a node leaves it', () => {
    for (const s of [mixed(), withTrip()]) {
      for (const view of views) {
        const flow = moneyFlow(s, MONTH, TODAY, view);
        for (const node of flow.nodes) {
          const total = (end) => sum(flow.links.filter((l) => l[end] === node.id), (l) => l.amount);
          const size = node.size ?? node.amount;
          if (total('to')) equal(total('to'), size, `into ${node.name}`);
          if (total('from')) equal(total('from'), size, `out of ${node.name}`);
        }
        ok(flow.links.every((l) => flow.nodes.some((n) => n.id === l.from) && flow.nodes.some((n) => n.id === l.to)));
        ok(!flow.links.some((l) => l.role === 'direct' && ['pool', 'spending'].includes(l.from)));
      }
    }
  });
  test('names who pays only when sources are shown', () => {
    const s = mixed();
    const seen = (flow) => JSON.stringify([flow.links.map((l) => [l.name, l.from, l.share]), flow.nodes.map((n) => [n.id, n.name, n.note, n.details, n.share])]);
    const hidden = seen(moneyFlow(s, MONTH, TODAY, { projected: true }));
    const shown = moneyFlow(s, MONTH, TODAY, { projected: true, showSources: true });
    for (const source of s.incomeSources) ok(!hidden.includes(source.label) && !hidden.includes(source.id));
    equal(shown.links.filter((l) => l.role === 'direct').map((l) => [l.name, l.amount]), [['Ana salary: Phone', P(900)], ['Ben shop: Stall rent', P(3600)], ['Ana salary: Insurance', P(3000)]]);
    // Paid wholly from income first, then categories that take from both.
    equal(shown.nodes.filter((n) => n.role === 'category').map((n) => n.name).slice(0, 3), ['Utilities', 'Other', 'Health']);
  });
  test('draws to one scale with no overlapping labels', () => {
    for (const s of [mixed(), withTrip()]) for (const view of views) {
      const flow = moneyFlow(s, MONTH, TODAY, view);
      for (const width of [256, 311, 560, 640, 960]) for (const height of [44, 80]) {
        const frame = frameFor(width);
        const { nodes, bands, scale, height: total } = layoutFlow(flow, frame, new Map(flow.nodes.map((n) => [n.id, height])));
        for (const { link, size, d } of bands) ok(Math.abs(size - link.amount * scale) < 1e-6 && !/NaN|undefined/.test(d), `${link.name} at ${width}px`);
        for (const p of nodes.values()) ok(p.x >= -0.5 && p.x + p.w <= width + 0.5, `${p.node.name} leaves the diagram at ${width}px`);
        const boxes = [...nodes.values()].map(({ node, label }) => {
          const w = frame.labelWidth(node.role);
          return { name: node.name, x: frame.side(node.role) === 'left' ? label.x - w : label.x, y: label.y, w };
        });
        boxes.forEach((a, i) => {
          ok(a.x >= 0 && a.x + a.w <= width + 0.5 && a.y >= -0.5 && a.y + height <= total + 0.5, `${a.name} leaves the diagram at ${width}px`);
          for (const b of boxes.slice(i + 1)) ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + height <= b.y + 0.5 || b.y + height <= a.y + 0.5, `${a.name} overlaps ${b.name} at ${width}px`);
        });
      }
    }
  });
});

/** The same data whatever order its fields were written in. */
const sorted = (v) => (v === null || typeof v !== 'object' ? v : Array.isArray(v) ? v.map(sorted) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])));

describe('Direct expenses elsewhere', () => {
  const change = (type, amount, over = {}) => ({ id: `c_${type}`, type, amount, from: '2026-07-01', to: null, targetId: null, note: '', ...over });

  test('the simulator works out again what simulated pay can cover', () => {
    const { s, job, cover } = twicePaid();
    const before = JSON.stringify(s);
    const run = (...changes) => runScenario(s, { ...newScenario(TODAY), startMonth: '2026-07', horizon: 3, changes }, TODAY).rows[0];
    const steps = (r) => [r.netIncome, r.direct, r.pool, r.gap, r.bills, r.surplus];
    equal(steps(run()), [P(40000), P(3000), P(37000), 0, 0, P(37000)]);
    const cut = run(change('raise', P(1000), { targetId: job.id }));
    equal(steps(cut), [P(2000), P(1000), P(1000), P(2000), 0, P(-1000)]);
    equal(cut.uncovered, [{ name: 'Insurance', date: '2026-07-10', amount: P(2000) }]);
    equal(steps(run(change('gap', 0, { to: '2026-07-31' }))), [0, 0, 0, P(3000), 0, P(-3000)]);
    equal(steps(run(change('bill', P(25000), { targetId: cover.id }))), [P(40000), P(20000), P(20000), P(5000), 0, P(15000)]);
    equal(JSON.stringify(s), before, 'live data');
  });

  test('older data opens with every expense shared', () => {
    const s = household();
    const net = bill(s);
    act.changeOccurrence(s, occurrenceId(net.id, '2026-07-20'), { date: '2026-07-21', amount: P(3000) });
    act.payBill(s, occurrenceId(net.id, '2026-06-20'), { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    const old = JSON.parse(exportDocument(s));
    old.version = 1;
    old.data.version = 1;
    for (const tx of old.data.transactions) delete tx.receiptId;
    for (const b of old.data.bills) for (const segment of b.segments) delete segment.funding;
    for (const record of Object.values(old.data.occurrences)) delete record.payday;

    const stored = JSON.stringify(old.data);
    const storage = fakeStorage({ [STORAGE_KEY]: stored });
    const store = createStore(storage);
    equal([store.status.kind, storage.data.get(STORAGE_KEY) === stored], ['ok', true], 'reading it changes nothing');
    for (const state of [store.state, readBackup(JSON.stringify(old)).state]) {
      equal(sorted(state), sorted(s));
      equal([monthSummary(state, MONTH, TODAY).actual.shared, monthSummary(state, MONTH, TODAY).actual.direct], [P(3000), 0]);
    }
    // Saving the same bill again must not look like a change to its schedule.
    store.update((d) => act.saveBill(d, { ...d.bills[0], ...d.bills[0].segments[0], funding: null, schedule: { ...d.bills[0].segments[0].schedule, start: '2026-07-20' }, applyFrom: '2026-07-20' }));
    equal(store.state.bills[0].segments.length, 1);
  });

  test('a damaged link is refused', () => {
    const damage = {
      'a receipt that is gone': (d) => { d.transactions.find((t) => t.receiptId).receiptId = 'tx_gone'; },
      'an expense in another month': (d) => { d.transactions.find((t) => t.receiptId).date = '2026-05-30'; },
      'more than the receipt holds': (d) => { d.transactions.find((t) => t.receiptId).amount = P(20001); },
      'an income source that is gone': (d) => { d.bills[0].segments[0].funding.sourceId = 'inc_gone'; },
      'an unknown rule': (d) => { d.bills[0].segments[0].funding.rule = 'someday'; },
      'a rule that does not fit the schedule': (d) => { d.bills[0].segments[0].funding.rule = EVERY; },
      'income that follows itself': (d) => { d.incomeSources[0].segments[0].schedule = { freq: 'payday', start: '2026-06-01' }; },
      'a choice of payment that cannot exist': (d) => { d.occurrences[`${d.bills[0].id}@2026-07-10`] = { ownerId: d.bills[0].id, original: '2026-07-10', skipped: false, date: null, amount: null, payday: 'inc_gone@2026-07-05' }; },
    };
    const { s, job } = twicePaid();
    receive(s, job, '2026-06-05');
    for (const [name, harm] of Object.entries(damage)) {
      const doc = JSON.parse(exportDocument(s));
      equal(readBackup(JSON.stringify(doc)).errors, undefined);
      harm(doc.data);
      ok(readBackup(JSON.stringify(doc)).errors?.length > 0, name);
    }
  });
});

describe('What each payday shares', () => {
  test('matches the forecast on Home, payday by payday', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(20000), schedule: twice('2026-06-01') } });
    insurance(s, job);
    bill(s, { name: 'Dues', categoryId: 'cat_other', amount: P(500), schedule: { freq: 'payday', start: '2026-06-01', end: null }, funding: { sourceId: job.id, rule: EVERY } });
    bill(s, { name: 'Loan', categoryId: 'cat_other', amount: P(19800), schedule: monthly('2026-06-25'), funding: { sourceId: job.id, rule: 'last' } });
    const split = (date, today = TODAY) => paydaySplit(s, occ(s, job, date), today);
    equal(split('2026-06-05'), { direct: P(3500), gap: 0, short: [] });
    equal(split('2026-06-20'), { direct: P(20000), gap: P(300), short: [{ name: 'Loan', gap: P(300) }] }, 'what fits is paid, the rest is short');
    equal([summary(s).forecast.direct, summary(s).forecast.gap], [P(23500), P(300)], 'the same as Home');

    // Too late for the forecast, so it shows what confirming would suggest: the loan waits whole.
    equal(split('2026-06-20', '2026-07-10'), { direct: P(500), gap: P(300), short: [{ name: 'Loan', gap: P(300) }] });

    receive(s, job, '2026-06-05');
    equal(split('2026-06-05'), { direct: P(3500), gap: 0, short: [] }, 'a received payday shows what it paid');
    act.skipOccurrence(s, occurrenceId(job.id, '2026-06-20'));
    equal(split('2026-06-20'), { direct: 0, gap: 0, short: [] });
  });
});

describe('Income paid twice a month', () => {
  const half = (s, job, date, repeat) => act.addDirectBill(s, { amount: P(1000), categoryId: 'cat_food', description: `On ${repeat}`, accountId: null }, { payday: occurrenceId(job.id, date), repeat });
  const paydays = (s, owner, count) => nextOccurrences(s, owner, TODAY, count).map((o) => [o.date, fundingOf(s, o).payday?.original]);

  test('an expense can repeat on the 1st half, the 2nd half or both', () => {
    const { s, job } = twicePaid();
    equal(paydays(s, half(s, job, '2026-07-05', 'first'), 3), [['2026-07-05', '2026-07-05'], ['2026-08-05', '2026-08-05'], ['2026-09-05', '2026-09-05']]);
    equal(paydays(s, half(s, job, '2026-06-20', 'last'), 3), [['2026-06-20', '2026-06-20'], ['2026-07-20', '2026-07-20'], ['2026-08-20', '2026-08-20']]);
    equal(paydays(s, half(s, job, '2026-06-20', EVERY), 3), [['2026-06-20', '2026-06-20'], ['2026-07-05', '2026-07-05'], ['2026-07-20', '2026-07-20']]);
    equal(paydays(s, half(s, job, '2026-06-20', null), 3), [['2026-06-20', '2026-06-20']]);
    // Insurance (3,000) and the 1st half come out of the 5th. The 2nd half comes out of the 20th.
    const on = (date) => directItems(s, occ(s, job, date)).map((i) => i.o.owner.name).sort();
    equal([on('2026-08-05'), on('2026-08-20')], [['Insurance', 'On every', 'On first'], ['On every', 'On last']]);
    sound(s);
    equal(readBackup(exportDocument(s)).state.bills, s.bills);
  });
  test('the 30th goes back to the 30th after February', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(20000), schedule: { freq: 'semimonthly', start: '2027-02-01', days: [15, 30], end: null } } });
    equal(paydays(s, half(s, job, '2027-02-28', 'last'), 2), [['2027-02-28', '2027-02-28'], ['2027-03-30', '2027-03-30']]);
  });
  test('halves are only offered for pay that has them', () => {
    const { s, job } = twicePaid();
    const weekly = income(s, { label: 'Stall', segment: { amount: P(2000), schedule: { freq: 'weekly', start: '2026-06-05', end: null } } });
    equal(fundingRules(job).map(([, name]) => name), ['1st half of the month (5th)', '2nd half of the month (20th)', 'Latest payment on or before the due date', 'Every payment']);
    equal(fundingRules(weekly)[0][1], 'First payment of the month it is due');
    throws(() => half(s, weekly, '2026-06-19', 'first'), /twice a month/);
  });
  test('a half that is missing is flagged, not taken from the other half', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(20000), schedule: twice('2026-06-15') } });
    const cover = insurance(s, job, { schedule: monthly('2026-06-18') });
    equal(coverageOf(s, occ(s, cover, '2026-06-18'), TODAY).gap, P(3000));
    equal(fundingOf(s, occ(s, cover, '2026-07-18')).payday.original, '2026-07-05');
  });
  test('a month that began partway can count its earlier payday', () => {
    const s = household();
    const job = income(s, { segment: { amount: P(20000), schedule: twice('2026-06-15') } });
    const cover = insurance(s, job, { schedule: monthly('2026-06-18') });
    receive(s, job, '2026-06-20', {}, '2026-06-20');
    equal([summary(s).planned.net, missedPaydays(job)], [P(20000), ['2026-06-05']]);
    throws(() => act.countFrom(s, job.id, '2026-06-04'), /already counted/);

    act.countFrom(s, job.id, '2026-06-05');
    equal([summary(s).planned.net, missedPaydays(job), summary(s, '2026-05').planned.net], [P(40000), [], 0]);
    equal([occ(s, job, '2026-06-05').status, occ(s, job, '2026-06-20').status], ['pending', 'done']);
    equal(coverageOf(s, occ(s, cover, '2026-06-18'), TODAY).gap, 0);
    sound(s);
  });
});
