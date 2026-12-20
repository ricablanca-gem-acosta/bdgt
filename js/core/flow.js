// Money Flow: one month from budget.js, rearranged as bands of money.
// It decides where each amount is drawn. How much there is comes from monthSummary,
// so this view, Home and Plan always agree.

import { monthSummary } from './budget.js';
import { formatMoney, formatShare, sum } from './money.js';
import { UNPLANNED, byId, categoryName, estimateIncome, inMonth, indexOf, isCardBill } from './model.js';
import { isDirect } from './funding.js';
import { ITEMS } from './payroll.js';

/**
 * Nodes in reading order, and the links between them. Each link is one band.
 *
 * Roles: income, deduction, returned, shortfall, pool, spending, category, gap, goal, remaining.
 * Links from income to a category are direct expenses. They never pass through the pool.
 * With `showSources` off, no source's name or amount is in the result at all, so neither
 * the diagram, its tooltips nor the table can give one away.
 */
export function moneyFlow(state, month, today, { projected = false, showSources = false } = {}) {
  const summary = monthSummary(state, month, today);
  const recorded = inMonth(state, month).filter((tx) => projected || summary.when !== 'current' || tx.date <= today);
  const income = incomeNodes(state, recorded, projected ? summary.items.income : [], showSources);
  const deductions = deductionNodes(income);
  const { contributions, returned } = goalNodes(state, recorded, projected ? summary.items.goals : []);
  const direct = directPayments(state, recorded, projected ? summary.items.direct : [], showSources);
  const categories = categoryNodes(state, recorded, projected ? summary : null);
  const gaps = projected ? summary.gaps : [];
  const order = new Map(categories.map((n, i) => [n.id, i]));
  direct.sort((a, b) => order.get(`cat:${a.categoryId}`) - order.get(`cat:${b.categoryId}`));

  // Before known deductions. Take-home receipts count as they are, so no gross amount is made up.
  const before = sum(income, (n) => n.amount);
  const beforeName = incomeName(income).toLowerCase();
  const net = sum(income, (n) => n.net);
  const fromIncome = sum(direct, (p) => p.amount);
  const pool = net - fromIncome;
  const shared = sum(categories, (n) => n.amount) - fromIncome;
  const gap = sum(gaps, (b) => b.gap);
  const spending = fromIncome + shared + gap;
  const contributed = sum(contributions, (n) => n.amount);
  const back = sum(returned, (n) => n.amount);
  const remaining = net + back - spending - contributed;
  const shortfall = Math.max(0, -remaining);
  const totals = { income: before, deductions: sum(deductions, (n) => n.amount), net, direct: fromIncome, pool, shared, gap, spending, contributed, returned: back, goals: contributed - back, remaining, shortfall };

  const share = (amount, total, name) => { const part = formatShare(amount, total); return part && `${part} of ${name}`; };
  const ofIncome = (amount) => share(amount, before, beforeName);
  const ofNet = (amount) => share(amount, net, 'net income');
  const ofPool = (amount) => share(amount, pool + back, 'the shared budget');
  const ofSpending = (amount) => share(amount, spending, 'spending');

  const directFrom = (source) => sum(direct.filter((p) => p.from === source.id), (p) => p.amount);

  const nodes = [
    ...income.map(({ lines, ...n }) => ({
      ...n, role: 'income', share: ofIncome(n.amount),
      note: lines.length ? `${formatMoney(n.net)} net` : '',
      // Combined, each deduction already has its own entry.
      details: [
        ...(showSources ? lines : []).map((l) => detail(l.name, l.amount, ofIncome(l.amount))),
        ...(lines.length ? [detail('Take-home', n.net, ofNet(n.net))] : []),
        ...(directFrom(n) ? [detail('Paid directly', directFrom(n), ofNet(directFrom(n))), detail('To the shared budget', n.net - directFrom(n), ofNet(n.net - directFrom(n)))] : []),
      ],
    })),
    ...deductions.map(({ from, ...n }) => ({ ...n, role: 'deduction', share: ofIncome(n.amount), details: showSources && from.length > 1 ? from.map((f) => detail(`From ${f.name}`, f.amount)) : [] })),
    ...returned.map((n) => ({ ...n, role: 'returned', share: ofPool(n.amount), details: [] })),
    shortfall > 0 && { id: 'shortfall', role: 'shortfall', name: 'Shortfall', amount: shortfall, share: share(shortfall, spending + contributed, 'spending and goals'), note: 'Not income', details: [] },
    {
      id: 'pool', role: 'pool', name: 'Shared budget', amount: pool, size: pool + back + shortfall, share: fromIncome ? ofNet(pool) : '',
      note: [back && `+ ${formatMoney(back)} from goals`, shortfall && `+ ${formatMoney(shortfall)} shortfall`].filter(Boolean).join(', '),
      details: back || shortfall ? [detail('From income', pool), back && detail('Returned from goals', back), shortfall && detail('Shortfall', shortfall)].filter(Boolean) : [],
    },
    shared > 0 && { id: 'spending', role: 'spending', name: shared === spending ? 'Spending' : 'Shared spending', amount: shared, share: ofNet(shared), details: [] },
    ...categories.map((n) => ({ ...n, role: 'category', share: ofSpending(n.amount), note: fundingNote(n), details: [...bothWays(n), ...(projected ? stillToCome(n) : [])] })),
    gap > 0 && {
      id: 'gap', role: 'gap', name: 'Not covered by pay', amount: gap, share: ofSpending(gap), entries: [], due: gaps.map((b) => b.o), planned: 0,
      details: gaps.map((b) => detail(b.o.owner.name, b.gap)),
    },
    ...contributions.map((n) => ({ ...n, role: 'goal', share: ofNet(n.amount), details: projected ? stillToCome(n) : [] })),
    remaining > 0 && { id: 'remaining', role: 'remaining', name: 'Remaining', amount: remaining, share: ofNet(remaining), details: [] },
  ].filter(Boolean);

  const links = [
    ...deductions.flatMap((d) => d.from.map((f) => ({ from: f.id, to: d.id, role: 'deduction', amount: f.amount, name: showSources ? `${f.name}: ${d.name}` : d.name, share: ofIncome(f.amount) }))),
    ...direct.map((p) => ({ from: p.from, to: `cat:${p.categoryId}`, role: 'direct', amount: p.amount, name: p.name, share: ofNet(p.amount) })),
    ...income.map((n) => ({ ...n, kept: n.net - directFrom(n) })).filter((n) => n.kept > 0).map((n) => ({ from: n.id, to: 'pool', role: 'income', amount: n.kept, name: poolBand(n, showSources), share: ofNet(n.kept) })),
    ...nodes.flatMap((n) => {
      const band = (from, to, amount = n.amount) => [{ from, to, role: n.role, amount, name: n.name, share: n.share }];
      if (n.role === 'returned' || n.role === 'shortfall') return band(n.id, 'pool');
      if (n.role === 'category') return n.amount > n.direct ? [{ ...band('spending', n.id, n.amount - n.direct)[0], share: ofSpending(n.amount - n.direct) }] : [];
      return ['spending', 'gap', 'goal', 'remaining'].includes(n.role) ? band('pool', n.id) : [];
    }),
  ];
  // How each income divides. Like everything else about one source, only there when sources are shown.
  const split = (showSources ? income : []).map((n) => ({
    id: n.id, name: n.name, net: n.net, direct: directFrom(n), shared: n.net - directFrom(n),
    short: sum(gaps.filter((b) => `in:${b.sourceId}` === n.id), (b) => b.gap),
    items: byItem(direct.filter((p) => p.from === n.id)),
  }));
  return { month, when: summary.when, projected, showSources, mixed: beforeName === 'combined income', totals, nodes, links, split, empty: nodes.length === 1 };
}

