import { addDays, formatDate, formatMonth, timeUntil } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { activeCategories, billAlerts, unresolved } from '../core/model.js';
import { awaitingConfirmation, expenses, limitWarnings, monthSummary } from '../core/budget.js';
import { h, icon } from '../ui/dom.js';
import { addExpense } from '../ui/forms.js';
import { billForm } from '../ui/setup.js';
import { billRow, button, card, categoryMark, expenseRow, gapText, link, money, monthSwitcher } from '../ui/parts.js';

const SHOWN_ALERTS = 2; // a phone shows one, see .alerts in app.css
let showAllAlerts = false;

export function home(ctx) {
  const { state, today } = ctx;
  const summary = monthSummary(state, ctx.month, today);
  const isNew = !state.transactions.length && !state.bills.length && !state.incomeSources.length;
  return [
    h('h1', { class: 'visually-hidden', tabindex: -1 }, 'Home'),
    h('div', { class: 'home' },
      summaryCard(ctx, summary),
      h('div', { class: 'home-main' }, addCard(ctx), isNew && welcome(), limits(ctx, summary)),
      h('div', { class: 'home-side' }, alertsCard(ctx), recentCard(ctx))),
  ];
}

const welcome = () => h('p', { class: 'note welcome' }, icon('info'), h('span', {}, 'Tap a category to record your first expense. When you are ready, add your ', link('income', 'income'), ', ', link('bills', 'bills'), ' and a ', link('monthly plan', 'plan'), ' to see what is left at month-end.'));

function summaryCard(ctx, s) {
  const figure = (label, value, note, main) => h('div', { class: `figure ${main ? 'main' : ''}` }, h('p', { class: 'figure-label' }, label), h('p', { class: 'figure-value' }, money(value)), note && h('p', { class: 'figure-note' }, note));
  const isCurrent = s.when === 'current';
  const figures = isCurrent
    ? [figure('Remaining today', s.remainingToday, 'Shared budget so far, less spending and goals', true), figure('Projected month-end', s.forecast.surplus, 'After everything still to come')]
    : s.when === 'past'
      ? [figure('Left over', s.actual.remaining, `What ${formatMonth(s.month)} ended with`, true)]
      : [figure('Projected surplus', s.forecast.surplus, `Expected for ${formatMonth(s.month)}`, true)];

  const { pending: p } = s;
  // This month shows what is still to come, so actual plus "to come" adds up to the projection.
  const part = (label, actual, plan, left, route, key = route) => h('a', { class: 'part', href: `#/${route}`, fk: `part-${key}` },
    h('span', { class: 'part-label' }, label),
    h('span', { class: 'part-value' }, money(s.when === 'future' ? plan : actual)),
    h('span', { class: 'part-note' }, s.when === 'future' ? 'planned'
      : s.when === 'past' ? [`of ${formatMoney(plan)}`, h('span', { class: 'visually-hidden' }, ' planned')]
        : left ? [formatMoney(left, { plus: true }), h('span', {}, ' to come')] : 'nothing to come'));

  const coming = [
    [p.income, 'income'], [-p.direct, 'paid directly from income'], [-p.gap, 'not covered by pay'],
    [-p.bills, p.carriedOver ? `bills, ${formatMoney(p.carriedOver)} of it overdue from earlier months` : 'bills'], [-p.everyday, 'everyday plan'], [-p.goals, 'goals'],
  ].filter(([amount]) => amount !== 0);

  return card({ class: 'summary' },
    monthSwitcher(ctx),
    h('div', { class: 'figures' }, figures),
    h('div', { class: 'parts' },
      part('Net income', s.actual.net, s.planned.net, p.income, 'income'),
      part('Shared budget', s.actual.pool, s.planned.pool, p.income - p.direct, 'income', 'shared'),
      part('Spending', s.actual.spending, s.planned.spending, p.direct + p.gap + p.bills + p.everyday, 'plan'),
      part('Goals', s.actual.goals, s.planned.goals, p.goals, 'goals')),
    isCurrent && coming.length > 0 && h('p', { class: 'coming' }, 'Still to come: ', coming.map(([amount, label], i) => [i > 0 && ', ', money(amount, { plus: true }), ` ${label}`]), '.',
      p.cardPayments > 0 && ` Card payments of ${formatMoney(p.cardPayments)} are also due, for purchases already counted as spending.`),
    h('div', { class: 'summary-links' },
      isCurrent && waitingNote(ctx),
      h('a', { class: 'link flow-link', href: '#/flow', fk: 'view-flow' }, icon('flow', 'icon small'), 'View money flow')));
}

