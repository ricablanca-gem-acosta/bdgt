import { formatDate, formatMonth, monthEnd, monthOf, monthStart } from '../core/dates.js';
import { formatMoney, sum } from '../core/money.js';
import { INCOME_TYPES, accountName, estimateIncome, inMonth, incomeInMonth, labelOf, missedPaydays, nextOccurrences, occurrencesOf } from '../core/model.js';
import { awaitingConfirmation, monthSummary } from '../core/budget.js';
import { depositPlan } from '../core/deposits.js';
import { countFrom, isPaused } from '../core/actions.js';
import { describeSchedule, nextScheduled } from '../core/schedule.js';
import { ITEMS, RULES, VERIFIED_ON } from '../core/payroll.js';
import { commit } from '../ui/context.js';
import { h, icon } from '../ui/dom.js';
import { EVERY, billsFundedBy, paidFrom, paydaySplit, ruleName } from '../core/funding.js';
import { addExpense, changeOne, confirmReceipt, editReceipt, setSkipped } from '../ui/forms.js';
import { billForm, breakdown, incomeForm } from '../ui/setup.js';
import { linkExisting } from '../ui/funding.js';
import { button, card, disclosure, empty, money, monthSwitcher, pageHead, statusChip, tag } from '../ui/parts.js';

export function income(ctx) {
  const { state, today, month } = ctx;
  const s = monthSummary(state, month, today);
  const byLabel = (a, b) => a.label.localeCompare(b.label);
  const sources = state.incomeSources.filter((x) => !x.archived).sort(byLabel);
  const late = awaitingConfirmation(state, today).filter((o) => monthOf(o.date) < month && month === monthOf(today));
  const expected = [...late, ...incomeInMonth(state, month).filter((o) => o.status !== 'done')].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const receipts = inMonth(state, month).filter((tx) => tx.kind === 'income').sort((a, b) => (a.date < b.date ? 1 : -1));

  return [
    pageHead('Income', button('Add income', () => incomeForm(), { class: 'button primary', fk: 'add-income' })),
    card({ class: 'summary' }, monthSwitcher(ctx), flow(s), month === monthOf(today) && sources.map((x) => missedNote(x, month))),
    expected.length > 0 && card({ title: 'Expected payments' }, h('ul', { class: 'rows' }, expected.map((o) => expectedRow(state, o, today)))),
    depositCard(state, month, today),
    receipts.length > 0 && card({ title: `Received in ${formatMonth(month)}` }, h('ul', { class: 'rows' }, receipts.map((tx) => receiptRow(state, tx)))),
    h('h2', { class: 'section-title' }, 'Income sources'),
    sources.length ? h('ul', { class: 'card-grid wide' }, sources.map((x) => sourceCard(ctx, x))) : empty('Add a salary, allowance or any other income. BDGT forecasts each payday and adds it to the household total once you confirm it arrived.'),
    rulesPanel(),
  ];
}

/** Gross → take-home → shared budget → what is left, one step at a time. */
function flow(s) {
  const row = (label, key, { sign = 1, kind = '', note } = {}) => h('tr', { class: kind },
    h('th', { scope: 'row' }, label, note && h('span', { class: 'row-sub' }, note)),
    [s.planned, s.actual].map((side) => h('td', {}, money(side[key] === 0 ? 0 : sign * side[key]))));
  const mixed = s.planned.netOnly > 0 || s.actual.netOnly > 0;
  return h('table', { class: 'flow' },
    h('caption', { class: 'visually-hidden' }, `Household income and budget for ${formatMonth(s.month)}`),
    h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'Planned'), h('th', { scope: 'col' }, 'Actual'))),
    h('tbody', {},
      row('Gross income', 'gross', { note: mixed ? 'where known' : null }),
      row('Deductions', 'deductions', { sign: -1 }),
      mixed && row('Take-home only', 'netOnly'),
      row('Take-home pay', 'net', { kind: 'sum' }),
      row('Direct expenses', 'direct', { sign: -1 }),
      row('Shared budget', 'pool', { kind: 'sum' }),
      row('Bills', 'bills', { sign: -1 }),
      row('Everyday', 'everyday', { sign: -1 }),
      row('Goals', 'goals', { sign: -1 }),
      s.planned.gap > 0 && row('Not covered by pay', 'gap', { sign: -1 }),
      row('Remaining', 'remaining', { kind: 'sum total' })));
}