const detail = (name, amount, share = '') => ({ name, amount, share });
/** One entry per expense, so a bill taken from both paydays of a month is listed once. */
function byItem(payments) {
  const items = new Map();
  for (const { item, amount } of payments) items.set(item, (items.get(item) ?? 0) + amount);
  return [...items].map(([name, amount]) => ({ name, amount })).sort((a, b) => a.name.localeCompare(b.name));
}
const fundingNote = (n) => (!n.direct ? '' : n.direct === n.amount ? 'Paid from income' : `${formatMoney(n.direct)} from income`);
const bothWays = (n) => (n.direct && n.direct < n.amount ? [detail('Paid from income', n.direct), detail('From the shared budget', n.amount - n.direct)] : []);
const poolBand = (n, showSources) => {
  const part = n.kept < n.net ? 'To the shared budget' : n.lines.length ? 'Take-home' : '';
  return showSources ? [n.name, part.toLowerCase()].filter(Boolean).join(': ') : part || n.name;
};

/**
 * Payments that leave income before the pool. By category when sources are combined,
 * and one by one from the source that paid when they are shown.
 */
function directPayments(state, recorded, expected, showSources) {
  const payments = [
    ...recorded.filter(isDirect).map((tx) => ({ sourceId: indexOf(state).txById.get(tx.receiptId).sourceId, categoryId: tx.categoryId, amount: tx.amount, name: tx.description || categoryName(state, tx.categoryId) })),
    ...expected.filter((b) => b.covered > 0).map((b) => ({ sourceId: b.payday.owner.id, categoryId: b.o.owner.categoryId, amount: b.covered, name: b.o.owner.name })),
  ];
  if (showSources) {
    return payments.map(({ sourceId, ...p }) => ({ ...p, from: `in:${sourceId}`, item: p.name, name: `${byId(state.incomeSources, sourceId)?.label ?? 'Income'}: ${p.name}` }));
  }
  const groups = new Map();
  for (const { categoryId, amount } of payments) {
    const group = groups.get(categoryId) ?? { from: 'in:all', categoryId, amount: 0, name: `${categoryName(state, categoryId)}, paid from income` };
    group.amount += amount;
    groups.set(categoryId, group);
  }
  return [...groups.values()];
}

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

