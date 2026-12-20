// Money Flow: one month from budget.js, rearranged as bands of money.
// It decides where each amount is drawn. How much there is comes from monthSummary,
// so this view, Home and Plan always agree.

import { monthSummary } from './budget.js';
import { formatMoney, formatShare, sum } from './money.js';
import { UNPLANNED, byId, estimateIncome, inMonth, isCardBill } from './model.js';
import { ITEMS } from './payroll.js';

/**
 * Nodes in reading order, and the links between them. Each link is one band.
 *
 * Roles: income, deduction, returned, shortfall, pool, spending, category, goal, remaining.
 * With `showSources` off, no source's name or amount is in the result at all, so neither
 * the diagram, its tooltips nor the table can give one away.
 */
export function moneyFlow(state, month, today, { projected = false, showSources = false } = {}) {
  const summary = monthSummary(state, month, today);
  const recorded = inMonth(state, month).filter((tx) => projected || summary.when !== 'current' || tx.date <= today);
  const income = incomeNodes(state, recorded, projected ? summary.items.income : [], showSources);
  const deductions = deductionNodes(income);
  const { contributions, returned } = goalNodes(state, recorded, projected ? summary.items.goals : []);
  const categories = categoryNodes(state, recorded, projected ? summary : null);

  // Before known deductions. Take-home receipts count as they are, so no gross amount is made up.
  const before = sum(income, (n) => n.amount);
  const beforeName = incomeName(income).toLowerCase();
  const net = sum(income, (n) => n.net);
  const spending = sum(categories, (n) => n.amount);
  const contributed = sum(contributions, (n) => n.amount);
  const back = sum(returned, (n) => n.amount);
  const remaining = net + back - spending - contributed;
  const shortfall = Math.max(0, -remaining);
  const totals = { income: before, deductions: sum(deductions, (n) => n.amount), net, spending, contributed, returned: back, goals: contributed - back, remaining, shortfall };

  const share = (amount, total, name) => { const part = formatShare(amount, total); return part && `${part} of ${name}`; };
  const ofIncome = (amount) => share(amount, before, beforeName);
  const ofNet = (amount) => share(amount, net, 'net income');
  const ofPool = (amount) => share(amount, net + back, 'the shared budget');

  const nodes = [
    ...income.map(({ lines, ...n }) => ({
      ...n, role: 'income', share: ofIncome(n.amount),
      note: lines.length ? `${formatMoney(n.net)} net` : '',
      // Combined, each deduction already has its own entry.
      details: lines.length ? [...(showSources ? lines : []).map((l) => detail(l.name, l.amount, ofIncome(l.amount))), detail('Take-home', n.net, ofNet(n.net))] : [],
    })),
    ...deductions.map(({ from, ...n }) => ({ ...n, role: 'deduction', share: ofIncome(n.amount), details: showSources && from.length > 1 ? from.map((f) => detail(`From ${f.name}`, f.amount)) : [] })),
    ...returned.map((n) => ({ ...n, role: 'returned', share: ofPool(n.amount), details: [] })),
    shortfall > 0 && { id: 'shortfall', role: 'shortfall', name: 'Shortfall', amount: shortfall, share: share(shortfall, spending + contributed, 'spending and goals'), note: 'Not income', details: [] },
    {
      id: 'pool', role: 'pool', name: 'Shared net income', amount: net, size: net + back + shortfall, share: '',
      note: [back && `+ ${formatMoney(back)} from goals`, shortfall && `+ ${formatMoney(shortfall)} shortfall`].filter(Boolean).join(', '),
      details: back || shortfall ? [detail('Net income', net), back && detail('Returned from goals', back), shortfall && detail('Shortfall', shortfall)].filter(Boolean) : [],
    },
    spending > 0 && { id: 'spending', role: 'spending', name: 'Spending', amount: spending, share: ofNet(spending), details: [] },
    ...categories.map((n) => ({ ...n, role: 'category', share: share(n.amount, spending, 'spending'), details: projected ? stillToCome(n) : [] })),
    ...contributions.map((n) => ({ ...n, role: 'goal', share: ofNet(n.amount), details: projected ? stillToCome(n) : [] })),
    remaining > 0 && { id: 'remaining', role: 'remaining', name: 'Remaining', amount: remaining, share: ofNet(remaining), details: [] },
  ].filter(Boolean);

  const links = [
    ...deductions.flatMap((d) => d.from.map((f) => ({ from: f.id, to: d.id, role: 'deduction', amount: f.amount, name: showSources ? `${f.name}: ${d.name}` : d.name, share: ofIncome(f.amount) }))),
    ...income.filter((n) => n.net > 0).map((n) => ({ from: n.id, to: 'pool', role: 'income', amount: n.net, name: n.lines.length ? (showSources ? `${n.name}: take-home` : 'Take-home') : n.name, share: ofNet(n.net) })),
    ...nodes.flatMap((n) => {
      const band = (from, to) => [{ from, to, role: n.role, amount: n.amount, name: n.name, share: n.share }];
      if (n.role === 'returned' || n.role === 'shortfall') return band(n.id, 'pool');
      if (n.role === 'category') return band('spending', n.id);
      return ['spending', 'goal', 'remaining'].includes(n.role) ? band('pool', n.id) : [];
    }),
  ];
  return { month, when: summary.when, projected, showSources, mixed: beforeName === 'combined income', totals, nodes, links, empty: nodes.length === 1 };
}

