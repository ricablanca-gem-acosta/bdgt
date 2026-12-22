// Monthly figures. One rule runs through all of it: each scheduled item counts once,
// as its real transaction when there is one and as its estimate until then.

import { addMonths, diffMonths, monthEnd, monthOf, monthStart } from './dates.js';
import { sum } from './money.js';
import { UNPLANNED, categoryName, estimateIncome, inMonth, incomeInMonth, isCardBill, unresolved } from './model.js';
import { allocate, isDirect, openBills, plannedBills } from './funding.js';

// ------------------------------------------------------------------ plans

/**
 * The plan a category follows in a month when the month has none of its own: the latest change
 * that started by then, or the plan for all months. `from` says which month that change started.
 */
export function usualPlan(state, categoryId, month) {
  let from = null;
  for (const [start, plans] of Object.entries(state.plans.starts)) {
    if (start <= month && plans[categoryId] && (from === null || start > from)) from = start;
  }
  const plan = from ? state.plans.starts[from][categoryId] : state.plans.base[categoryId] ?? {};
  return { planned: plan.planned ?? null, limit: plan.limit ?? null, from };
}

/** Months after `month` in which a category's plan is set to change, earliest first. */
export const planChanges = (state, categoryId, month) =>
  Object.keys(state.plans.starts).filter((start) => start > month && state.plans.starts[start][categoryId]).sort()
    .map((start) => ({ month: start, ...state.plans.starts[start][categoryId] }));

/** A category's plan for a month: the month's own override wins, field by field. */
export function planFor(state, categoryId, month) {
  const usual = usualPlan(state, categoryId, month);
  const own = state.plans.months[month]?.[categoryId] ?? {};
  return {
    planned: own.planned !== undefined ? own.planned : usual.planned,
    limit: own.limit !== undefined ? own.limit : usual.limit,
    overridden: own.planned !== undefined || own.limit !== undefined,
    from: usual.from,
  };
}

const isEveryday = (tx) => tx.kind === 'expense' && !tx.occurrenceId;

/**
 * Everyday spending against plan, one row per category that has either.
 * Categories without a plan share the "everything else" plan. One-off expenses paid directly from
 * income use up the plan as well: the plan is what the month needs, whichever money pays for it.
 */
export function everydayRows(state, month) {
  const actual = new Map();
  for (const tx of inMonth(state, month)) {
    if (isEveryday(tx)) actual.set(tx.categoryId, (actual.get(tx.categoryId) ?? 0) + tx.amount);
  }
  const rows = [];
  let otherActual = 0;
  for (const category of state.categories) {
    const spent = actual.get(category.id) ?? 0;
    const { planned } = planFor(state, category.id, month);
    if (planned === null || (category.archived && !spent)) otherActual += spent;
    else rows.push({ id: category.id, name: category.name, planned, actual: spent });
  }
  rows.push({ id: UNPLANNED, name: 'Everything else', planned: planFor(state, UNPLANNED, month).planned ?? 0, actual: otherActual });
  return rows.map((row) => ({ ...row, left: Math.max(0, row.planned - row.actual), over: Math.max(0, row.actual - row.planned) }));
}

/** Limits are warnings on everything spent in a category, bills included. They never add an expense. */
export function limitWarnings(state, month) {
  return state.categories.flatMap((category) => {
    const { limit } = planFor(state, category.id, month);
    if (limit === null) return [];
    const spent = sum(inMonth(state, month).filter((tx) => tx.kind === 'expense' && tx.categoryId === category.id), (tx) => tx.amount);
    const level = spent > limit ? 'over' : spent >= limit * 0.8 && spent > 0 ? 'near' : 'ok';
    return [{ id: category.id, name: category.name, limit, spent, level }];
  });
}

// ------------------------------------------------------------------ goals

/** Whether a goal's monthly contribution applies to a month. Older goals have no start month. */
export const contributesIn = (goal, month) => !goal.start || month >= goal.start;
/** The first month a contribution is still to come: this one, or the start month if that is later. */
const firstSaving = (goal, current) => (goal.start && goal.start > current ? goal.start : current);

const signedGoal = (tx) => (tx.type === 'withdrawal' ? -tx.amount : tx.amount);

export const goalSaved = (state, goal) =>
  goal.starting + sum(state.transactions.filter((tx) => tx.kind === 'goal' && tx.goalId === goal.id), signedGoal);

export const goalRemaining = (state, goal) => Math.max(0, goal.target - goalSaved(state, goal));

const plannedPaidIn = (state, goal, month) =>
  sum(inMonth(state, month).filter((tx) => tx.kind === 'goal' && tx.goalId === goal.id && tx.type === 'contribution'), (tx) => tx.amount);

