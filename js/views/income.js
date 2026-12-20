import { formatDate, formatMonth, monthOf } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { INCOME_TYPES, accountName, estimateIncome, inMonth, incomeInMonth, labelOf, nextOccurrences } from '../core/model.js';
import { awaitingConfirmation, monthSummary } from '../core/budget.js';
import { isPaused } from '../core/actions.js';
import { describeSchedule } from '../core/schedule.js';
import { ITEMS, RULES, VERIFIED_ON } from '../core/payroll.js';
import { h, icon } from '../ui/dom.js';
import { changeOne, confirmReceipt, editReceipt, setSkipped } from '../ui/forms.js';
import { breakdown, incomeForm } from '../ui/setup.js';
import { button, card, disclosure, empty, money, monthSwitcher, pageHead, statusChip, tag } from '../ui/parts.js';

export function income(ctx) {
  const { state, today, month } = ctx;
  const s = monthSummary(state, month, today);
  const byLabel = (a, b) => a.label.localeCompare(b.label);
  const sources = state.incomeSources.filter((x) => !x.archived).sort(byLabel);
  const late = awaitingConfirmation(state, today).filter((o) => monthOf(o.date) < month && month === monthOf(today));
  const expected = [...late, ...incomeInMonth(state, month).filter((o) => o.status !== 'done')];
  const receipts = inMonth(state, month).filter((tx) => tx.kind === 'income').sort((a, b) => (a.date < b.date ? 1 : -1));

  return [
    pageHead('Income', button('Add income', () => incomeForm(), { class: 'button primary', fk: 'add-income' })),
    card({ class: 'summary' }, monthSwitcher(ctx), flow(s)),
    expected.length > 0 && card({ title: 'Expected payments' }, h('ul', { class: 'rows' }, expected.map((o) => expectedRow(o, today)))),
    receipts.length > 0 && card({ title: `Received in ${formatMonth(month)}` }, h('ul', { class: 'rows' }, receipts.map((tx) => receiptRow(state, tx)))),
    h('h2', { class: 'section-title' }, 'Income sources'),
    sources.length ? h('ul', { class: 'card-grid wide' }, sources.map((x) => sourceCard(ctx, x))) : empty('Add a salary, allowance or any other income. BDGT forecasts each payday and adds it to the household total once you confirm it arrived.'),
    rulesPanel(),
  ];
}

/** Gross → deductions → shared net → commitments → what is left. */
function flow(s) {
  const row = (label, key, { sign = 1, kind = '', note } = {}) => h('tr', { class: kind },
    h('th', { scope: 'row' }, label, note && h('span', { class: 'row-sub' }, note)),
    [s.planned, s.actual].map((side) => h('td', {}, money(side[key] === 0 ? 0 : sign * side[key]))));
  const mixed = s.planned.netOnly > 0 || s.actual.netOnly > 0;
  return h('table', { class: 'flow' },
    h('caption', { class: 'visually-hidden' }, `Household income and budget for ${formatMonth(s.month)}`),
    h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'Planned'), h('th', { scope: 'col' }, 'Actual'))),
    h('tbody', {},
      row('Combined gross income', 'gross', { note: mixed ? 'where gross is known' : null }),
      row('Deductions', 'deductions', { sign: -1 }),
      mixed && row('Income entered as take-home', 'netOnly'),
      row('Shared net income', 'net', { kind: 'sum' }),
      row('Bills', 'bills', { sign: -1 }),
      row('Everyday expenses', 'everyday', { sign: -1 }),
      row('Goal contributions', 'goals', { sign: -1 }),
      row('Remaining budget', 'remaining', { kind: 'sum total' })));
}

function expectedRow(o, today) {
  const e = estimateIncome(o);
  const late = o.date <= today && o.status === 'pending';
  return h('li', { class: 'bill-row' },
    h('div', { class: 'bill-main' },
      h('p', { class: 'row-title' }, o.owner.label),
      h('p', { class: 'row-sub' },
        o.status === 'skipped' ? statusChip('skipped') : late ? statusChip('today', 'Confirm receipt') : statusChip('upcoming', 'Expected'),
        h('span', {}, formatDate(o.date)))),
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

const receiptRow = (state, tx) => h('li', {}, h('button', { type: 'button', class: 'row', fk: `tx-${tx.id}`, onclick: () => editReceipt(tx) },
  h('span', { class: 'row-main' },
    h('span', { class: 'row-title' }, tx.label),
    h('span', { class: 'row-sub' }, [formatDate(tx.date), tx.gross === null ? 'Take-home only' : `${formatMoney(tx.gross)} gross, ${formatMoney(tx.gross - tx.net)} deducted`, tx.accountId && accountName(state, tx.accountId)].filter(Boolean).join(' · '))),
  money(tx.net)));

function sourceCard({ state, today }, source) {
  const next = nextOccurrences(state, source, today)[0];
  const segment = next?.segment ?? source.segments.at(-1);
  const shown = next ?? { date: segment.schedule.start, original: segment.schedule.start };
  const type = source.type === 'custom' && source.customType ? source.customType : labelOf(INCOME_TYPES, source.type);
  return h('li', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, source.label), h('span', { class: 'tags' }, isPaused(source) && tag('Paused'), tag(type))),
    h('p', { class: 'row-sub' }, describeSchedule(segment.schedule)),
    breakdown({ ...segment, amount: next?.amount ?? segment.amount }, shown.date, next ? `Estimate for ${formatDate(next.date)}` : null, shown.original),
    source.notes && h('p', { class: 'row-sub' }, source.notes),
    h('div', { class: 'button-row' }, button('Edit', () => incomeForm(source), { class: 'button small', fk: `edit-${source.id}`, 'aria-label': `Edit ${source.label}` })));
}

const rulesPanel = () => disclosure('rules', 'How payroll estimates work',
  h('div', { class: 'card' },
    h('p', {}, 'These are estimates for private-sector employees. Your payslip is the final word, and you can change any item. Contributions are worked out once a month and shared across that month’s paydays.'),
    ITEMS.map(([key, name]) => RULES[key].map((rule) => h('div', { class: 'rule' },
      h('h3', {}, name),
      h('p', {}, rule.summary),
      h('p', { class: 'row-sub' }, `In effect from ${formatDate(rule.from)}. Source: `, rule.sources.map(([label, url], i) => [i > 0 && '; ', h('a', { class: 'link', href: url, target: '_blank', rel: 'noopener noreferrer' }, label)]), '.')))),
    h('p', { class: 'note' }, icon('info'), `Checked against these documents on ${formatDate(VERIFIED_ON)}. Later payments use the same rules until BDGT is updated.`)));