function waitingNote({ state, today, month }) {
  const waiting = awaitingConfirmation(state, today);
  if (!waiting.length) return null;
  const older = waiting.filter((o) => o.date.slice(0, 7) < month).length;
  return h('p', { class: 'waiting' }, icon('income', 'icon small'), h('span', {},
    link(`${waiting.length} ${waiting.length === 1 ? 'payment' : 'payments'} to confirm`, 'income', { fk: 'confirm-income' }),
    older > 0 && h('span', { class: 'waiting-note' }, `, ${older === waiting.length ? '' : `${older} `}from earlier and not counted here`)));
}

function alertsCard({ state, today, render }) {
  const alerts = billAlerts(state, today);
  if (!alerts.length) {
    const next = state.bills.flatMap((b) => unresolved(state, b, addDays(today, 62), 1)).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
    return card({ title: 'Bills', class: 'calm', aside: link('All bills', 'bills', { fk: 'all-bills' }) },
      h('p', { class: 'quiet-line' }, state.bills.length
        ? ['No bills need attention. ', next && `Next: ${next.owner.name}, ${formatDate(next.date)}, ${timeUntil(next.date, today)}.`]
        : 'Add your recurring bills and BDGT will remind you here before they are due.'),
      !state.bills.length && button('Add a bill', () => billForm(), { fk: 'add-bill' }));
  }
  const shown = showAllAlerts ? alerts : alerts.slice(0, SHOWN_ALERTS);
  const overdue = alerts.filter((a) => a.alert === 'overdue').length;
  return card({ title: `Bills to handle (${alerts.length})`, aside: link('All bills', 'bills', { fk: 'all-bills' }), class: `alerts ${overdue ? 'urgent' : ''}` },
    h('ul', { class: `rows ${showAllAlerts ? '' : 'short'}` }, shown.map((o) => billRow(state, o, today))),
    alerts.length > 1 && h('button', { type: 'button', class: `button wide ${alerts.length > SHOWN_ALERTS ? '' : 'phone-only'}`, fk: 'toggle-alerts', 'aria-expanded': String(showAllAlerts), onclick: () => { showAllAlerts = !showAllAlerts; render(); } },
      showAllAlerts ? 'Show fewer' : `View all ${alerts.length}${overdue ? ` (${overdue} overdue)` : ''}`));
}

const addCard = ({ state }) => card({ title: 'Add an expense', class: 'add-card' },
  h('ul', { class: 'category-grid' }, activeCategories(state).map((c) => h('li', {},
    h('button', { type: 'button', class: 'category', fk: `add-${c.id}`, onclick: () => addExpense(c.id) }, categoryMark(c), h('span', {}, c.name))))));

/** Things worth a look this month: spending limits, and bills their pay does not cover. */
function limits({ state, month, today }, summary) {
  // Bills already listed under "Bills to handle" carry the same warning there.
  const listed = new Set(billAlerts(state, today).map((o) => o.id));
  const gaps = summary.gaps.filter((b) => !listed.has(b.o.id));
  const warnings = limitWarnings(state, month).filter((l) => l.level !== 'ok');
  return warnings.length + gaps.length > 0 && h('ul', { class: 'limits' }, gaps.map((b) => h('li', { class: 'note bad' }, icon('alert'),
    h('span', {}, h('strong', {}, b.o.owner.name), `, due ${formatDate(b.o.date, { year: false })}. ${gapText(b)}. `, link('Choose what pays it', 'bills')))), warnings.map((l) => h('li', { class: `note ${l.level === 'over' ? 'bad' : 'warn'}` }, icon('alert'),
    h('span', {}, h('strong', {}, l.name), l.level === 'over' ? ` is ${formatMoney(l.spent - l.limit)} over its ` : ` has ${formatMoney(l.limit - l.spent)} left of its `, link(`${formatMoney(l.limit)} limit`, 'plan')))));
}

function recentCard({ state, today }) {
  const recent = expenses(state).slice(0, 5);
  return card({ title: 'Recent expenses', aside: link('All activity', 'activity', { fk: 'all-activity' }) },
    recent.length ? h('ul', { class: 'rows' }, recent.map((tx) => expenseRow(state, tx, today))) : h('p', { class: 'quiet-line' }, 'Expenses you record show up here.'));
}