/**
 * Planned deposits month by month from the current month, ending at the target.
 * `monthlyFor` lets the simulator try a different contribution without touching the goal.
 */
export function goalForecast(state, goal, today, months, monthlyFor = (month) => (contributesIn(goal, month) ? goal.monthly : 0)) {
  const start = monthOf(today);
  let remaining = goalRemaining(state, goal);
  const rows = [];
  for (let i = 0; i < months; i++) {
    const month = addMonths(start, i);
    let amount = goal.status === 'active' ? monthlyFor(month) : 0;
    if (i === 0) amount = Math.max(0, amount - plannedPaidIn(state, goal, month));
    amount = Math.min(amount, remaining);
    remaining -= amount;
    rows.push({ month, amount, remaining });
  }
  return rows;
}

const MAX_FORECAST_MONTHS = 1200;

export function goalStatus(state, goal, today) {
  const saved = goalSaved(state, goal);
  const remaining = Math.max(0, goal.target - saved);
  const result = { saved, remaining, reached: remaining === 0, progress: Math.max(0, Math.min(1, saved / goal.target)), completion: null, completionNote: '', needed: null, deadline: null };

  if (result.reached) {
    result.completionNote = 'Target reached';
  } else if (goal.status === 'paused') {
    result.completionNote = 'Paused, so no completion date is estimated';
  } else if (goal.status === 'completed') {
    result.completionNote = 'Marked completed';
  } else if (!goal.monthly) {
    result.completionNote = 'Add a monthly contribution to estimate a completion date';
  } else {
    const current = monthOf(today);
    const first = firstSaving(goal, current);
    // A start month still to come has nothing paid in yet, so its first deposit is the full amount.
    const now = first === current ? Math.min(remaining, Math.max(0, goal.monthly - plannedPaidIn(state, goal, current))) : 0;
    const later = Math.ceil((remaining - now) / goal.monthly);
    if (later <= MAX_FORECAST_MONTHS) result.completion = first === current ? addMonths(current, later) : addMonths(first, later - 1);
    else result.completionNote = 'More than 100 years away at this rate';
  }

  if (goal.targetDate && !result.reached) {
    if (goal.targetDate < today) {
      result.deadline = 'past';
    } else {
      // This month still counts as a saving month unless its contribution is already in.
      const current = monthOf(today);
      const first = firstSaving(goal, current);
      const savedThisMonth = first === current && plannedPaidIn(state, goal, current) > 0 ? 1 : 0;
      const months = Math.max(1, diffMonths(first, monthOf(goal.targetDate)) + 1 - savedThisMonth);
      result.deadline = 'ahead';
      result.needed = Math.ceil(remaining / months);
    }
  }
  return result;
}

export function goalHistory(state, goal) {
  const months = new Map();
  for (const tx of state.transactions) {
    if (tx.kind !== 'goal' || tx.goalId !== goal.id) continue;
    const row = months.get(monthOf(tx.date)) ?? { month: monthOf(tx.date), contributions: 0, extra: 0, withdrawals: 0 };
    if (tx.type === 'contribution') row.contributions += tx.amount;
    else if (tx.type === 'extra') row.extra += tx.amount;
    else row.withdrawals += tx.amount;
    months.set(row.month, row);
  }
  return [...months.values()].map((r) => ({ ...r, net: r.contributions + r.extra - r.withdrawals })).sort((a, b) => (a.month < b.month ? 1 : -1));
}

// ---------------------------------------------------------- month summary

/** Pool receipts or estimates. Gross is only ever the part that is actually known. */
function poolIncome(items) {
  const known = items.filter((i) => i.gross !== null);
  const gross = sum(known, (i) => i.gross);
  const deductions = sum(known, (i) => i.gross - i.net);
  const netOnly = sum(items.filter((i) => i.gross === null), (i) => i.net);
  return { gross, deductions, netOnly, net: gross - deductions + netOnly };
}

/**
 * The steps from take-home pay to what is left. `direct` is paid from income before it is shared,
 * `pool` is what enters the shared budget, and `bills` and `everyday` come out of that. `gap` is
 * what a payday cannot cover of the bills linked to it. It is never drawn from the pool, but it is
 * still owed, so it counts as spending and lowers what remains.
 */
function steps({ net, direct, gap = 0, bills, everyday, goals }) {
  const shared = bills + everyday;
  const spending = direct + gap + shared;
  return { net, direct, gap, pool: net - direct, bills, everyday, shared, spending, goals, remaining: net - spending - goals };
}

