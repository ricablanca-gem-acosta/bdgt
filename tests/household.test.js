import { describe, equal, ok, test, throws } from './harness.js';
import * as act from '../js/core/actions.js';
import { accountBalance, billAlerts, billStatus, clone, findOccurrence, nextOccurrences, occurrenceId, occurrencesOf, seal } from '../js/core/model.js';
import { awaitingConfirmation, everydayRows, expenses, goalForecast, goalStatus, limitWarnings, monthSummary, planChanges, planFor } from '../js/core/budget.js';
import { runScenario, newScenario } from '../js/core/simulator.js';
import { P, TODAY, account, bill, fakeStorage, goal, household, income, monthly, once, spend } from './fixtures.js';
import { createStore, STORAGE_KEY } from '../js/core/store.js';

const receive = (state, source, date, over = {}, today = TODAY) =>
  act.confirmIncome(state, occurrenceId(source.id, date), { gross: null, deductions: [], net: source.segments[0].amount, date, accountId: null, notes: '', ...over }, today);

describe('Everyday expenses', () => {
  test('a quick expense needs only a category and an amount, and survives a reload', () => {
    const storage = fakeStorage();
    const store = createStore(storage);
    store.update((d) => spend(d, P(125.5)));
    const reloaded = createStore(storage).state;
    equal(reloaded.transactions.length, 1);
    equal([reloaded.transactions[0].amount, reloaded.transactions[0].date], [12550, TODAY]);
  });
  test('rejects zero, unknown categories and future dates', () => {
    const s = household();
    throws(() => spend(s, 0), /greater than zero/);
    throws(() => spend(s, 100, { categoryId: 'nope' }), /category/);
    throws(() => spend(s, 100, { date: '2026-06-16' }), /earlier date/);
  });
  test('moving an expense to another month and account moves every total with it', () => {
    const s = household();
    const cash = account(s, 'Cash', 'cash', P(1000));
    const bank = account(s, 'Bank', 'bank', P(1000));
    const tx = spend(s, P(300), { accountId: cash.id });
    act.updateExpense(s, tx.id, { ...tx, date: '2026-05-31', accountId: bank.id }, TODAY);
    equal(monthSummary(s, '2026-06', TODAY).actual.spending, 0);
    equal(monthSummary(s, '2026-05', TODAY).actual.spending, P(300));
    equal([accountBalance(s, cash), accountBalance(s, bank)], [P(1000), P(700)]);
  });
  test('archived categories keep their history', () => {
    const s = household();
    spend(s, P(50));
    act.archiveCategory(s, 'cat_food', true);
    equal(monthSummary(s, '2026-06', TODAY).actual.spending, P(50));
    equal(expenses(s, { text: 'food' }).length, 1);
  });
  test('search and filters', () => {
    const s = household();
    spend(s, P(10), { description: 'Jollibee lunch' });
    spend(s, P(20), { description: 'Rice', categoryId: 'cat_groceries', date: '2026-05-01' });
    equal(expenses(s, { text: 'jolli' }).length, 1);
    equal(expenses(s, { from: '2026-06-01' }).length, 1);
    equal(expenses(s, { accountId: 'none' }).length, 2);
    equal(expenses(s).map((t) => t.date), [TODAY, '2026-05-01']);
  });
});