/**
 * Where each income's pay should go in the month: its own direct expenses, then its share of the
 * shared budget, account by account. Every income gives the same share of what it brings in.
 */
function depositCard(state, month, today) {
  const plan = depositPlan(state, month, today);
  if (!plan.incomes.some((i) => i.net > 0)) return null;
  const account = (id) => accountName(state, id);
  const names = (items) => items.map((i) => i.name).join(', ');
  const line = (label, note, amount, kind = '') => h('div', { class: kind }, h('dt', {}, label, note && h('span', { class: 'row-sub' }, note)), h('dd', {}, money(amount)));
  const unplaced = { bill: 'Set aside for bills', everyday: 'Set aside for everyday spending', goal: 'Set aside for goals' };
  const places = (list, from) => list.map((p) => line(
    unplaced[p.kind] ?? (p.stays ? `Keep in ${account(p.accountId)}` : from ? `Move to ${account(p.accountId)}` : `Put in ${account(p.accountId)}`),
    p.kind === 'everyday' ? null : names(p.items), p.amount));
  const missing = plan.incomes.some((i) => i.places.some((p) => p.kind === 'bill' || p.kind === 'goal'));
  const short = sum(plan.uncovered, (u) => u.amount);
  const share = plan.share >= 1 ? 'all' : plan.share > 0.995 ? 'almost all' : `${Math.max(1, Math.round(plan.share * 100))}%`;
  const one = plan.incomes.filter((i) => i.net > 0).length === 1;
  const moves = plan.incomes.some((i) => i.places.some((p) => p.kind === 'account'));
  return card({ title: `Deposit plan for ${formatMonth(month)}` },
    h('p', { class: 'hint' },
      one ? 'This income pays its own direct expenses first, then ' : 'Each income pays its own direct expenses first, then ',
      short > 0 || plan.share >= 1 ? 'all of the rest goes to the shared budget.'
        : one ? `${share} of the rest goes to the shared budget.` : `gives ${share} of the rest to the shared budget, so every income gives the same share of what it brings in.`,
      moves ? ' “Keep” amounts can stay in the account the pay arrives in. “Move” amounts go to another account.' : ''),
    h('ul', { class: 'card-grid wide' },
      plan.incomes.filter((i) => i.net > 0).map((i) => h('li', { class: 'group deposit' },
        h('h3', {}, i.name),
        h('p', { class: 'row-sub' }, i.accountId ? `Arrives in ${account(i.accountId)}` : 'No account is set for this pay'),
        h('dl', { class: 'ledger' },
          i.directPlaces.map((p) => line('Paid directly', p.stays || !i.accountId ? names(p.items) : `${names(p.items)}. Paid from ${account(p.accountId)}`, p.amount)),
          places(i.places, i.accountId),
          i.left > 0 && line('Left over', i.accountId ? `Stays in ${account(i.accountId)}. This month's budget does not need it.` : 'This month\'s budget does not need it.', i.left),
          line('Take-home pay', null, i.net, 'sum')))),
      plan.fromGoals.map((r) => h('li', { class: 'group deposit' },
        h('h3', {}, `Taken out of ${r.name}`),
        h('dl', { class: 'ledger' }, places(r.places, r.accountId), line('Taken out', null, sum(r.places, (p) => p.amount), 'sum'))))),
    short > 0 && h('div', { class: 'note warn' }, icon('alert'), h('div', { class: 'stack' },
      h('p', {}, `This month's pay is ${formatMoney(short)} short. Not covered: ${plan.uncovered.map((u) => `${u.name} ${formatMoney(u.amount)}`).join(', ')}.`),
      h('p', {}, 'Bills are covered first, then everyday spending, then goals.'))),
    missing && h('p', { class: 'hint' }, 'Choose the account each bill is paid from, and each goal\'s account, to see where to put the money set aside.'));
}