/**
 * Everything in a category: what was recorded, bills still due, and what is left of its plan.
 * `direct` is the part paid from income. What a payday cannot cover is in the gap node instead.
 */
function categoryNodes(state, recorded, forecast) {
  const bills = forecast ? [...forecast.items.bills.filter((o) => !isCardBill(o.owner)).map((o) => ({ o, amount: o.amount, direct: 0 })), ...forecast.items.direct.map((b) => ({ o: b.o, amount: b.covered, direct: b.covered }))] : [];
  const left = new Map(forecast && forecast.when !== 'past' ? forecast.everyday.map((r) => [r.id, r.left]) : []);
  const node = (id, name) => {
    const entries = recorded.filter((tx) => tx.kind === 'expense' && tx.categoryId === id).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? 0) - (a.createdAt ?? 0)));
    const due = bills.filter((b) => b.o.owner.categoryId === id && b.amount > 0).sort((a, b) => (a.o.date < b.o.date ? -1 : 1));
    const n = { id: `cat:${id}`, name, entries, due: due.map((b) => b.o), recorded: sum(entries, (tx) => tx.amount), billsDue: sum(due, (b) => b.amount), planned: left.get(id) ?? 0 };
    return { ...n, amount: n.recorded + n.billsDue + n.planned, direct: sum(entries.filter(isDirect), (tx) => tx.amount) + sum(due, (b) => b.direct) };
  };
  const list = [...state.categories.map((c) => node(c.id, c.name)), node(UNPLANNED, 'Everything else')].filter((n) => n.amount > 0);
  // Money that skips the shared budget is drawn first, so its bands run past the pool without crossing others.
  const order = (n) => (!n.direct ? 2 : n.direct < n.amount ? 1 : 0);
  return list.sort((a, b) => order(a) - order(b));
}