describe('Pooled income', () => {
  test('gross salary with manual deductions plus a net bonus', () => {
    const s = household();
    const salary = income(s, { segment: { basis: 'gross', amount: P(50000), deductions: [{ id: 'd1', name: 'Deductions', kind: 'fixed', value: P(5000) }] } });
    const bonus = income(s, { label: 'Bonus', type: 'bonus', segment: { amount: P(10000), schedule: once('2026-06-10') } });
    const before = monthSummary(s, '2026-06', TODAY);
    equal([before.planned.gross, before.planned.deductions, before.planned.netOnly, before.planned.net], [P(50000), P(5000), P(10000), P(55000)]);
    equal(before.actual.net, 0);
    receive(s, salary, '2026-06-01', { gross: P(50000), deductions: [{ name: 'Deductions', amount: P(5000) }] });
    receive(s, bonus, '2026-06-10');
    const after = monthSummary(s, '2026-06', TODAY);
    equal([after.actual.net, after.forecast.net, after.actual.gross, after.actual.netOnly], [P(55000), P(55000), P(50000), P(10000)]);
  });
  test('expected pay never moves a balance until it is confirmed, and confirms once', () => {
    const s = household();
    const bank = account(s, 'Bank');
    const job = income(s, { accountId: bank.id });
    equal(accountBalance(s, bank), 0);
    equal(awaitingConfirmation(s, TODAY).length, 1);
    const first = receive(s, job, '2026-06-01', { accountId: bank.id });
    const second = receive(s, job, '2026-06-01', { accountId: bank.id, net: P(99) });
    equal(second.id, first.id);
    equal(accountBalance(s, bank), P(20000));
    equal(awaitingConfirmation(s, TODAY).length, 0);
  });
  test('removing a source keeps its receipts and stops its forecasts', () => {
    const s = household();
    const job = income(s);
    receive(s, job, '2026-06-01');
    act.removeIncomeSource(s, job.id);
    equal(monthSummary(s, '2026-06', TODAY).actual.net, P(20000));
    equal(monthSummary(s, '2026-07', TODAY).forecast.net, 0);
    const unused = income(s);
    act.removeIncomeSource(s, unused.id);
    equal(s.incomeSources.length, 1);
  });
  test('a raise from one payday onwards leaves the past alone', () => {
    const s = household();
    const job = income(s, { segment: { schedule: monthly('2026-01-31') } });
    receive(s, job, '2026-01-31');
    const { segments } = job;
    act.saveIncomeSource(s, { ...job, applyFrom: '2026-07-31', segment: { ...segments[0], amount: P(25000), schedule: { ...segments[0].schedule, start: '2026-07-31' } } });
    equal(monthSummary(s, '2026-05', TODAY).planned.net, P(20000));
    equal(monthSummary(s, '2026-07', TODAY).planned.net, P(25000));
    equal(occurrencesOf(s, job, '2027-02-01', '2027-03-31').map((o) => o.date), ['2027-02-28', '2027-03-31']);
  });
  test('pausing hides expected pay until it resumes', () => {
    const s = household();
    const job = income(s, { segment: { schedule: monthly('2026-06-20') } });
    act.setPaused(s, job.id, true, TODAY);
    equal(monthSummary(s, '2026-07', TODAY).forecast.net, 0);
    act.setPaused(s, job.id, false, '2026-08-01');
    equal(occurrencesOf(s, job, '2026-06-01', '2026-09-30').map((o) => o.date), ['2026-08-20', '2026-09-20']);
  });
  test('deductions may not exceed gross', () => {
    const s = household();
    const job = income(s);
    throws(() => receive(s, job, '2026-06-01', { gross: P(100), deductions: [{ name: 'Loan', amount: P(200) }] }), /more than/);
  });
});

