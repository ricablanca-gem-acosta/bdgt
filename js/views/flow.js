import { formatMonth } from '../core/dates.js';
import { formatMoney, formatShare } from '../core/money.js';
import { moneyFlow } from '../core/flow.js';
import { h, icon } from '../ui/dom.js';
import { flowDiagram } from '../ui/sankey.js';
import { billRow, button, card, disclosure, empty, expenseRow, link, money, monthSwitcher, pageHead, tag } from '../ui/parts.js';

// Each visit starts from the combined, actual picture.
const fresh = () => ({ projected: false, showSources: false, category: null });
let view = fresh();
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/flow')) view = fresh(); });

export function flow(ctx) {
  const { state, month, today, render } = ctx;
  const data = moneyFlow(state, month, today, view);
  const set = (change) => { view = { ...view, ...change }; render(); };
  const entries = data.nodes.find((n) => n.id === view.category && n.entries);

  return [
    pageHead('Money Flow'),
    card({ class: 'summary' },
      monthSwitcher(ctx),
      h('div', { class: 'flow-controls' },
        h('fieldset', { class: 'segmented' }, h('legend', { class: 'visually-hidden' }, 'Show'),
          [[false, 'Actual'], [true, 'Projected']].map(([projected, name]) => h('label', {},
            h('input', { type: 'radio', name: 'basis', checked: view.projected === projected, fk: `flow-${name.toLowerCase()}`, onchange: () => set({ projected }) }), h('span', {}, name)))),
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: view.showSources, fk: 'flow-sources', onchange: (e) => set({ showSources: e.target.checked }) }), h('span', {}, 'Show individual income sources'))),
      h('p', { class: 'hint' }, explain(data))),
    data.empty
      ? h('section', { class: 'card' }, nothing(data, () => set({ projected: true })))
      : [
        data.split.length > 0 && splitCard(data),
        card({}, figures(data), flowDiagram(data, {
          label: `Money flow for ${formatMonth(month)}, ${data.projected ? 'projected' : 'actual'}. The table after it has the same figures.`,
          selected: view.category,
          onSelect: (node) => choose(node, set),
        })),
        entries && entriesCard(ctx, entries, data, set),
        tableCard(data),
      ],
  ];
}

function explain({ projected, when, month }) {
  if (when === 'past') return `${formatMonth(month)} is over, so Actual and Projected are the same.`;
  return projected ? 'What is recorded, plus the income, bills, everyday plans and goal contributions still expected.' : 'Only what is already recorded.';
}

const nothing = ({ month, projected, when }, showProjected) => (projected || when === 'past'
  ? empty(`There is no money to show for ${formatMonth(month)}.`, link('Add income', 'income'))
  : empty(`Nothing is recorded for ${formatMonth(month)} yet.`, button('Show projected', showProjected, { class: 'button primary', fk: 'flow-show-projected' })));

function figures({ totals: t }) {
  const item = (name, amount, note) => h('div', {}, h('dt', {}, name), h('dd', {}, money(amount)), note && h('dd', { class: 'row-sub' }, note));
  return h('dl', { class: `flow-figures ${t.direct > 0 ? 'six' : ''}` },
    item('Net income', t.net),
    t.direct > 0 && item('Paid directly', t.direct),
    t.direct > 0 && item('Shared budget', t.pool),
    item('Spending', t.spending, t.gap > 0 && tag(`${formatMoney(t.gap)} not covered`, 'overdue')),
    item('Goals', t.goals, t.returned > 0 && `${formatMoney(t.contributed)} in, ${formatMoney(t.returned)} back`),
    item('Remaining', t.remaining, t.shortfall > 0 && tag('Shortfall', 'overdue')));
}

/**
 * Each income as one bar: what it adds to the shared budget, then what it pays directly. All bars
 * use one scale and start with the shared part, so both can be read at a glance. The order is
 * alphabetical, and no income is ever compared with another in words or percentages.
 */
function splitCard({ split }) {
  const widest = Math.max(...split.map((s) => s.net));
  const part = (key, name, amount, net) => h('div', {}, h('dt', {}, h('span', { class: `key block ${key}` }), name), h('dd', {}, money(amount), net > 0 && h('span', { class: 'share' }, ` · ${formatShare(amount, net)}`)));
  const bar = ({ net, shared, direct }) => {
    const pieces = [['flow-income', shared], ['flow-spending', direct]].filter(([, amount]) => amount > 0).map(([key, amount]) => {
      const piece = h('span', { class: key });
      piece.style.flexGrow = amount;
      return piece;
    });
    const node = h('div', { class: 'split-bar', 'aria-hidden': 'true' }, pieces);
    node.style.width = `${(net / widest) * 100}%`;
    return node;
  };
  return card({ title: 'Where each income goes' },
    h('ul', { class: 'splits' }, split.map((s) => h('li', {},
      h('div', { class: 'split-head' }, h('h3', {}, s.name), h('p', {}, money(s.net, { class: 'strong' }), ' take-home')),
      s.net > 0 && bar(s),
      h('dl', { class: 'split-parts' }, part('flow-income', 'Shared budget', s.shared, s.net), part('flow-spending', 'Direct expenses', s.direct, s.net)),
      s.short > 0 && h('p', { class: 'row-sub gap' }, icon('alert', 'icon small'), h('span', {}, `${formatMoney(s.short)} more is meant to be paid directly, but this pay does not cover it.`)),
      s.items.length > 0 && disclosure(`split-${s.id}`, `What it pays directly (${s.items.length})`,
        h('dl', { class: 'ledger' }, s.items.map((item) => h('div', {}, h('dt', {}, item.name), h('dd', {}, money(item.amount))))))))),
    h('p', { class: 'hint' }, 'Percentages are of each income’s own take-home pay. All bars use the same scale.'));
}

