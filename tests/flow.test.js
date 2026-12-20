import { describe, equal, ok, test } from './harness.js';
import * as act from '../js/core/actions.js';
import { moneyFlow } from '../js/core/flow.js';
import { frameFor, layoutFlow } from '../js/core/flow-layout.js';
import { monthSummary } from '../js/core/budget.js';
import { formatShare, sum } from '../js/core/money.js';
import { estimateDeductions, defaultPreset } from '../js/core/payroll.js';
import { findOccurrence, occurrenceId } from '../js/core/model.js';
import { P, TODAY, account, bill, goal, household, income, monthly, once, spend } from './fixtures.js';

const MONTH = '2026-06';
const receive = (s, source, date, over = {}) => act.confirmIncome(s, occurrenceId(source.id, date), { gross: null, deductions: [], net: source.segments[0].amount, date, accountId: null, notes: '', ...over }, TODAY);
const save = (s, g, amount, over = {}) => act.addGoalEntry(s, { goalId: g.id, type: 'contribution', amount, date: TODAY, fromAccountId: null, toAccountId: null, notes: '', ...over }, TODAY);
const named = (flow, name) => flow.nodes.find((n) => n.name === name);
const names = (flow, role) => flow.nodes.filter((n) => n.role === role).map((n) => n.name);

/** A salary with ₱5,000 off, a ₱10,000 net bonus, rent, groceries and a goal. */
function pooled() {
  const s = household();
  const salary = income(s, { label: 'Ana salary', segment: { basis: 'gross', amount: P(50000), deductions: [{ id: 'd1', name: 'Salary loan', kind: 'fixed', value: P(5000) }] } });
  const bonus = income(s, { label: 'Ben bonus', type: 'bonus', segment: { amount: P(10000), schedule: once('2026-06-10') } });
  receive(s, salary, '2026-06-01', { gross: P(50000), deductions: [{ name: 'Salary loan', amount: P(5000) }] });
  receive(s, bonus, '2026-06-10');
  const rent = bill(s, { name: 'Rent', categoryId: 'cat_other', amount: P(14000), schedule: monthly('2026-06-05') });
  act.payBill(s, occurrenceId(rent.id, '2026-06-05'), { amount: P(14000), date: '2026-06-05', accountId: null }, TODAY);
  spend(s, P(6000), { categoryId: 'cat_groceries' });
  save(s, goal(s, { name: 'Trip', monthly: P(5000) }), P(5000));
  return s;
}

/** A busy month that touches every kind of node, with more still to come. */
function busy() {
  const s = household();
  const job = income(s, { label: 'Ana salary', segment: { basis: 'gross', amount: P(32500), schedule: { freq: 'semimonthly', start: '2026-06-15', days: [15, 30], end: null }, preset: defaultPreset() } });
  const estimate = estimateDeductions({ segment: job.segments[0], date: '2026-06-15' });
  receive(s, job, '2026-06-15', { gross: estimate.gross, deductions: estimate.lines });
  income(s, { label: 'Ben salary', segment: { basis: 'gross', amount: P(20000), schedule: monthly('2026-06-30'), deductions: [{ id: 'd1', name: 'sss', kind: 'fixed', value: P(900) }] } });
  income(s, { label: 'Design work', segment: { amount: P(9000), schedule: monthly('2026-06-25') } });
  const card = account(s, 'Card', 'card');
  const bank = account(s, 'Bank');
  bill(s, { name: 'Water', amount: P(650), schedule: monthly('2026-05-18') });
  bill(s, { name: 'Card bill', kind: 'card', categoryId: null, cardAccountId: card.id, amount: P(4500), schedule: monthly('2026-06-28') });
  spend(s, P(2450.75), { categoryId: 'cat_groceries', accountId: card.id });
  spend(s, P(185));
  act.addTransfer(s, { amount: P(2000), date: TODAY, fromAccountId: bank.id, toAccountId: card.id, description: '' }, TODAY);
  act.setPlan(s, null, 'cat_groceries', { planned: P(9000), limit: null });
  act.setPlan(s, null, '*', { planned: P(4000), limit: null });
  const fund = goal(s, { name: 'Fund', monthly: P(6000) });
  save(s, fund, P(3000));
  save(s, fund, P(1000), { type: 'withdrawal' });
  goal(s, { name: 'Trip', monthly: P(2500) });
  return s;
}

