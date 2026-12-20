// Pieces shared by several views.

import { addMonths, formatDate, formatDay, formatMonth, monthOf, timeUntil } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { ACCOUNT_TYPES, STATUS_LABELS, accountName, activeAccounts, billStatus, byId, categoryName, labelOf } from '../core/model.js';
import { h, hasIcon, icon, select } from './dom.js';
import { EVERY, coverageOf, isDirect, ruleName } from '../core/funding.js';
import { changeOne, editExpense, editPayment, markPaid } from './forms.js';

export const button = (label, onclick, props = {}) => h('button', { type: 'button', class: 'button', onclick, ...props }, label);
export const iconButton = (name, label, onclick, props = {}) => h('button', { type: 'button', class: 'button icon-only', 'aria-label': label, title: label, onclick, ...props }, icon(name));
export const link = (label, route, props = {}) => h('a', { href: `#/${route}`, class: 'link', ...props }, label);

export const money = (centavos, { class: className = '', ...options } = {}) =>
  h('span', { class: `money ${centavos < 0 ? 'negative' : ''} ${className}` }, formatMoney(centavos, options));

export function card({ title, aside, class: className = '', level = 2 }, ...children) {
  return h('section', { class: `card ${className}` },
    title && h('div', { class: 'card-head' }, h(`h${level}`, {}, title), aside), children);
}
export const pageHead = (title, ...actions) => h('div', { class: 'page-head' }, h('h1', { tabindex: -1 }, title), actions.length > 0 && h('div', { class: 'page-actions' }, actions));
export const empty = (message, ...actions) => h('div', { class: 'empty' }, h('p', {}, message), actions);
export const disclosure = (key, label, ...children) => h('details', { class: 'disclosure', fk: `details-${key}` }, h('summary', { fk: `summary-${key}` }, label), children);

const STATUS_ICONS = { overdue: 'alert', today: 'clock', soon: 'clock', upcoming: 'plan', paid: 'check', skipped: 'skip' };
export const statusChip = (status, label = STATUS_LABELS[status]) => h('span', { class: `chip ${status}` }, icon(STATUS_ICONS[status] ?? 'info', 'icon small'), label);
export const tag = (label, kind = '') => h('span', { class: `chip ${kind}` }, label);

export function monthSwitcher(ctx) {
  const current = monthOf(ctx.today);
  const go = (month) => ctx.setMonth(month);
  return h('div', { class: 'month-switcher', role: 'group', 'aria-label': 'Month' },
    iconButton('prev', 'Previous month', () => go(addMonths(ctx.month, -1)), { fk: 'month-prev' }),
    h('p', { class: 'month-name', 'aria-live': 'polite' }, formatMonth(ctx.month)),
    iconButton('next', 'Next month', () => go(addMonths(ctx.month, 1)), { fk: 'month-next' }),
    ctx.month !== current && button('This month', () => go(current), { class: 'button quiet', fk: 'month-now' }));
}

// Category colours borrow the hues of Philippine banknotes, ₱20 to ₱1,000.
const NOTE_COLOURS = ['orange', 'green', 'blue', 'violet', 'yellow', 'red', 'teal', 'grey'];
const STARTER_COLOURS = { cat_food: 'orange', cat_groceries: 'green', cat_transport: 'blue', cat_shopping: 'violet', cat_utilities: 'yellow', cat_health: 'red', cat_leisure: 'teal', cat_other: 'grey' };
export function categoryMark(category) {
  const hash = [...category.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);
  const colour = STARTER_COLOURS[category.id] ?? NOTE_COLOURS[hash % NOTE_COLOURS.length];
  return h('span', { class: `mark note-${colour}`, 'aria-hidden': 'true' }, hasIcon(category.id) ? icon(category.id) : [...category.name][0].toUpperCase());
}