describe('Commitments and month-end', () => {
  function fixture() {
    const s = household();
    const job = income(s);
    receive(s, job, '2026-06-01');
    spend(s, P(5000));
    goal(s);
    return { s, b: bill(s) };
  }
  test('remaining today and projected month-end', () => {
    const { s, b } = fixture();
    const before = monthSummary(s, '2026-06', TODAY);
    equal([before.remainingToday, before.forecast.surplus], [P(15000), P(10000)]);
    act.payBill(s, occurrenceId(b.id, '2026-06-20'), { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    const after = monthSummary(s, '2026-06', TODAY);
    equal([after.remainingToday, after.forecast.surplus], [P(12000), P(10000)]);
  });
  test('a variable bill replaces its estimate, once, and deleting it restores the reminder', () => {
    const storage = fakeStorage();
    const store = createStore(storage);
    const b = store.update((d) => bill(d, { name: 'Electricity', variable: true, amount: P(3200), schedule: monthly('2026-06-16') }));
    const id = occurrenceId(b.id, '2026-06-16');
    const before = monthSummary(store.state, '2026-06', TODAY).forecast.surplus;
    const pay = () => store.update((d) => act.payBill(d, id, { amount: P(3050), date: TODAY, accountId: null }, TODAY));
    const tx = pay();
    pay();
    equal(monthSummary(store.state, '2026-06', TODAY).forecast.surplus - before, P(150));
    const reloaded = createStore(storage);
    reloaded.update((d) => act.payBill(d, id, { amount: P(3050), date: TODAY, accountId: null }, TODAY));
    equal(reloaded.state.transactions.length, 1);
    equal(billAlerts(reloaded.state, TODAY).length, 0);
    reloaded.update((d) => act.deleteTransaction(d, tx.id));
    equal(billAlerts(reloaded.state, TODAY).map((o) => o.alert), ['soon']);
  });
  test('two tabs cannot both pay the same bill', () => {
    const storage = fakeStorage();
    const one = createStore(storage);
    const b = one.update((d) => bill(d));
    const two = createStore(storage);
    for (const tab of [one, two]) tab.update((d) => act.payBill(d, occurrenceId(b.id, '2026-06-20'), { amount: P(3000), date: TODAY, accountId: null }, TODAY));
    equal(createStore(storage).state.transactions.length, 1);
    equal(two.state.transactions.length, 1);
  });
  test('paying in another month moves the cost to that month', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-07-05') });
    act.payBill(s, occurrenceId(b.id, '2026-07-05'), { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    equal(monthSummary(s, '2026-06', TODAY).forecast.bills, P(3000));
    equal(monthSummary(s, '2026-07', TODAY).forecast.bills, 0);
  });
  test('an overdue bill from an earlier month still counts in this month, not twice', () => {
    const s = household();
    bill(s, { schedule: once('2026-05-20') });
    const june = monthSummary(s, '2026-06', TODAY);
    equal([june.forecast.bills, june.pending.carriedOver], [P(3000), P(3000)]);
    equal(monthSummary(s, '2026-05', TODAY).forecast.bills, 0);
    equal(monthSummary(s, '2026-07', TODAY).forecast.bills, 0);
  });
  test('linking an expense already recorded does not add a second one', () => {
    const s = household();
    const b = bill(s);
    const tx = spend(s, P(2900), { categoryId: 'cat_utilities' });
    act.linkPayment(s, occurrenceId(b.id, '2026-06-20'), tx.id);
    const june = monthSummary(s, '2026-06', TODAY);
    equal([june.actual.spending, june.forecast.bills, june.actual.everyday], [P(2900), P(2900), 0]);
    const second = bill(s, { name: 'Water' });
    throws(() => act.linkPayment(s, occurrenceId(second.id, '2026-06-20'), tx.id), /not linked/);
    act.unlinkPayment(s, tx.id);
    equal(billStatus(findOccurrence(s, occurrenceId(b.id, '2026-06-20')), TODAY), 'upcoming');
  });
});

describe('Bill reminders and schedules', () => {
  const statuses = (s, today) => billAlerts(s, today).map((o) => [o.original, o.alert]);
  test('appears on the 7th, is due on the 10th and overdue on the 11th', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-06-10') });
    equal(statuses(s, '2026-06-06'), []);
    equal(statuses(s, '2026-06-07'), [['2026-06-10', 'soon']]);
    equal(statuses(s, '2026-06-10'), [['2026-06-10', 'today']]);
    equal(statuses(s, '2026-06-11'), [['2026-06-10', 'overdue']]);
    act.skipOccurrence(s, occurrenceId(b.id, '2026-06-10'));
    equal(statuses(s, '2026-06-11'), []);
    equal(nextOccurrences(s, b, '2026-06-11')[0].date, '2026-07-10');
    equal(s.transactions.length, 0);
  });
  test('overdue bills stay after the month changes', () => {
    const s = household();
    bill(s, { schedule: monthly('2026-05-28') });
    equal(statuses(s, '2026-07-01'), [['2026-05-28', 'overdue'], ['2026-06-28', 'overdue']]);
  });
  test('revisiting a month never creates duplicates', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-01-31') });
    const march = () => occurrencesOf(s, b, '2026-03-01', '2026-03-31').map((o) => o.id);
    equal(march(), [`${b.id}@2026-03-31`]);
    monthSummary(s, '2027-03', TODAY);
    equal(march(), [`${b.id}@2026-03-31`]);
    equal(Object.keys(s.occurrences).length, 0);
  });
  test('a one-off move keeps its identity and leaves the rest of the schedule', () => {
    const s = household();
    const b = bill(s);
    const id = occurrenceId(b.id, '2026-06-20');
    act.changeOccurrence(s, id, { date: '2026-07-02', amount: P(3500) });
    equal(monthSummary(s, '2026-06', TODAY).forecast.bills, 0);
    equal(monthSummary(s, '2026-07', TODAY).forecast.bills, P(6500));
    equal(occurrencesOf(s, b, '2026-07-01', '2026-07-31').map((o) => o.id), [id, `${b.id}@2026-07-20`]);
    act.changeOccurrence(s, id, { date: '2026-06-20', amount: P(3000) });
    equal(s.occurrences, {});
  });
  test('changing this and future items preserves paid history', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-05-20') });
    act.payBill(s, occurrenceId(b.id, '2026-05-20'), { amount: P(3000), date: '2026-05-20', accountId: null }, TODAY);
    const edit = (applyFrom, start, amount) => act.saveBill(s, { ...b, amount, variable: false, schedule: monthly(start), applyFrom });
    throws(() => edit('2026-05-20', '2026-05-20', P(1)), /already settled/);
    throws(() => edit('2026-06-20', '2026-05-18', P(1)), /already settled|previous item/);
    edit('2026-06-20', '2026-06-25', P(3300));
    equal(occurrencesOf(s, b, '2026-05-01', '2026-07-31').map((o) => [o.date, o.amount, o.status]), [['2026-05-20', P(3000), 'done'], ['2026-06-25', P(3300), 'pending'], ['2026-07-25', P(3300), 'pending']]);
  });
  test('saving a bill without changing its schedule does not split it', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-01-31') });
    act.saveBill(s, { ...b, name: 'Fiber', amount: P(3000), variable: false, schedule: { ...b.segments[0].schedule, start: '2026-02-28' }, applyFrom: '2026-02-28' });
    equal([b.name, b.segments.length], ['Fiber', 1]);
  });
  test('archiving hides future items but keeps what is overdue', () => {
    const s = household();
    const b = bill(s, { schedule: monthly('2026-06-10') });
    act.setArchived(s, b.id, true, TODAY);
    equal(statuses(s, '2026-08-01'), [['2026-06-10', 'overdue']]);
  });
});