function choose(node, set) {
  const closing = view.category === node.id;
  set({ category: closing ? null : node.id });
  if (closing) return;
  const panel = document.getElementById('flow-entries');
  panel?.querySelector('h2').focus({ preventScroll: true });
  // The diagram is drawn just after the page is rebuilt, so wait for it before scrolling.
  requestAnimationFrame(() => requestAnimationFrame(() => panel?.scrollIntoView({ block: 'nearest' })));
}

/** The entries behind one category, with the same rows used in Activity and Bills. */
function entriesCard({ state, today }, node, { projected }, set) {
  const close = () => { set({ category: null }); document.querySelector(`[data-fk="${CSS.escape(`flow-${node.id}`)}"]`)?.focus(); };
  return h('section', { class: 'card', id: 'flow-entries' },
    h('div', { class: 'card-head' }, h('h2', { tabindex: -1 }, node.name), button('Close', close, { class: 'button small', fk: 'flow-close' })),
    h('p', {}, money(node.amount, { class: 'strong' }), node.share && ` · ${node.share}`),
    node.due.length > 0 && [h('h3', {}, 'Bills still due'), h('ul', { class: 'rows' }, node.due.map((o) => billRow(state, o, today)))],
    node.entries.length > 0 && [node.due.length > 0 && h('h3', {}, 'Recorded'), h('ul', { class: 'rows' }, node.entries.map((tx) => expenseRow(state, tx, today)))],
    projected && node.planned > 0 && h('p', { class: 'note' }, icon('plan'), h('span', {}, `${formatMoney(node.planned)} of the everyday plan is not spent yet. `, link('Change the plan', 'plan'))));
}

/** The diagram as a table, built from the same nodes and links. */
function tableCard(data) {
  const of = (...roles) => data.nodes.filter((n) => roles.includes(n.role));
  const row = (name, amount, share, kind = '') => h('tr', { class: kind }, h('th', { scope: 'row' }, name), h('td', {}, h('div', { class: 'amount-share' }, money(amount), share && h('span', { class: 'share' }, share))));
  const group = (title, rows) => rows.length > 0 && h('tbody', {}, h('tr', { class: 'group-row' }, h('th', { scope: 'rowgroup', colspan: 2 }, title)), rows);
  const withDetails = (n) => [row(n.name, n.amount, n.share), ...n.details.map((d) => row(d.name, d.amount, d.share, 'sub'))];
  const { totals: t } = data;
  return card({ title: 'The same figures as a table' },
    h('table', { class: 'data compact flow-table' },
      h('caption', { class: 'visually-hidden' }, `Money flow for ${formatMonth(data.month)}, ${data.projected ? 'projected' : 'actual'}`),
      h('thead', {}, h('tr', {}, ['Item', 'Amount and share'].map((name) => h('th', { scope: 'col' }, name)))),
      group('Income', of('income').flatMap(withDetails)),
      group('Payroll deductions', [...of('deduction').map((n) => row(n.name, n.amount, n.share)), ...(t.deductions > 0 ? [row('Total deductions', t.deductions, '', 'sum')] : [])]),
      group('Paid directly from income', [
        ...data.links.filter((l) => l.role === 'direct').map((l) => row(l.name, l.amount, l.share)),
        ...(t.direct > 0 ? [row('Total paid directly', t.direct, '', 'sum')] : []),
      ]),
      group('Shared budget', [row('Take-home pay', t.net, ''), ...(t.direct > 0 ? [row('Paid directly', 0 - t.direct, ''), row('Entering the shared budget', t.pool, of('pool')[0].share, 'sum')] : []), ...of('returned').map((n) => row(n.name, n.amount, n.share))]),
      group('Spending', [...of('category', 'gap').flatMap(withDetails), ...(t.spending > 0 ? [row('Total spending', t.spending, '', 'sum')] : [])]),
      group('Goals', of('goal').flatMap(withDetails)),
      group(t.shortfall ? 'Shortfall' : 'Remaining', [row('Remaining', t.remaining, t.shortfall ? '' : of('remaining')[0]?.share ?? '', 'sum'), ...of('shortfall').map((n) => row('Gap to cover', n.amount, n.share))])),
    data.mixed && h('p', { class: 'hint' }, 'Some income was recorded as take-home pay. It counts as it is, because its deductions are not known.'),
    h('p', { class: 'hint' }, 'Transfers, balance corrections and credit card payments are left out, because they only move money that is already counted.'));
}
