import { formatMonth, monthOf } from '../core/dates.js';
import { formatMoney, sum } from '../core/money.js';
import { expenses } from '../core/budget.js';
import { dateInput, field, h, icon, select } from '../ui/dom.js';
import { addExpense } from '../ui/forms.js';
import { button, card, empty, expenseRow, money, pageHead } from '../ui/parts.js';

const PAGE = 100;
const none = () => ({ text: '', from: '', to: '', categoryId: '', accountId: '' });
let filters = none();
let shown = PAGE;

export function activity(ctx) {
  const { state } = ctx;
  const results = h('div', { class: 'stack' });
  const update = (key) => (event) => { filters[key] = event.target.value; shown = PAGE; draw(); };
  const draw = () => results.replaceChildren(...list(ctx, () => { shown += PAGE; draw(); }));

  const search = h('input', { type: 'search', name: 'search', value: filters.text, placeholder: 'Description or category', fk: 'search', oninput: update('text') });
  const categories = [['', 'All categories'], ...state.categories.map((c) => [c.id, c.archived ? `${c.name} (archived)` : c.name])];
  const accounts = [['', 'All accounts'], ['none', 'Unspecified'], ...state.accounts.map((a) => [a.id, a.archived ? `${a.name} (archived)` : a.name])];
  draw();
  return [
    pageHead('Activity', button('Add expense', () => addExpense(), { class: 'button primary', fk: 'add-expense' })),
    h('form', { class: 'card filters', role: 'search', onsubmit: (e) => e.preventDefault() },
      field('Search', search, { class: 'grow' }),
      field('Category', select('category', categories, filters.categoryId, { onchange: update('categoryId'), fk: 'filter-category' })),
      field('Account', select('account', accounts, filters.accountId, { onchange: update('accountId'), fk: 'filter-account' })),
      field('From', dateInput('from', filters.from, { oninput: update('from'), fk: 'filter-from' })),
      field('To', dateInput('to', filters.to, { oninput: update('to'), fk: 'filter-to' })),
      button('Clear', () => { filters = none(); shown = PAGE; ctx.render(); }, { class: 'button', fk: 'filter-clear' })),
    results,
  ];
}

function list({ state, today }, more) {
  if (filters.from && filters.to && filters.from > filters.to) return [h('p', { class: 'note warn' }, icon('alert'), 'The From date is after the To date.')];
  const found = expenses(state, filters);
  if (!found.length) {
    const filtering = Object.values(filters).some(Boolean);
    return [empty(filtering ? 'No expenses match these filters.' : 'No expenses yet. Add your first one and it will appear here.')];
  }
  const months = groupByMonth(found);
  const visible = new Set(found.slice(0, shown));
  return [
    h('p', { class: 'result-count', role: 'status' }, `${found.length} ${found.length === 1 ? 'expense' : 'expenses'}, ${formatMoney(sum(found, (t) => t.amount))} in total`),
    ...[...months].filter(([, txs]) => txs.some((tx) => visible.has(tx))).map(([month, txs]) => card({ title: formatMonth(month), aside: money(sum(txs, (t) => t.amount), { class: 'strong' }) },
      h('ul', { class: 'rows' }, txs.filter((tx) => visible.has(tx)).map((tx) => expenseRow(state, tx, today))))),
    found.length > shown && button(`Show more (${found.length - shown} left)`, more, { class: 'button wide' }),
  ].filter(Boolean);
}

function groupByMonth(list) {
  const months = new Map();
  for (const tx of list) {
    const month = monthOf(tx.date);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(tx);
  }
  return months;
}