describe('Accounts', () => {
  test('a card purchase and its payment count as one expense', () => {
    const s = household();
    const bank = account(s, 'Bank', 'bank', P(5000));
    const card = account(s, 'Visa', 'card', P(100));
    spend(s, P(900), { accountId: card.id });
    equal(accountBalance(s, card), -P(1000));
    const b = bill(s, { name: 'Visa payment', kind: 'card', categoryId: null, cardAccountId: card.id, accountId: bank.id, amount: P(900), schedule: monthly('2026-06-16') });
    const june = monthSummary(s, '2026-06', TODAY);
    equal([june.forecast.bills, june.pending.cardPayments], [0, P(900)]);
    const id = occurrenceId(b.id, '2026-06-16');
    const pay = () => act.payBill(s, id, { amount: P(900), date: TODAY, accountId: bank.id }, TODAY);
    equal(pay().id, pay().id);
    equal([accountBalance(s, bank), accountBalance(s, card)], [P(4100), -P(100)]);
    equal(monthSummary(s, '2026-06', TODAY).actual.spending, P(900));
    equal(billAlerts(s, TODAY).length, 0);
    act.correctBalance(s, bank.id, P(4000), TODAY, TODAY);
    equal(accountBalance(s, bank), P(4000));
    equal(monthSummary(s, '2026-06', TODAY).actual.spending, P(900));
  });
  test('unspecified accounts leave balances alone; low balances never block', () => {
    const s = household();
    const cash = account(s, 'Cash', 'cash', P(10));
    spend(s, P(500));
    equal(accountBalance(s, cash), P(10));
    spend(s, P(500), { accountId: cash.id });
    equal(accountBalance(s, cash), -P(490));
  });
  test('transfers are neither income nor spending', () => {
    const s = household();
    const [a, b] = [account(s, 'A'), account(s, 'B')];
    act.addTransfer(s, { amount: P(50), date: TODAY, fromAccountId: a.id, toAccountId: b.id, description: '' }, TODAY);
    equal([accountBalance(s, a), accountBalance(s, b), monthSummary(s, '2026-06', TODAY).actual.remaining], [-P(50), P(50), 0]);
    throws(() => act.addTransfer(s, { amount: P(50), date: TODAY, fromAccountId: a.id, toAccountId: a.id }, TODAY), /different/);
    throws(() => act.deleteAccount(s, a.id), /archived/);
  });
});

