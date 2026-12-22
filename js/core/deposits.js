// The deposit plan: where each income's take-home pay should go in a month.
//
// Each income pays its own direct expenses first. What the rest of the month needs (shared bills,
// everyday spending and goal contributions) is then shared out in proportion to what each income
// adds to the shared budget, so every income gives the same share of what it brings in and none
// is ranked. Each income's part is matched to where the money has to be, keeping it in the
// account it arrives in where that account is the one that pays, so there are few transfers.
//
// The amounts are the month's forecast from budget.js: what is recorded plus what is still
// expected, so the plan's remainder is the month's Remaining.

import { byId, findOwner, inMonth, indexOf, isCardBill, ownerIdOf } from './model.js';
import { sum } from './money.js';
import { monthSummary } from './budget.js';
import { isDirect } from './funding.js';
import { moneyFlow } from './flow.js';

/** Split a whole number of centavos by weights, so the parts add up to it exactly. */
export function apportion(total, weights) {
  const whole = sum(weights, (w) => Math.max(0, w));
  if (whole <= 0 || total <= 0) return weights.map(() => 0);
  const parts = weights.map((w, i) => {
    const product = BigInt(total) * BigInt(Math.max(0, w));
    return { i, base: Number(product / BigInt(whole)), rest: product % BigInt(whole) };
  });
  let left = total - sum(parts, (p) => p.base);
  // The centavos left over go to the largest remainders, then in list order.
  for (const p of [...parts].sort((a, b) => (b.rest > a.rest ? 1 : b.rest < a.rest ? -1 : a.i - b.i))) {
    if (left <= 0) break;
    p.base += 1;
    left -= 1;
  }
  return parts.map((p) => p.base);
}

// Bills come first when there is not enough, then everyday spending, then goals.
const ORDER = { bill: 0, everyday: 1, goal: 2 };

/** Each thing the shared budget pays for this month, in the order it is covered. */
function needsOf(state, summary) {
  const recorded = inMonth(state, summary.month);
  const items = [];
  const add = (kind, name, accountId, amount) => amount > 0 && items.push({ kind, name, accountId: accountId ?? null, amount });
  // Bills already paid from the shared budget, then those still to pay, then what a payday cannot cover.
  for (const tx of recorded) if (tx.kind === 'expense' && tx.occurrenceId && !isDirect(tx)) add('bill', tx.description || findOwner(state, ownerIdOf(tx.occurrenceId))?.name || 'Bill', tx.accountId, tx.amount);
  for (const o of summary.items.bills) if (!isCardBill(o.owner)) add('bill', o.owner.name, o.owner.accountId, o.amount);
  // What a payday cannot cover goes where that bill is paid from, as the part it does cover does.
  for (const b of summary.gaps) add('bill', b.o.owner.name, b.o.owner.accountId ?? b.payday.owner.accountId, b.gap);
  add('everyday', 'Everyday spending', null, summary.forecast.everyday);
  const returned = [];
  for (const goal of state.goals) {
    const saved = sum(recorded.filter((tx) => tx.kind === 'goal' && tx.goalId === goal.id), (tx) => (tx.type === 'withdrawal' ? -tx.amount : tx.amount))
      + (summary.items.goals.find((g) => g.goal.id === goal.id)?.amount ?? 0);
    if (saved > 0) add('goal', goal.name, goal.accountId, saved);
    // Money taken back out of a goal is there to spend again, though no income brought it.
    if (saved < 0) returned.push({ id: `goal:${goal.id}`, name: goal.name, accountId: goal.accountId ?? null, amount: -saved });
  }
  return { items: items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]), returned };
}

/** Where a need's money has to be: its account, or for everyday spending and the rest, a label. */
const placeOf = (item) => (item.accountId ? `account:${item.accountId}` : item.kind);

/** Group what is covered by where it has to be, in the order the needs were listed. */
function placesFor(items) {
  const places = new Map();
  for (const item of items) {
    const key = placeOf(item);
    const place = places.get(key) ?? { key, kind: item.accountId ? 'account' : item.kind, accountId: item.accountId, amount: 0, items: [] };
    const same = place.items.find((i) => i.name === item.name && i.kind === item.kind);
    places.set(key, {
      ...place,
      amount: place.amount + item.amount,
      items: same ? place.items.map((i) => (i === same ? { ...i, amount: i.amount + item.amount } : i)) : [...place.items, { kind: item.kind, name: item.name, amount: item.amount }],
    });
  }
  return [...places.values()];
}

/**
 * Match what each source gives to where the money has to be. Money that can stay in the account
 * it arrives in does so first. The rest goes in order, which moves each amount at most once.
 */
