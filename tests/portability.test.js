import { describe, equal, ok, test, throws } from './harness.js';
import * as act from '../js/core/actions.js';
import { clone, occurrenceId } from '../js/core/model.js';
import { monthSummary } from '../js/core/budget.js';
import { baselineOf, newScenario, runScenario } from '../js/core/simulator.js';
import { exportDocument, readBackup, validateState } from '../js/core/backup.js';
import { createStore, STORAGE_KEY } from '../js/core/store.js';
import { defaultPreset, estimateMonth } from '../js/core/payroll.js';
import { P, TODAY, account, bill, fakeStorage, goal, household, income, monthly, spend } from './fixtures.js';

const change = (type, amount, from, over = {}) => ({ id: `c${type}${from}`, type, amount, from, to: null, targetId: null, note: '', ...over });

describe('Simulator', () => {
  function plan() {
    const s = household();
    const job = income(s, { segment: { amount: P(80000), schedule: monthly('2026-07-01') } });
    const rent = bill(s, { name: 'Rent', amount: P(25000), schedule: monthly('2026-07-05') });
    act.setPlan(s, null, '*', { planned: P(30000), limit: null });
    const g = goal(s, { target: P(10_000_000), monthly: P(10000) });
    const scenario = { ...newScenario(TODAY), startMonth: '2026-07', horizon: 3 };
    return { s, scenario, job, rent, g };
  }
  const closings = (r) => r.rows.map((row) => row.closing);

  test('carries funds forward and flags the first month below zero', () => {
    const { s, scenario } = plan();
    const before = JSON.stringify(s);
    equal(closings(runScenario(s, scenario, TODAY)), [P(15000), P(30000), P(45000)]);
    const bought = { ...scenario, changes: [change('purchase', P(40000), '2026-08-10')] };
    const result = runScenario(s, bought, TODAY);
    equal(closings(result), [P(15000), -P(10000), P(5000)]);
    equal([result.firstNegative, result.deficits], ['2026-08', 1]);
    equal(closings(runScenario(s, baselineOf(bought), TODAY)), [P(15000), P(30000), P(45000)]);
    equal(JSON.stringify(s), before, 'live data');
  });
  test('a deficit month is not the same as running out', () => {
    const { s, scenario } = plan();
    const r = runScenario(s, { ...scenario, opening: P(100000), changes: [change('purchase', P(40000), '2026-08-10')] }, TODAY);
    equal([r.rows[1].deficit, r.rows[1].negative, r.firstNegative], [true, false, null]);
  });
  test('every kind of change, with effective and end dates', () => {
    const { s, scenario, job, rent, g } = plan();
    const surplus = (...changes) => runScenario(s, { ...scenario, changes }, TODAY).rows.map((r) => r.surplus / 100);
    equal(surplus(change('raise', P(90000), '2026-08-01', { targetId: job.id })), [15000, 25000, 25000]);
    equal(surplus(change('gap', 0, '2026-08-01', { to: '2026-08-31' })), [15000, -65000, 15000]);
    equal(surplus(change('extra', P(1000), '2026-08-15', { to: '2026-08-20' })), [15000, 16000, 15000]);
    equal(surplus(change('bonus', P(5000), '2026-09-01')), [15000, 15000, 20000]);
    equal(surplus(change('bill', P(20000), '2026-08-01', { targetId: rent.id })), [15000, 20000, 20000]);
    equal(surplus(change('newBill', P(500), '2026-07-01')), [14500, 14500, 14500]);
    equal(surplus(change('spending', -P(2000), '2026-09-01')), [15000, 15000, 17000]);
    equal(surplus(change('goal', 0, '2026-08-01', { targetId: g.id })), [15000, 25000, 25000]);
  });
  test('shows how goal completion moves', () => {
    const s = household();
    const g = goal(s, { target: P(10000), monthly: P(1000) });
    const scenario = { ...newScenario(TODAY), horizon: 3 };
    const done = (changes) => runScenario(s, { ...scenario, changes }, TODAY).goals[0].completion;
    equal(done([]), '2027-03');
    equal(done([change('goal', P(5000), '2026-07-01', { targetId: g.id })]), '2026-08');
    equal(done([change('goal', 0, '2026-06-01', { targetId: g.id })]), null);
  });
  test('the current month starts from what already happened', () => {
    const { s, scenario } = plan();
    spend(s, P(31000));
    const r = runScenario(s, { ...scenario, startMonth: '2026-06' }, TODAY);
    equal(r.rows[0].other, P(31000));
    equal(r.rows[0].surplus, monthSummary(s, '2026-06', TODAY).forecast.surplus);
  });
});