export function expenseRow(state, tx, today) {
  const category = byId(state.categories, tx.categoryId);
  const title = tx.description || category.name;
  const details = [formatDay(tx.date, today), tx.description && category.name, tx.accountId && accountName(state, tx.accountId)].filter(Boolean).join(' · ');
  return h('li', {}, h('button', { type: 'button', class: 'row', fk: `tx-${tx.id}`, onclick: () => editExpense(tx) },
    categoryMark(category),
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title, tx.occurrenceId && [' ', tag('Bill')], isDirect(tx) && [' ', tag('From income')]), h('span', { class: 'row-sub' }, details)),
    money(tx.amount)));
}

/** What a bill's pay does not cover, and why. Never says whose pay it is. */
export function gapText({ gap, payday, missed }) {
  if (payday) return `${formatMoney(gap)} is not covered by the ${formatDate(payday.tx?.date ?? payday.date, { year: false })} payment`;
  return missed ? `The payment for this has passed, so ${formatMoney(gap)} is not covered` : `No payment to take this from, so ${formatMoney(gap)} is not covered`;
}
/** How a bill is usually paid, or an empty string for the shared budget. */
export function fundingText(state, { funding }) {
  if (!funding) return '';
  const rule = ruleName(byId(state.incomeSources, funding.sourceId), funding.rule);
  return funding.rule === EVERY ? 'Paid from income' : `Paid from income: ${rule[0].toLowerCase()}${rule.slice(1)}`;
}

/** One due bill with its status, timing and the action that settles it. */
export function billRow(state, o, today, extra = []) {
  const status = billStatus(o, today);
  const open = o.status === 'pending';
  const cover = coverageOf(state, o, today);
  const short = cover?.gap > 0;
  const when = open ? `${formatDate(o.date, { year: o.date.slice(0, 4) !== today.slice(0, 4) })}, ${timeUntil(o.date, today)}`
    : o.tx ? `Paid ${formatDate(o.tx.date)}` : `Was due ${formatDate(o.date)}`;
  return h('li', { class: 'bill-row' },
    h('div', { class: 'bill-main' },
      h('p', { class: 'row-title' }, o.owner.name, o.owner.kind === 'card' && [' ', tag('Card payment')], (cover || o.tx?.receiptId) && [' ', tag('From income')]),
      h('p', { class: 'row-sub' }, statusChip(status), h('span', {}, when)),
      short && h('p', { class: 'row-sub gap' }, icon('alert', 'icon small'), h('span', {}, gapText(cover))),
      !short && cover?.payday?.date > o.date && h('p', { class: 'row-sub' }, `Waits for the ${formatDate(cover.payday.date, { year: false })} payment`)),
    h('div', { class: 'bill-side' },
      h('p', { class: 'bill-amount' }, open && o.segment.variable && h('span', { class: 'about' }, 'about '), money(o.tx ? o.tx.amount : o.amount)),
      h('div', { class: 'bill-actions' },
        open && button('Mark paid', () => markPaid(o), { class: 'button primary small', fk: `pay-${o.id}`, 'aria-label': `Mark ${o.owner.name}, due ${formatDate(o.date)}, as paid` }),
        o.tx && button('Edit', () => editPayment(o.tx), { class: 'button small', fk: `edit-${o.id}`, 'aria-label': `Edit payment for ${o.owner.name}` }),
        short && !extra?.length && button('Change', () => changeOne(o), { class: 'button small', fk: `change-${o.id}`, 'aria-label': `Change what pays ${o.owner.name}, due ${formatDate(o.date)}` }),
        extra)));
}

export function accountSelect(state, name, value, { none = 'Unspecified', exclude = null } = {}) {
  const options = activeAccounts(state).filter((a) => a.id !== exclude).map((a) => [a.id, a.name]);
  const chosen = value && byId(state.accounts, value);
  if (chosen?.archived && value !== exclude) options.push([chosen.id, `${chosen.name} (archived)`]);
  return select(name, [...(none === null ? [] : [['', none]]), ...options], value ?? '');
}
export function categorySelect(state, name, value) {
  const options = state.categories.filter((c) => !c.archived || c.id === value).map((c) => [c.id, c.archived ? `${c.name} (archived)` : c.name]);
  return select(name, options, value);
}
export const accountType = (account) => (account.type === 'custom' && account.customType ? account.customType : labelOf(ACCOUNT_TYPES, account.type));
export { categoryName };