describe('Monthly plan', () => {
  const plan = (s, id, planned, limit = null, month = null) => act.setPlan(s, month, id, { planned, limit });
  test('forecasts only the unspent part, and keeps overspending visible', () => {
    const s = household();
    plan(s, 'cat_food', P(10000));
    spend(s, P(6000));
    const a = monthSummary(s, '2026-06', TODAY);
    equal([a.pending.everyday, a.forecast.everyday], [P(4000), P(10000)]);
    spend(s, P(5000));
    const b = monthSummary(s, '2026-06', TODAY);
    equal([b.pending.everyday, b.forecast.everyday, b.everyday[0].over], [0, P(11000), P(1000)]);
  });
  test('a bill in the same category does not use up the everyday plan', () => {
    const s = household();
    plan(s, 'cat_utilities', P(1000));
    const b = bill(s);
    act.payBill(s, occurrenceId(b.id, '2026-06-20'), { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    equal(monthSummary(s, '2026-06', TODAY).pending.everyday, P(1000));
  });
  test('limits warn without adding an expense', () => {
    const s = household();
    plan(s, 'cat_food', null, P(1000));
    spend(s, P(1001));
    equal(monthSummary(s, '2026-06', TODAY).forecast.everyday, P(1001));
    equal(limitWarnings(s, '2026-06').map((l) => l.level), ['over']);
  });
  test('one month can differ, and unplanned categories share one plan', () => {
    const s = household();
    plan(s, '*', P(8000));
    plan(s, '*', P(12000), null, '2026-12');
    spend(s, P(500));
    spend(s, P(700), { categoryId: 'cat_transport' });
    equal(monthSummary(s, '2026-06', TODAY).forecast.everyday, P(8000));
    equal(monthSummary(s, '2026-12', TODAY).forecast.everyday, P(12000));
    equal(everydayRows(s, '2026-06').at(-1).actual, P(1200));
    act.clearMonthPlan(s, '2026-12', '*');
    equal(s.plans.months, {});
  });
  test('a plan can change from a chosen month without rewriting earlier months', () => {
    const s = household();
    const planned = (month) => planFor(s, 'cat_food', month).planned;
    const from = (month, amount, limit = null) => act.setPlanFrom(s, month, 'cat_food', { planned: amount, limit });
    plan(s, 'cat_food', P(9000));
    from('2026-08', P(10000));
    equal(['2026-01', '2026-07', '2026-08', '2027-05'].map(planned), [P(9000), P(9000), P(10000), P(10000)]);
    equal(planFor(s, 'cat_food', '2026-08').from, '2026-08');
    from('2026-10', null);
    equal(['2026-09', '2026-10', '2026-11'].map(planned), [P(10000), null, null], 'a plan can stop');
    equal(planChanges(s, 'cat_food', '2026-06').map((c) => c.month), ['2026-08', '2026-10']);

    from('2026-07', P(9500));
    equal(['2026-06', '2026-07', '2026-10'].map(planned), [P(9000), P(9500), P(9500)], 'later changes give way');
    equal(Object.keys(s.plans.starts), ['2026-07']);
    from('2026-09', P(9500));
    equal(Object.keys(s.plans.starts), ['2026-07'], 'the same amount again is no change');
    plan(s, 'cat_food', P(1), null, '2026-08');
    from('2026-08', P(8000));
    equal(['2026-07', '2026-08', '2026-09'].map(planned), [P(9500), P(1), P(8000)], 'a month with its own plan keeps it');
    act.clearPlanStart(s, '2026-08', 'cat_food');
    equal(planned('2026-09'), P(9500), 'undoing a change goes back to the plan before it');

    from(null, P(7000));
    equal([s.plans.starts, planned('2026-01'), planned('2026-08')], [{}, P(7000), P(1)], 'all months, earlier ones too');
    const later = household();
    act.setPlanFrom(later, '2026-09', '*', { planned: P(5000), limit: null });
    equal([monthSummary(later, '2026-06', TODAY).planned.everyday, monthSummary(later, '2026-09', TODAY).planned.everyday], [0, P(5000)], 'no plan before it starts');
    throws(() => act.setPlanFrom(s, '2026-13', 'cat_food', { planned: P(1), limit: null }), /valid month/);
  });
});

describe('Goals', () => {
  test('caps the last deposit and leaves actual savings alone', () => {
    const s = household();
    const g = goal(s, { target: P(10000), starting: P(7500), monthly: P(1000) });
    equal(goalForecast(s, g, TODAY, 5).map((r) => r.amount), [P(1000), P(1000), P(500), 0, 0]);
    equal([goalStatus(s, g, TODAY).saved, goalStatus(s, g, TODAY).completion], [P(7500), '2026-08']);
    equal(monthSummary(s, '2026-09', TODAY).forecast.goals, 0);
  });
  test('planned deposits, extras and withdrawals are tracked apart', () => {
    const s = household();
    const g = goal(s, { target: P(10000), monthly: P(1000) });
    const entry = (type, amount) => act.addGoalEntry(s, { goalId: g.id, type, amount, date: TODAY, fromAccountId: null, toAccountId: null }, TODAY);
    entry('contribution', P(400));
    entry('extra', P(500));
    const june = monthSummary(s, '2026-06', TODAY);
    equal([june.actual.goals, june.pending.goals, june.forecast.goals], [P(900), P(600), P(1500)]);
    entry('withdrawal', P(200));
    equal([monthSummary(s, '2026-06', TODAY).actual.goals, goalStatus(s, g, TODAY).saved], [P(700), P(700)]);
    throws(() => entry('withdrawal', P(701)), /saved/);
  });
  test('a contribution and its transfer are one record', () => {
    const s = household();
    const [bank, savings] = [account(s, 'Bank', 'bank', P(5000)), account(s, 'Savings', 'savings')];
    const g = goal(s, { accountId: savings.id });
    act.addGoalEntry(s, { goalId: g.id, type: 'contribution', amount: P(2000), date: TODAY, fromAccountId: bank.id, toAccountId: savings.id }, TODAY);
    equal([accountBalance(s, bank), accountBalance(s, savings), monthSummary(s, '2026-06', TODAY).remainingToday], [P(3000), P(2000), -P(2000)]);
    equal(s.transactions.length, 1);
  });
  test('deadlines round up to a centavo and never divide by zero', () => {
    const s = household();
    const at = (over) => goalStatus(s, goal(s, { target: P(1000), monthly: 0, ...over }), TODAY);
    equal(at({ targetDate: '2026-08-31' }).needed, 33334);
    equal(at({ targetDate: TODAY }).needed, P(1000));
    const past = at({ targetDate: '2026-01-01' });
    equal([past.deadline, past.needed], ['past', null]);
    ok(/Add a monthly/.test(at({}).completionNote));
    const reached = at({ starting: P(2000), targetDate: '2026-01-01' });
    equal([reached.reached, reached.remaining, reached.progress, reached.deadline], [true, 0, 1, null]);
  });
  test('contributions can start in a later month', () => {
    const s = household();
    const g = goal(s, { target: P(2500), monthly: P(1000), start: '2026-09', targetDate: '2026-12-31' });
    equal(goalForecast(s, g, TODAY, 6).map((r) => r.amount), [0, 0, 0, P(1000), P(1000), P(500)]);
    const status = goalStatus(s, g, TODAY);
    equal([status.completion, status.needed], ['2026-11', P(625)], 'four saving months, September to December');
    equal(['2026-06', '2026-08', '2026-09'].map((m) => monthSummary(s, m, TODAY).planned.goals), [0, 0, P(1000)]);
    equal(runScenario(s, { ...newScenario(TODAY), horizon: 6 }, TODAY).rows.map((r) => r.goals), [0, 0, 0, P(1000), P(1000), P(500)]);
    const tried = { ...newScenario(TODAY), horizon: 6, changes: [{ id: 'c1', type: 'goal', amount: P(500), from: '2026-07-01', to: null, targetId: g.id, note: '' }] };
    equal(runScenario(s, tried, TODAY).rows.map((r) => r.goals), [0, P(500), P(500), P(500), P(500), P(500)], 'a tried change wins');

    const started = goal(s, { target: P(2500), monthly: P(1000), start: '2026-03' });
    equal(goalForecast(s, started, TODAY, 3).map((r) => r.amount), [P(1000), P(1000), P(500)], 'a start in the past changes nothing ahead');
    equal(goalForecast(s, goal(s, { target: P(2500), monthly: P(1000) }), TODAY, 1)[0].amount, P(1000), 'older goals have no start month');
    throws(() => goal(s, { start: '2026-09', targetDate: '2026-08-31' }), /before contributions start/);
  });
  test('paused goals are not forecast', () => {
    const s = household();
    const g = goal(s, { status: 'paused' });
    equal(goalForecast(s, g, TODAY, 2).map((r) => r.amount), [0, 0]);
    equal(goalStatus(s, g, TODAY).completion, null);
  });
});

describe('Cached lookups', () => {
  test('sealed and unsealed copies of the data agree', () => {
    const s = household();
    const b = bill(s);
    spend(s, P(10));
    const sealed = seal(clone(s));
    equal(monthSummary(sealed, '2026-06', TODAY).forecast, monthSummary(s, '2026-06', TODAY).forecast);
    ok(occurrencesOf(sealed, sealed.bills[0], '2026-06-01', '2026-06-30')[0].id.startsWith(b.id));
  });
  test('storage key is stable', () => equal(STORAGE_KEY, 'bdgt:data'));
});