/** One of everything, with links between them. */
function fullHousehold() {
  const s = household();
  const bank = account(s, 'Bank', 'bank', P(10000));
  const card = account(s, 'Card', 'card', 0);
  const job = income(s, { accountId: bank.id, segment: { basis: 'gross', amount: P(50000), deductions: [{ id: 'd1', name: 'Loan', kind: 'fixed', value: P(1000) }] } });
  act.confirmIncome(s, occurrenceId(job.id, '2026-06-01'), { gross: P(50000), deductions: [{ name: 'Loan', amount: P(1000) }], net: null, date: '2026-06-01', accountId: bank.id, notes: '' }, TODAY);
  const b = bill(s);
  act.payBill(s, occurrenceId(b.id, '2026-06-20'), { amount: P(3000), date: TODAY, accountId: bank.id }, TODAY);
  act.skipOccurrence(s, occurrenceId(b.id, '2026-07-20'));
  act.changeOccurrence(s, occurrenceId(b.id, '2026-08-20'), { date: '2026-08-22', amount: P(3100) });
  bill(s, { name: 'Card', kind: 'card', categoryId: null, cardAccountId: card.id, accountId: bank.id });
  const g = goal(s, { accountId: bank.id });
  act.addGoalEntry(s, { goalId: g.id, type: 'contribution', amount: P(500), date: TODAY, fromAccountId: null, toAccountId: bank.id }, TODAY);
  act.correctBalance(s, bank.id, P(1), TODAY, TODAY);
  act.setPlan(s, null, 'cat_food', { planned: P(9000), limit: P(10000) });
  act.setPlan(s, '2026-12', 'cat_food', { planned: P(15000), limit: null });
  spend(s, P(123.45), { accountId: card.id, description: 'Lunch' });
  act.saveScenario(s, { ...newScenario(TODAY), name: 'New car', changes: [change('purchase', P(40000), '2026-08-10'), change('bill', 0, '2026-08-01', { targetId: b.id })] });
  return s;
}

