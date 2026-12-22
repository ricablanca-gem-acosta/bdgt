// What-if projections. Everything here reads the household plan and returns new objects;
// nothing in this file can change a transaction, balance, schedule or goal.

import { addMonths, diffMonths, monthOf } from './dates.js';
import { sum } from './money.js';
import { byId, estimateIncome, isCardBill } from './model.js';
import { contributesIn, goalForecast, goalRemaining, monthSummary } from './budget.js';
import { allocate } from './funding.js';

export const HORIZONS = [3, 6, 12, 24, 36];
const GOAL_SEARCH_MONTHS = 600;

/**
 * target: which list the change points at. ends: whether it can stop.
 * signed: whether the amount may be negative.
 */
export const CHANGE_TYPES = {
  raise: { label: 'Raise or pay cut', target: 'incomeSources', ends: true, amountLabel: 'New amount per payment' },
  gap: { label: 'Income gap', target: 'incomeSources', targetOptional: 'All income', ends: true, noAmount: true },
  extra: { label: 'Extra monthly income', ends: true, amountLabel: 'Take-home amount per month' },
  bonus: { label: 'Bonus', amountLabel: 'Take-home amount' },
  bill: { label: 'Change a bill', target: 'bills', ends: true, amountLabel: 'New amount each time (0 cancels it)', zero: true },
  newBill: { label: 'New monthly bill', ends: true, amountLabel: 'Amount per month' },
  purchase: { label: 'Large purchase', amountLabel: 'Amount' },
  spending: { label: 'Everyday spending', ends: true, signed: true, amountLabel: 'Change per month (use − to spend less)' },
  goal: { label: 'Goal contribution', target: 'goals', ends: true, amountLabel: 'New monthly contribution', zero: true },
};

const coversDate = (change, date) => date >= change.from && (!change.to || date <= change.to);
const coversMonth = (change, month) => month >= monthOf(change.from) && (!change.to || month <= monthOf(change.to));
const lastOf = (list) => list.at(-1) ?? null; // when changes overlap, the later one in the list wins

export function newScenario(today) {
  return { id: null, name: '', startMonth: monthOf(today), horizon: 12, opening: 0, changes: [] };
}

/** Project one scenario. With no changes this is the household baseline. */
export function runScenario(state, scenario, today) {
  const current = monthOf(today);
  const start = scenario.startMonth < current ? current : scenario.startMonth;
  const of = (type) => scenario.changes.filter((c) => c.type === type);
  const monthly = (type, month) => sum(of(type).filter((c) => coversMonth(c, month)), (c) => c.amount);
  const oneTime = (type, month) => sum(of(type).filter((c) => monthOf(c.from) === month), (c) => c.amount);

  const incomeNet = (o) => {
    if (of('gap').some((c) => (!c.targetId || c.targetId === o.owner.id) && coversDate(c, o.date))) return 0;
    const raise = lastOf(of('raise').filter((c) => c.targetId === o.owner.id && coversDate(c, o.date)));
    return estimateIncome(o, raise ? raise.amount : o.amount).net;
  };
  const billAmount = (o) => lastOf(of('bill').filter((c) => c.targetId === o.owner.id && coversDate(c, o.date)))?.amount ?? o.amount;

  const reach = diffMonths(current, start) + scenario.horizon;
  const goals = state.goals.map((goal) => {
    const changes = of('goal').filter((c) => c.targetId === goal.id);
    const usual = goal.status === 'active' ? goal.monthly : 0;
    // A change the person tries wins, even before the goal's own start month.
    const monthlyFor = (month) => lastOf(changes.filter((c) => coversMonth(c, month)))?.amount ?? (contributesIn(goal, month) ? usual : 0);
    const rows = goalForecast(state, { ...goal, status: 'active' }, today, Math.max(reach, GOAL_SEARCH_MONTHS), monthlyFor);
    const done = goalRemaining(state, goal) === 0 ? current : rows.find((r) => r.remaining === 0)?.month ?? null;
    return { id: goal.id, name: goal.name, reached: goalRemaining(state, goal) === 0, completion: done, rows };
  });

  let opening = scenario.opening;
  const rows = [];
  for (let i = 0; i < scenario.horizon; i++) {
    const month = addMonths(start, i);
    const { actual, items, forecast } = monthSummary(state, month, today);
    const netIncome = actual.net + sum(items.income, incomeNet) + monthly('extra', month) + oneTime('bonus', month);
    // Simulated pay may cover less of the bills linked to it, or more.
    const linked = allocate(state, items.unpaid, { netOf: incomeNet, amountOf: billAmount });
    const direct = actual.direct + sum(linked, (b) => b.covered);
    const uncovered = linked.filter((b) => b.gap > 0).map((b) => ({ name: b.o.owner.name, date: b.o.date, amount: b.gap }));
    const gap = sum(uncovered, (b) => b.amount);
    const bills = actual.bills + sum(items.bills.filter((o) => !isCardBill(o.owner)), billAmount) + monthly('newBill', month);
    const everyday = Math.max(actual.everyday, forecast.everyday + monthly('spending', month), 0);
    const other = everyday + oneTime('purchase', month);
    const goalMoney = actual.goals + sum(goals, (g) => g.rows[diffMonths(current, month)].amount);
    const surplus = netIncome - direct - gap - bills - other - goalMoney;
    const closing = opening + surplus;
    rows.push({ month, opening, netIncome, direct, pool: netIncome - direct, gap, uncovered, bills, other, goals: goalMoney, surplus, closing, deficit: surplus < 0, negative: closing < 0 });
    opening = closing;
  }

  return {
    start,
    rows,
    closing: rows.at(-1).closing,
    lowest: rows.reduce((low, row) => (row.closing < low.closing ? row : low)),
    firstNegative: rows.find((row) => row.negative)?.month ?? null,
    deficits: rows.filter((row) => row.deficit).length,
    goals: goals.map(({ rows: _rows, ...goal }) => goal),
  };
}

export const baselineOf = (scenario) => ({ ...scenario, changes: [] });

export function describeTarget(state, change) {
  const type = CHANGE_TYPES[change.type];
  if (!type.target) return '';
  if (!change.targetId) return type.targetOptional ?? '';
  const target = byId(state[type.target], change.targetId);
  return target?.name ?? target?.label ?? 'Removed item';
}