/** Says why a month counts only one payday, and offers to count the other. */
function missedNote(source, month) {
  const [date] = missedPaydays(source).filter((d) => monthOf(d) === month);
  return date && h('div', { class: 'note' }, icon('info'), h('div', { class: 'stack' },
    h('p', {}, `The ${formatDate(date, { year: false })} payday is not counted, because ${source.label} starts on ${formatDate(source.segments[0].schedule.start, { year: false })}.`),
    button(`Count ${formatDate(date, { year: false })} too`, () => commit((d) => countFrom(d, source.id, date), `${formatDate(date)} added. Confirm it under Expected payments.`), { class: 'button small', fk: `count-${source.id}` })));
}

function expectedRow(state, o, today) {
  const e = estimateIncome(o);
  const { direct, short } = paydaySplit(state, o, today);
  const late = o.date <= today && o.status === 'pending';
  return h('li', { class: 'bill-row' },
    h('div', { class: 'bill-main' },
      h('p', { class: 'row-title' }, o.owner.label),
      h('p', { class: 'row-sub' },
        o.status === 'skipped' ? statusChip('skipped') : late ? statusChip('today', 'Confirm receipt') : statusChip('upcoming', 'Expected'),
        h('span', {}, formatDate(o.date))),
      direct > 0 && h('p', { class: 'row-sub' }, `${formatMoney(direct)} paid directly, ${formatMoney(e.net - direct)} to the shared budget`),
      short.map((b) => h('p', { class: 'row-sub gap' }, icon('alert', 'icon small'), h('span', {}, `${formatMoney(b.gap)} short for ${b.name}`)))),
    h('div', { class: 'bill-side' },
      h('p', { class: 'bill-amount' }, money(e.net), h('span', { class: 'about' }, ' take-home')),
      h('div', { class: 'bill-actions' }, o.status === 'skipped'
        ? button('Undo skip', () => setSkipped(o, false), { class: 'button small', fk: `unskip-${o.id}` })
        : [
          button('Confirm', () => confirmReceipt(o), { class: `button small ${late ? 'primary' : ''}`, fk: `confirm-${o.id}`, 'aria-label': `Confirm ${o.owner.label}, ${formatDate(o.date)}` }),
          button('Change', () => changeOne(o), { class: 'button small', fk: `change-${o.id}`, 'aria-label': `Change ${o.owner.label}, ${formatDate(o.date)}` }),
          button('Skip', () => setSkipped(o, true), { class: 'button small', fk: `skip-${o.id}`, 'aria-label': `Skip ${o.owner.label}, ${formatDate(o.date)}` }),
        ])));
}

const paidDirectly = (state, tx) => sum(paidFrom(state, tx), (e) => e.amount);
const receiptRow = (state, tx) => h('li', {}, h('button', { type: 'button', class: 'row', fk: `tx-${tx.id}`, onclick: () => editReceipt(tx) },
  h('span', { class: 'row-main' },
    h('span', { class: 'row-title' }, tx.label),
    h('span', { class: 'row-sub' }, [formatDate(tx.date), tx.gross === null ? 'Take-home only' : `${formatMoney(tx.gross)} gross, ${formatMoney(tx.gross - tx.net)} deducted`, paidDirectly(state, tx) > 0 && `${formatMoney(paidDirectly(state, tx))} paid directly, ${formatMoney(tx.net - paidDirectly(state, tx))} shared`, tx.accountId && accountName(state, tx.accountId)].filter(Boolean).join(' · '))),
  money(tx.net)));

function sourceCard({ state, today }, source) {
  const next = nextOccurrences(state, source, today)[0];
  const segment = next?.segment ?? source.segments.at(-1);
  const first = nextScheduled(segment.schedule);
  const shown = next ?? { date: first, original: first };
  const type = source.type === 'custom' && source.customType ? source.customType : labelOf(INCOME_TYPES, source.type);
  return h('li', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, source.label), h('span', { class: 'tags' }, isPaused(source) && tag('Paused'), tag(type))),
    h('p', { class: 'row-sub' }, describeSchedule(segment.schedule)),
    breakdown(segment, { date: shown.date, original: shown.original, gross: next?.amount, title: next && `Estimate for ${formatDate(next.date)}`, split: next && splitFor(state, source, next, today) }),
    source.notes && h('p', { class: 'row-sub' }, source.notes),
    directList(state, source, today),
    h('div', { class: 'button-row' }, button('Edit', () => incomeForm(source), { class: 'button small', fk: `edit-${source.id}`, 'aria-label': `Edit ${source.label}` })));
}