const detail = (name, amount, share = '') => ({ name, amount, share });

const stillToCome = (n) => (n.recorded === n.amount ? [] : [
  n.recorded > 0 && detail('Recorded', n.recorded),
  n.billsDue > 0 && detail('Bills still due', n.billsDue),
  n.planned > 0 && detail('Still planned', n.planned),
].filter(Boolean));

/**
 * One node for all income, or one per source. The combined node never separates gross pay from
 * take-home receipts: with two sources recorded differently, that would give both amounts away.
 */
function incomeNodes(state, recorded, expected, showSources) {
  const payments = [
    ...recorded.filter((tx) => tx.kind === 'income').map((tx) => ({ sourceId: tx.sourceId, label: tx.label, gross: tx.gross, net: tx.net, lines: tx.deductions })),
    ...expected.map((o) => ({ sourceId: o.owner.id, label: o.owner.label, ...estimateIncome(o) })),
  ];
  const groups = new Map();
  for (const p of payments) {
    const id = showSources ? `in:${p.sourceId}` : 'in:all';
    if (!groups.has(id)) groups.set(id, { id, name: showSources ? byId(state.incomeSources, p.sourceId)?.label ?? p.label : '', hasGross: false, hasNet: false, amount: 0, net: 0, lines: new Map() });
    const group = groups.get(id);
    group[p.gross === null ? 'hasNet' : 'hasGross'] = true;
    group.amount += p.gross ?? p.net;
    group.net += p.net;
    for (const line of p.lines) {
      if (!line.amount) continue;
      const key = line.name.trim().toLowerCase();
      const known = group.lines.get(key) ?? { key, name: line.name.trim(), amount: 0 };
      group.lines.set(key, { ...known, amount: known.amount + line.amount });
    }
  }
  const list = [...groups.values()].filter((g) => g.amount > 0).map((g) => ({ ...g, lines: [...g.lines.values()].sort(byDeduction) }));
  if (!showSources) for (const n of list) n.name = incomeName([n]);
  // Alphabetical, never by size.
  return list.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Only called gross income when every payment has a known gross amount. */
function incomeName(income) {
  if (!income.some((n) => n.hasNet)) return 'Gross income';
  return income.some((n) => n.hasGross) ? 'Combined income' : 'Take-home income';
}

const statutory = ITEMS.map(([, name]) => name.toLowerCase());
const place = (key) => (statutory.includes(key) ? statutory.indexOf(key) : statutory.length);
const byDeduction = (a, b) => place(a.key) - place(b.key) || a.name.localeCompare(b.name);

function deductionNodes(income) {
  const types = new Map();
  for (const source of income) {
    for (const line of source.lines) {
      const type = types.get(line.key) ?? { id: `ded:${line.key}`, key: line.key, name: line.name, amount: 0, from: [] };
      type.amount += line.amount;
      type.from.push({ id: source.id, name: source.name, amount: line.amount });
      types.set(line.key, type);
    }
  }
  return [...types.values()].sort(byDeduction);
}

function goalNodes(state, recorded, expected) {
  const of = (goal, test) => sum(recorded.filter((tx) => tx.kind === 'goal' && tx.goalId === goal.id && test(tx.type)), (tx) => tx.amount);
  const contributions = state.goals.map((goal) => {
    const saved = of(goal, (type) => type !== 'withdrawal');
    const planned = expected.find((e) => e.goal.id === goal.id)?.amount ?? 0;
    return { id: `goal:${goal.id}`, name: goal.name, amount: saved + planned, recorded: saved, planned };
  });
  const returned = state.goals.map((goal) => ({ id: `back:${goal.id}`, name: `Returned from ${goal.name}`, amount: of(goal, (type) => type === 'withdrawal') }));
  return { contributions: contributions.filter((n) => n.amount > 0), returned: returned.filter((n) => n.amount > 0) };
}

/** Everything in a category: what was recorded, bills still due, and what is left of its plan. */
function categoryNodes(state, recorded, forecast) {
  const bills = forecast ? forecast.items.bills.filter((o) => !isCardBill(o.owner)) : [];
  const left = new Map(forecast && forecast.when !== 'past' ? forecast.everyday.map((r) => [r.id, r.left]) : []);
  const node = (id, name) => {
    const entries = recorded.filter((tx) => tx.kind === 'expense' && tx.categoryId === id).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? 0) - (a.createdAt ?? 0)));
    const due = bills.filter((o) => o.owner.categoryId === id).sort((a, b) => (a.date < b.date ? -1 : 1));
    const n = { id: `cat:${id}`, name, entries, due, recorded: sum(entries, (tx) => tx.amount), billsDue: sum(due, (o) => o.amount), planned: left.get(id) ?? 0 };
    return { ...n, amount: n.recorded + n.billsDue + n.planned };
  };
  return [...state.categories.map((c) => node(c.id, c.name)), node(UNPLANNED, 'Everything else')].filter((n) => n.amount > 0);
}