function match(sources, places) {
  const give = sources.map((s) => s.amount);
  const need = places.map((p) => p.amount);
  const lines = sources.map(() => new Map());
  const put = (s, p) => {
    const amount = Math.min(give[s], need[p]);
    if (amount <= 0) return;
    give[s] -= amount;
    need[p] -= amount;
    lines[s].set(p, (lines[s].get(p) ?? 0) + amount);
  };
  sources.forEach((source, s) => places.forEach((place, p) => { if (source.accountId && source.accountId === place.accountId) put(s, p); }));
  places.forEach((place, p) => sources.forEach((source, s) => put(s, p)));
  return lines.map((found, s) => [...found].sort(([a], [b]) => a - b).map(([p, amount]) => ({
    ...places[p], amount, stays: Boolean(sources[s].accountId) && sources[s].accountId === places[p].accountId,
  })));
}

/** Expenses each income pays directly this month, grouped by the account they are paid from. */
function directPlaces(state, summary, source) {
  const items = [
    ...inMonth(state, summary.month).filter(isDirect)
      .filter((tx) => indexOf(state).txById.get(tx.receiptId)?.sourceId === source.id)
      .map((tx) => ({ kind: 'bill', name: tx.description || 'Expense', accountId: tx.accountId, amount: tx.amount })),
    ...summary.items.direct.filter((b) => b.covered > 0 && b.payday.owner.id === source.id)
      .map((b) => ({ kind: 'bill', name: b.o.owner.name, accountId: b.o.owner.accountId ?? source.accountId, amount: b.covered })),
  ];
  return placesFor(items).map((p) => ({ ...p, stays: Boolean(source.accountId) && p.accountId === source.accountId }));
}

/**
 * One month's deposit plan.
 *  incomes: for each income, alphabetically: take-home pay (`net`), what it pays directly
 *    (`direct`, with `directPlaces`), what it gives the shared budget (`gives`, with `places`, each
 *    saying whether the money `stays` in the account it arrives in) and what it keeps (`left`).
 *    net = direct + gives + left.
 *  share: the part of each income's shared money that the month needs, 0 to 1. The same for all.
 *  uncovered: what the month's pay cannot cover, bills first, then everyday spending, then goals.
 *  left: the month's Remaining, as on Home. Negative when the month is short.
 */
export function depositPlan(state, month, today) {
  const summary = monthSummary(state, month, today);
  const { split } = moneyFlow(state, month, today, { projected: true, showSources: true });
  const { items: needs, returned } = needsOf(state, summary);

  const incomes = split.map((s) => ({ ...s, source: byId(state.incomeSources, s.id.slice('in:'.length)) }));
  const pool = sum(incomes, (s) => Math.max(0, s.shared));
  const back = sum(returned, (r) => r.amount);
  const needed = sum(needs, (n) => n.amount);
  const covered = Math.min(needed, pool + back);

  // Cover needs in order with what there is; the rest is uncovered.
  let room = covered;
  const funded = [];
  const uncovered = [];
  for (const need of needs) {
    const part = Math.min(room, need.amount);
    room -= part;
    if (part > 0) funded.push({ ...need, amount: part });
    if (part < need.amount) uncovered.push({ kind: need.kind, name: need.name, amount: need.amount - part });
  }

  // Money taken out of goals is used first, then each income gives the same share of its own.
  const fromGoals = Math.min(back, covered);
  const sources = [
    ...apportion(fromGoals, returned.map((r) => r.amount)).map((amount, i) => ({ ...returned[i], amount })),
    ...apportion(covered - fromGoals, incomes.map((s) => s.shared)).map((amount, i) => ({ id: incomes[i].id, accountId: incomes[i].source?.accountId ?? null, amount })),
  ];
  const lines = match(sources, placesFor(funded));
  const at = (id) => sources.findIndex((s) => s.id === id);

  return {
    month, when: summary.when, needed, pool, covered, uncovered,
    share: pool > 0 ? (covered - fromGoals) / pool : 0,
    fromGoals: returned.map((r) => ({ ...r, places: lines[at(r.id)] })).filter((r) => r.places.length > 0),
    incomes: incomes.map((s) => {
      const gives = sources[at(s.id)].amount;
      return {
        id: s.id, name: s.name, accountId: s.source?.accountId ?? null,
        net: s.net, direct: s.direct, directPlaces: s.source ? directPlaces(state, summary, s.source) : [],
        gives, places: lines[at(s.id)], left: s.shared - gives,
      };
    }),
    left: pool + back - needed,
  };
}