describe('Money Flow', () => {
  test('shows pooled income, its deduction, spending, goals and what remains', () => {
    const flow = moneyFlow(pooled(), MONTH, TODAY);
    equal(flow.totals, { income: P(60000), deductions: P(5000), net: P(55000), direct: 0, pool: P(55000), shared: P(20000), gap: 0, spending: P(20000), contributed: P(5000), returned: 0, goals: P(5000), remaining: P(30000), shortfall: 0 });
    equal(names(flow, 'income'), ['Combined income'], 'one node, so neither source can be worked out');
    equal([named(flow, 'Groceries').amount, named(flow, 'Groceries').share], [P(6000), '30% of spending']);
    equal(named(flow, 'Salary loan').share, '8.3% of combined income');
    equal([named(flow, 'Trip').amount, named(flow, 'Remaining').amount], [P(5000), P(30000)]);
  });
  test('revealing sources changes no total, and hiding them leaves no trace', () => {
    const s = pooled();
    const hidden = moneyFlow(s, MONTH, TODAY);
    const shown = moneyFlow(s, MONTH, TODAY, { showSources: true });
    equal(names(shown, 'income'), ['Ana salary', 'Ben bonus']);
    equal(shown.nodes.filter((n) => n.role === 'income').map((n) => n.amount), [P(50000), P(10000)]);
    equal(shown.totals, hidden.totals);
    equal(JSON.stringify(hidden).match(/\b(5000000|1000000)\b|₱(50|10),000/g), null, 'a hidden source shows its amount');
    const outside = (flow) => flow.nodes.filter((n) => n.role !== 'income').map((n) => [n.name, n.amount, n.share]);
    equal(outside(shown), outside(hidden));
    for (const source of s.incomeSources) {
      ok(!JSON.stringify(hidden).includes(source.label), `${source.label} is still named`);
      ok(!JSON.stringify(hidden).includes(source.id), `${source.label} is still identified`);
    }
  });
  test('an unpaid bill turns a surplus into a projected shortfall, and paying it counts once', () => {
    const s = household();
    receive(s, income(s, { segment: { amount: P(10000) } }), '2026-06-01');
    spend(s, P(8000));
    const power = bill(s, { name: 'Electricity', amount: P(3000) });
    const id = occurrenceId(power.id, '2026-06-20');
    equal(moneyFlow(s, MONTH, TODAY).totals.remaining, P(2000));
    const before = moneyFlow(s, MONTH, TODAY, { projected: true });
    equal([before.totals.remaining, before.totals.shortfall, before.totals.net], [P(-1000), P(1000), P(10000)]);
    equal(named(before, 'Utilities').due.map((o) => o.id), [id]);
    act.payBill(s, id, { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    act.payBill(s, id, { amount: P(3000), date: TODAY, accountId: null }, TODAY);
    for (const projected of [false, true]) {
      const flow = moneyFlow(s, MONTH, TODAY, { projected });
      equal([flow.totals.remaining, flow.totals.shortfall], [P(-1000), P(1000)]);
      const { entries, due, amount } = named(flow, 'Utilities');
      equal([entries.length, due.length, amount], [1, 0, P(3000)]);
      ok(!named(flow, 'Remaining'), 'a deficit has no remaining band');
    }
  });
  test('always agrees with the monthly summary', () => {
    const s = busy();
    for (const month of ['2026-05', '2026-06', '2026-07', '2026-12']) {
      const summary = monthSummary(s, month, TODAY);
      const actual = moneyFlow(s, month, TODAY).totals;
      equal([actual.net, actual.spending, actual.goals, actual.remaining], [summary.actual.net, summary.actual.spending, summary.actual.goals, summary.actual.remaining], `${month} actual`);
      const { forecast } = summary;
      const projected = moneyFlow(s, month, TODAY, { projected: true, showSources: true }).totals;
      equal([projected.net, projected.spending, projected.goals, projected.remaining], [forecast.net, forecast.bills + forecast.everyday, forecast.goals, forecast.surplus], `${month} projected`);
    }
  });
  test('every band that enters a node leaves it', () => {
    for (const showSources of [false, true]) {
      const flow = moneyFlow(busy(), MONTH, TODAY, { projected: true, showSources });
      for (const node of flow.nodes) {
        const into = sum(flow.links.filter((l) => l.to === node.id), (l) => l.amount);
        const out = sum(flow.links.filter((l) => l.from === node.id), (l) => l.amount);
        const size = node.size ?? node.amount;
        if (flow.links.some((l) => l.to === node.id)) equal(into, size, `into ${node.name}`);
        if (flow.links.some((l) => l.from === node.id)) equal(out, size, `out of ${node.name}`);
      }
    }
  });
  test('leaves out transfers and card payments, and shows withdrawals as money returned', () => {
    const flow = moneyFlow(busy(), MONTH, TODAY, { projected: true });
    equal(flow.totals.returned, P(1000));
    equal([named(flow, 'Returned from Fund').role, named(flow, 'Returned from Fund').amount], ['returned', P(1000)]);
    ok(!flow.nodes.some((n) => /card/i.test(n.name)));
    ok(!flow.nodes.some((n) => n.due?.some((o) => o.owner.name === 'Card bill')));
    equal(named(flow, 'Utilities').due.length, 2, 'the overdue bill from May and the one due in June');
  });
  test('joins the same deduction from several payments, whatever its capitals', () => {
    const flow = moneyFlow(busy(), MONTH, TODAY, { projected: true, showSources: true });
    equal(names(flow, 'deduction'), ['SSS', 'PhilHealth', 'Pag-IBIG', 'Withholding tax']);
    equal(named(flow, 'SSS').details.map((d) => d.name), ['From Ana salary', 'From Ben salary']);
  });
  test('each income divides into what it shares and what it pays directly', () => {
    const s = household();
    const twice = { freq: 'semimonthly', start: '2026-06-01', days: [5, 20], end: null };
    const ben = income(s, { label: 'Ben salary', segment: { amount: P(20000), schedule: twice } });
    const ana = income(s, { label: 'Ana salary', segment: { amount: P(1000), schedule: monthly('2026-06-10') } });
    const pays = (source, rule, over) => bill(s, { funding: { sourceId: source.id, rule }, ...over });
    pays(ben, 'every', { name: 'Dues', amount: P(500), schedule: { freq: 'payday', start: '2026-06-01', end: null } });
    pays(ben, 'first', { name: 'Car loan', amount: P(3000), schedule: monthly('2026-06-10') });
    pays(ana, 'first', { name: 'Insurance', amount: P(1500), schedule: monthly('2026-06-12') });
    const view = { projected: true, showSources: true };
    const flow = moneyFlow(s, MONTH, TODAY, view);
    equal(flow.split.map(({ id: _id, ...row }) => row), [
      { name: 'Ana salary', net: P(1000), direct: P(1000), shared: 0, short: P(500), items: [{ name: 'Insurance', amount: P(1000) }] },
      { name: 'Ben salary', net: P(40000), direct: P(4000), shared: P(36000), short: 0, items: [{ name: 'Car loan', amount: P(3000) }, { name: 'Dues', amount: P(1000) }] },
    ], 'alphabetical, not by size');
    for (const data of [flow, moneyFlow(pooled(), MONTH, TODAY, view), moneyFlow(busy(), MONTH, TODAY, view)]) {
      const total = (key) => sum(data.split, (row) => row[key]);
      equal([total('net'), total('direct'), total('shared'), total('short')], [data.totals.net, data.totals.direct, data.totals.pool, data.totals.gap], 'the same totals as the diagram');
    }
    equal(moneyFlow(s, MONTH, TODAY, { projected: true }).split, [], 'hidden with the sources');
    equal(moneyFlow(s, MONTH, TODAY, { showSources: true }).split, [], 'nothing received yet');
  });
  test('never invents gross pay for take-home income', () => {
    const s = household();
    receive(s, income(s), '2026-06-01');
    const flow = moneyFlow(s, MONTH, TODAY);
    equal([flow.totals.income, flow.totals.deductions, flow.totals.net, names(flow, 'income')], [P(20000), 0, P(20000), ['Take-home income']]);
  });
  test('leaves percentages out when there is nothing to compare with', () => {
    const s = household();
    spend(s, P(100));
    const flow = moneyFlow(s, MONTH, TODAY);
    equal([named(flow, 'Spending').share, named(flow, 'Food').share, named(flow, 'Shortfall').amount], ['', '100% of spending', P(100)]);
    equal([formatShare(1, 0), formatShare(1, 3), formatShare(1, 100_000)], ['', '33.3%', 'under 0.1%']);
    ok(moneyFlow(household(), MONTH, TODAY).empty);
  });
  test('an estimate never deducts more than the payment', () => {
    const s = household();
    const job = income(s, { segment: { basis: 'gross', amount: P(1000), deductions: [{ id: 'd1', name: 'Loan', kind: 'fixed', value: P(700) }, { id: 'd2', name: 'Dues', kind: 'fixed', value: P(600) }] } });
    const e = estimateDeductions({ segment: job.segments[0], date: '2026-06-01' });
    equal([e.lines.map((l) => l.amount), e.net, e.gaps.length], [[P(700), P(300)], 0, 1]);
    equal(findOccurrence(s, occurrenceId(job.id, '2026-06-01')).status, 'pending');
    equal(moneyFlow(s, MONTH, TODAY, { projected: true }).totals.deductions, P(1000));
  });
});

describe('Money Flow diagram', () => {
  const flows = [pooled(), busy()].flatMap((s) => [{}, { projected: true }, { projected: true, showSources: true }].map((view) => moneyFlow(s, MONTH, TODAY, view)));
  const drawn = (flow, width, height = 44) => layoutFlow(flow, frameFor(width), new Map(flow.nodes.map((n) => [n.id, height])));

  test('one scale for every band, on phones and wide screens', () => {
    for (const width of [256, 311, 640, 960]) {
      for (const flow of flows) {
        const { bands, scale } = drawn(flow, width);
        equal(bands.length, flow.links.length);
        for (const { link, size } of bands) ok(Math.abs(size - link.amount * scale) < 1e-6);
      }
    }
    const s = pooled();
    spend(s, P(3000), { categoryId: 'cat_food' });
    const { bands } = drawn(moneyFlow(s, MONTH, TODAY), 960);
    const size = (id) => bands.find((b) => b.link.to === id).size;
    ok(Math.abs(size('cat:cat_groceries') / size('cat:cat_food') - 2) < 1e-9, '₱6,000 is twice as wide as ₱3,000');
  });
  test('labels never overlap and stay inside the diagram, even when they wrap', () => {
    for (const width of [256, 311, 560, 640, 960]) {
      for (const height of [44, 80]) {
        for (const flow of flows) {
          const frame = frameFor(width);
          const { nodes, height: total } = drawn(flow, width, height);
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
    }
  });
});