function actualFigures(transactions) {
  const income = poolIncome(transactions.filter((tx) => tx.kind === 'income'));
  const spent = transactions.filter((tx) => tx.kind === 'expense');
  const shared = spent.filter((tx) => !isDirect(tx));
  return {
    ...income,
    ...steps({
      net: income.net,
      direct: sum(spent.filter(isDirect), (tx) => tx.amount),
      bills: sum(shared.filter((tx) => !isEveryday(tx)), (tx) => tx.amount),
      everyday: sum(shared.filter(isEveryday), (tx) => tx.amount),
      goals: sum(transactions.filter((tx) => tx.kind === 'goal'), signedGoal),
    }),
  };
}

export function monthSummary(state, month, today) {
  const current = monthOf(today);
  const when = month === current ? 'current' : month < current ? 'past' : 'future';
  const actual = actualFigures(inMonth(state, month));

  const incomeDue = incomeInMonth(state, month);
  const everyday = everydayRows(state, month);
  const ahead = diffMonths(current, month);

  // Planned: what this month was meant to look like, whether or not it has happened yet.
  const plannedIncome = poolIncome(incomeDue.filter((o) => o.status !== 'skipped').map((o) => estimateIncome(o)));
  const meant = plannedBills(state, month);
  const plannedEveryday = sum(everyday, (r) => r.planned);
  const goalPlan = (goal) => {
    if (when === 'future') return goalForecast(state, goal, today, ahead + 1)[ahead].amount;
    if (goal.status !== 'active' || !contributesIn(goal, month)) return 0;
    return Math.min(goal.monthly, goalRemaining(state, goal) + plannedPaidIn(state, goal, month));
  };
  const plannedGoals = sum(state.goals, goalPlan);
  const planned = {
    ...plannedIncome,
    ...steps({ net: plannedIncome.net, direct: meant.direct, gap: meant.gap, bills: meant.shared, everyday: plannedEveryday, goals: plannedGoals }),
  };

  // Pending: what is still to come. A finished month has nothing left to forecast.
  const open = when !== 'past';
  const pendingIncome = open ? incomeDue.filter((o) => o.status === 'pending') : [];
  const unpaid = openBills(state, month, today);
  const pendingBills = unpaid.filter((b) => !b.direct).map((b) => b.o);
  const pendingDirect = allocate(state, unpaid);
  const pendingGoals = open
    ? state.goals.map((goal) => ({ goal, amount: when === 'future' ? goalPlan(goal) : goalForecast(state, goal, today, 1)[0].amount })).filter((g) => g.amount > 0)
    : [];
  const pending = {
    income: sum(pendingIncome, (o) => estimateIncome(o).net),
    incomeCount: pendingIncome.length,
    bills: sum(pendingBills.filter((o) => !isCardBill(o.owner)), (o) => o.amount),
    direct: sum(pendingDirect, (b) => b.covered),
    gap: sum(pendingDirect, (b) => b.gap),
    carriedOver: sum(pendingBills.filter((o) => !isCardBill(o.owner) && monthOf(o.date) < month), (o) => o.amount),
    cardPayments: sum(pendingBills.filter((o) => isCardBill(o.owner)), (o) => o.amount),
    everyday: open ? sum(everyday, (r) => r.left) : 0,
    goals: sum(pendingGoals, (g) => g.amount),
  };

  const { remaining: surplus, ...expected } = steps({
    net: actual.net + pending.income,
    direct: actual.direct + pending.direct,
    gap: pending.gap,
    bills: actual.bills + pending.bills,
    everyday: actual.everyday + pending.everyday,
    goals: actual.goals + pending.goals,
  });
  const forecast = { ...expected, surplus };

  const received = when === 'current' ? actualFigures(inMonth(state, month).filter((tx) => tx.date <= today)) : actual;
  return {
    month, when, planned, actual, pending, forecast, everyday, remainingToday: received.remaining,
    gaps: pendingDirect.filter((b) => b.gap > 0),
    items: { income: pendingIncome, bills: pendingBills, direct: pendingDirect, unpaid, goals: pendingGoals },
  };
}

/** Expected payments whose date has passed without being confirmed. */
export const awaitingConfirmation = (state, today) =>
  state.incomeSources.flatMap((s) => unresolved(state, s, today)).sort((a, b) => (a.date < b.date ? -1 : 1));

export function expenses(state, { text = '', from = '', to = '', categoryId = '', accountId = '' } = {}) {
  const needle = text.trim().toLowerCase();
  return state.transactions
    .filter((tx) => tx.kind === 'expense'
      && (!from || tx.date >= from) && (!to || tx.date <= to)
      && (!categoryId || tx.categoryId === categoryId)
      && (!accountId || (accountId === 'none' ? !tx.accountId : tx.accountId === accountId))
      && (!needle || `${tx.description} ${categoryName(state, tx.categoryId)}`.toLowerCase().includes(needle)))
    .sort((a, b) => (a.date === b.date ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : a.date < b.date ? 1 : -1));
}

export const monthRange = (month) => ({ from: monthStart(month), to: monthEnd(month) });