describe('JSON backup', () => {
  test('round trips into a fresh browser with identical data and totals', () => {
    const original = fullHousehold();
    equal(validateState(original), []);
    const store = createStore(fakeStorage());
    store.replace(exportDocument(original));
    equal(store.state, original);
    for (const month of ['2026-05', '2026-06', '2026-08']) {
      const pick = ({ actual, planned, forecast, pending }) => ({ actual, planned, forecast, pending });
      equal(pick(monthSummary(store.state, month, TODAY)), pick(monthSummary(original, month, TODAY)));
    }
    const sim = (s) => runScenario(s, s.scenarios[0], TODAY).rows;
    equal(sim(store.state), sim(original));
  });
  test('rejects files that are damaged, foreign or too new', () => {
    const text = exportDocument(fullHousehold());
    ok(/not valid JSON/.test(readBackup(text.slice(0, -20)).errors[0]));
    ok(/not a BDGT backup/.test(readBackup('{"hello":1}').errors[0]));
    ok(/version 5/.test(readBackup(text.replace('"version": 4', '"version": 5')).errors[0]));
  });
  test('plans and goals saved before version 4 apply exactly as before', () => {
    const s = household();
    act.setPlan(s, null, 'cat_food', { planned: P(9000), limit: P(10000) });
    act.setPlan(s, '2026-12', 'cat_food', { planned: P(12000), limit: null });
    const g = goal(s, { monthly: P(2000) });
    const old = JSON.parse(exportDocument(s));
    old.version = 3;
    old.data.version = 3;
    delete old.data.plans.starts;
    delete old.data.goals[0].start;
    const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(old.data) });
    const inOrder = (value) => JSON.parse(JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)));
    for (const state of [createStore(storage).state, readBackup(JSON.stringify(old)).state]) {
      equal(inOrder(state), inOrder(s));
      for (const month of ['2026-01', '2026-06', '2026-12']) equal(monthSummary(state, month, TODAY).planned, monthSummary(s, month, TODAY).planned);
    }
    equal(g.start, null);
    const harmed = (change) => { const doc = JSON.parse(exportDocument(s)); change(doc.data); return readBackup(JSON.stringify(doc)).errors[0] ?? ''; };
    ok(/invalid start month/.test(harmed((d) => { d.goals[0].start = 'soon'; })));
    ok(/plan change has an invalid month/.test(harmed((d) => { d.plans.starts['2026-13'] = {}; })));
    ok(/plans for a category that does not exist/.test(harmed((d) => { d.plans.starts['2026-09'] = { cat_gone: { planned: P(1), limit: null } }; })));
    ok(/Plan changes are invalid/.test(harmed((d) => { delete d.plans.starts; })));
  });
  test('deductions saved before version 3 stop doubling, and receipts keep their amounts', () => {
    const s = household();
    const own = (timing) => { const p = { ...defaultPreset(), timing }; p.items.sss.override = P(800); p.items.tax.override = P(1000); p.items.philhealth.enabled = false; p.items.pagibig.enabled = false; return p; };
    const twice = { freq: 'semimonthly', start: '2026-06-01', days: [5, 20], end: null };
    const pay = (label, timing) => income(s, { label, segment: { basis: 'gross', amount: P(30000), schedule: twice, preset: own(timing), deductions: [{ id: 'd1', name: 'Loan', kind: 'fixed', value: P(5000) }, { id: 'd2', name: 'Dues', kind: 'percent', value: 100 }] } });
    const job = pay('Job', 'split');
    pay('Other job', 'first');
    act.confirmIncome(s, occurrenceId(job.id, '2026-06-05'), { gross: P(30000), deductions: [{ name: 'Loan', amount: P(5000) }], net: null, date: '2026-06-05', accountId: null, notes: '' }, TODAY);
    const old = JSON.parse(exportDocument(s));
    old.version = 2;
    old.data.version = 2;
    for (const source of old.data.incomeSources) for (const d of source.segments[0].deductions) delete d.timing;

    const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(old.data) });
    for (const state of [createStore(storage).state, readBackup(JSON.stringify(old)).state]) {
      equal(validateState(state), []);
      const month = (source) => Object.fromEntries(estimateMonth({ segment: source.segments[0], date: '2026-06-05' }).lines.map((l) => [l.name, l.amount]));
      // The boxes asked for an amount per payment, so 800 twice is still 1,600. On one payday it is 800, once.
      equal(month(state.incomeSources[0]), { SSS: P(1600), 'Withholding tax': P(2000), Loan: P(5000), Dues: P(600) });
      equal(month(state.incomeSources[1]), { SSS: P(800), 'Withholding tax': P(2000), Loan: P(5000), Dues: P(600) });
      equal(state.transactions, s.transactions);
    }
    const harmed = JSON.parse(exportDocument(s));
    harmed.data.incomeSources[0].segments[0].deductions[0].timing = 'sometimes';
    ok(/invalid deduction/.test(readBackup(JSON.stringify(harmed)).errors[0]));
  });
  const broken = {
    'fractional centavos': (d) => { d.transactions[0].net += 0.5; },
    'impossible date': (d) => { d.transactions[0].date = '2026-02-30'; },
    'duplicate ID': (d) => { d.accounts[1].id = d.accounts[0].id; },
    'missing category': (d) => { d.transactions.at(-1).categoryId = 'cat_gone'; },
    'missing account': (d) => { d.bills[0].accountId = 'acc_gone'; },
    'bill paid twice': (d) => { const tx = d.transactions.find((t) => t.occurrenceId && t.kind === 'expense'); d.transactions.push({ ...tx, id: 'tx_copy' }); },
    'payment for a date the schedule never had': (d) => { const tx = d.transactions.find((t) => t.kind === 'expense'); tx.occurrenceId = tx.occurrenceId.replace(/20$/, '21'); },
    'receipt that does not add up': (d) => { d.transactions[0].deductions[0].amount = 1; },
    'orphaned skip': (d) => { d.occurrences['bill_gone@2026-01-01'] = { ownerId: 'bill_gone', original: '2026-01-01', skipped: true, date: null, amount: null }; },
    'scenario pointing nowhere': (d) => { d.scenarios[0].changes[1].targetId = 'bill_gone'; },
    'unknown change type': (d) => { d.scenarios[0].changes[0].type = 'toString'; },
    'bad schedule': (d) => { d.bills[0].segments[0].schedule.freq = 'hourly'; },
    'null entries': (d) => { d.bills[0].segments[0] = null; },
    'list replaced by text': (d) => { d.goals = 'none'; },
  };
  for (const [name, damage] of Object.entries(broken)) {
    test(`rejects ${name} and leaves current data alone`, () => {
      const storage = fakeStorage();
      const store = createStore(storage);
      store.update((d) => spend(d, P(1)));
      const before = storage.data.get(STORAGE_KEY);
      const doc = JSON.parse(exportDocument(fullHousehold()));
      damage(doc.data);
      ok(readBackup(JSON.stringify(doc)).errors?.length > 0, 'should report a problem');
      throws(() => store.replace(JSON.stringify(doc)));
      equal(storage.data.get(STORAGE_KEY), before);
      equal(store.state.transactions.length, 1);
    });
  }
});

describe('Storage', () => {
  test('a failed save keeps the work in memory and says so', () => {
    const storage = fakeStorage();
    const store = createStore(storage);
    storage.broken = true;
    store.update((d) => spend(d, P(5)));
    equal([store.status.kind, store.state.transactions.length], ['unsaved', 1]);
    storage.broken = false;
    store.retry();
    equal(store.status.kind, 'ok');
    equal(createStore(storage).state.transactions.length, 1);
  });
  test('unreadable stored data is never overwritten without being asked', () => {
    const storage = fakeStorage({ [STORAGE_KEY]: '{"version":99}' });
    const store = createStore(storage);
    equal(store.status.kind, 'blocked');
    store.update((d) => spend(d, P(5)));
    equal(storage.data.get(STORAGE_KEY), '{"version":99}');
    store.startFresh();
    equal([store.status.kind, createStore(storage).status.kind], ['ok', 'ok']);
  });
  test('an action that fails changes nothing', () => {
    const store = createStore(fakeStorage());
    const before = clone(store.state);
    throws(() => store.update((d) => { spend(d, P(5)); throw new Error('stop'); }));
    equal(store.state, before);
  });
  test('old scenarios saved with a past start month still run', () => {
    const s = fullHousehold();
    equal(runScenario(s, { ...s.scenarios[0], startMonth: '2025-01' }, TODAY).start, '2026-06');
  });
});