/**
 * What the shown payday, and every payday of its month, pays directly. Left out for income that
 * pays nothing directly, where all of it is shared anyway.
 */
/** A bill short on both paydays of a month is named once, with both gaps added up. */
function byName(short) {
  const names = new Map();
  for (const b of short) names.set(b.name, (names.get(b.name) ?? 0) + b.gap);
  return [...names].map(([name, gap]) => ({ name, gap }));
}
function splitFor(state, source, next, today) {
  const month = monthOf(next.original);
  const paydays = occurrencesOf(state, source, monthStart(month), monthEnd(month)).map((o) => paydaySplit(state, o, today));
  const split = {
    payday: paydaySplit(state, next, today),
    month: { direct: sum(paydays, (p) => p.direct), gap: sum(paydays, (p) => p.gap), short: byName(paydays.flatMap((p) => p.short)) },
  };
  return billsFundedBy(state, source.id).length > 0 || split.month.direct > 0 ? split : null;
}

/** The expenses this income pays before anything is shared. */
function directList(state, source, today) {
  const bills = billsFundedBy(state, source.id).filter((b) => !b.archived).sort((a, b) => a.name.localeCompare(b.name));
  const short = new Set(openBillGaps(state, today));
  return h('div', { class: 'group' },
    h('h4', {}, 'Paid directly from this income'),
    bills.length > 0
      ? h('ul', { class: 'rows' }, bills.map((b) => {
        const segment = nextOccurrences(state, b, today)[0]?.segment ?? b.segments.at(-1);
        const rule = segment.funding?.sourceId === source.id ? segment.funding.rule : null;
        const when = rule === EVERY ? 'Every payment' : `${describeSchedule(segment.schedule)}. ${rule ? ruleName(source, rule) : 'One time only'}`;
        return h('li', {}, h('button', { type: 'button', class: 'row', fk: `direct-${source.id}-${b.id}`, onclick: () => billForm(b) },
          h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, b.name, short.has(b.id) && tag('Not covered', 'overdue')), h('span', { class: 'row-sub' }, when)), money(segment.amount)));
      }))
      : h('p', { class: 'hint' }, 'Nothing yet. All of it joins the shared budget.'),
    h('div', { class: 'button-row' },
      button('Add expense', () => addExpense(undefined, { sourceId: source.id }), { class: 'button small', fk: `direct-expense-${source.id}`, 'aria-label': `Add an expense paid from ${source.label}` }),
      button('Add bill', () => billForm(null, { sourceId: source.id }), { class: 'button small', fk: `direct-bill-${source.id}`, 'aria-label': `Add a bill paid from ${source.label}` }),
      button('Link existing', () => linkExisting(source), { class: 'button small', fk: `direct-link-${source.id}`, 'aria-label': `Link an existing bill or expense to ${source.label}` })));
}
const openBillGaps = (state, today) => monthSummary(state, monthOf(today), today).gaps.map((b) => b.o.owner.id);

const rulesPanel = () => disclosure('rules', 'How payroll estimates work',
  h('div', { class: 'card' },
    h('p', {}, 'These are estimates for private-sector employees. Your payslip is the final word, and you can change any item. Contributions are worked out once a month and shared across that month’s paydays.'),
    ITEMS.map(([key, name]) => RULES[key].map((rule) => h('div', { class: 'rule' },
      h('h3', {}, name),
      h('p', {}, rule.summary),
      h('p', { class: 'row-sub' }, `In effect from ${formatDate(rule.from)}. Source: `, rule.sources.map(([label, url], i) => [i > 0 && '; ', h('a', { class: 'link', href: url, target: '_blank', rel: 'noopener noreferrer' }, label)]), '.')))),
    h('p', { class: 'note' }, icon('info'), `Checked against these documents on ${formatDate(VERIFIED_ON)}. Later payments use the same rules until BDGT is updated.`)));
