import { formatMonth } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { UNPLANNED } from '../core/model.js';
import { limitWarnings, monthSummary, planChanges, planFor } from '../core/budget.js';
import { h, icon } from '../ui/dom.js';
import { planForm } from '../ui/setup.js';
import { card, link, money, monthSwitcher, pageHead, tag } from '../ui/parts.js';

export function plan(ctx) {
  const { state, month, today } = ctx;
  const s = monthSummary(state, month, today);
  const limits = new Map(limitWarnings(state, month).map((l) => [l.id, l]));
  const byPlan = new Map(s.everyday.map((r) => [r.id, r]));
  const rows = [...state.categories.filter((c) => !c.archived || byPlan.has(c.id)), { id: UNPLANNED, name: 'Everything else' }];
  const { forecast: f } = s;
  const line = (label, value, route, kind = '') => h('div', { class: kind }, h('dt', {}, route ? link(label, route) : label), h('dd', {}, money(value)));

  return [
    pageHead('Monthly plan'),
    card({ class: 'summary' },
      monthSwitcher(ctx),
      h('dl', { class: 'ledger' },
        line('Net income', f.net, 'income'),
        f.direct > 0 && line('Direct expenses', 0 - f.direct, 'income'),
        f.direct > 0 && line('Shared budget', f.pool, null, 'sum'),
        line('Bills', 0 - f.bills, 'bills'),
        line('Everyday spending', 0 - f.everyday),
        line('Goal contributions', 0 - f.goals, 'goals'),
        f.gap > 0 && line('Not covered by pay', 0 - f.gap, 'bills'),
        line(s.when === 'past' ? 'Left over' : 'Projected month-end', f.surplus, null, 'sum')),
      h('p', { class: 'hint' }, s.when === 'past' ? 'A finished month shows what actually happened.' : 'Each item counts once: the real amount when it is recorded, the estimate until then.')),
    card({ title: 'Everyday spending' },
      h('p', { class: 'hint' }, 'Choose a category to set its plan. If you prefer one number for everything, set only “Everything else”. Bills are forecast on their own, so leave them out.'),
      h('ul', { class: 'rows' }, rows.map((c) => planRow(state, month, c, byPlan.get(c.id), limits.get(c.id))))),
  ];
}

function planRow(state, month, category, row, limit) {
  const { planned, overridden, from } = planFor(state, category.id, month);
  const next = planChanges(state, category.id, month)[0];
  const used = planned && row ? Math.min(1, row.actual / planned) : 0;
  const bar = h('span', { class: `progress thin ${row?.over ? 'over' : ''}`, 'aria-hidden': 'true' }, h('span'));
  bar.firstChild.style.width = `${used * 100}%`;
  const status = !row || planned === null
    ? (row?.actual ? `${formatMoney(row.actual)} spent, no plan` : 'No plan')
    : row.over ? `${formatMoney(row.actual)} spent, ${formatMoney(row.over)} over plan` : `${formatMoney(row.actual)} spent, ${formatMoney(row.left)} left`;
  return h('li', {}, h('button', { type: 'button', class: 'row plan-row', fk: `plan-${category.id}`, onclick: () => planForm(category.id, month) },
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, category.name, overridden ? tag(`${formatMonth(month, { short: true })} only`) : from === month && tag(`New from ${formatMonth(month, { short: true })}`)),
      planned !== null && bar,
      h('span', { class: 'row-sub' }, status),
      next && h('span', { class: 'row-sub' }, next.planned === null ? `No plan from ${formatMonth(next.month)}` : `${formatMoney(next.planned)} from ${formatMonth(next.month)}`),
      limit && h('span', { class: `row-sub limit ${limit.level}` }, limit.level !== 'ok' && icon('alert', 'icon small'),
        limit.level === 'over' ? `Over the ${formatMoney(limit.limit)} limit: ${formatMoney(limit.spent)} with bills` : `${formatMoney(limit.spent)} of the ${formatMoney(limit.limit)} limit used`)),
    h('span', { class: 'plan-amount' }, planned === null ? h('span', { class: 'link' }, 'Set') : money(planned))));
}
