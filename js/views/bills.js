import { formatDate, formatMonth, monthOf } from '../core/dates.js';
import { accountName, billAlerts, billsInMonth, categoryName, isCardBill, nextOccurrences } from '../core/model.js';
import { isPaused } from '../core/actions.js';
import { describeSchedule } from '../core/schedule.js';
import { h } from '../ui/dom.js';
import { changeOne, setSkipped } from '../ui/forms.js';
import { billForm } from '../ui/setup.js';
import { billRow, button, card, disclosure, empty, fundingText, money, monthSwitcher, pageHead, tag } from '../ui/parts.js';

export function bills(ctx) {
  const { state, today, month } = ctx;
  const alerts = billAlerts(state, today);
  const inAlerts = new Set(alerts.map((o) => o.id));
  const scheduled = billsInMonth(state, month).filter((o) => !inAlerts.has(o.id)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const sorted = [...state.bills].sort((a, b) => a.name.localeCompare(b.name));
  const active = sorted.filter((b) => !b.archived);
  const archived = sorted.filter((b) => b.archived);
  const actions = (o) => {
    const label = `${o.owner.name}, due ${formatDate(o.date)}`;
    if (o.status === 'skipped') return button('Undo skip', () => setSkipped(o, false), { class: 'button small', fk: `unskip-${o.id}`, 'aria-label': `Undo skip for ${label}` });
    if (o.status === 'done') return null;
    return [
      button('Change', () => changeOne(o), { class: 'button small', fk: `change-${o.id}`, 'aria-label': `Change ${label}` }),
      button('Skip', () => setSkipped(o, true), { class: 'button small', fk: `skip-${o.id}`, 'aria-label': `Skip ${label}` }),
    ];
  };

  return [
    pageHead('Bills', button('Add bill', () => billForm(), { class: 'button primary', fk: 'add-bill' })),
    alerts.length > 0 && card({ title: `Needs attention (${alerts.length})`, class: 'urgent' }, h('ul', { class: 'rows' }, alerts.map((o) => billRow(state, o, today, actions(o))))),
    state.bills.length > 0 && card({},
      monthSwitcher(ctx),
      scheduled.length
        ? h('ul', { class: 'rows' }, scheduled.map((o) => billRow(state, o, today, actions(o))))
        : h('p', { class: 'quiet-line' }, month === monthOf(today) && alerts.length ? 'Everything else this month is settled.' : `No ${alerts.length ? 'other ' : ''}bills are due in ${formatMonth(month)}.`)),
    active.length > 0 && h('h2', { class: 'section-title' }, 'All bills'),
    active.length > 0 && h('ul', { class: 'card-grid' }, active.map((b) => billCard(ctx, b))),
    !state.bills.length && empty('Add rent, utilities, subscriptions and anything else that repeats. BDGT shows a reminder here and on Home before each one is due. It cannot alert you while it is closed.'),
    archived.length > 0 && disclosure('archived-bills', `Archived bills (${archived.length})`, h('ul', { class: 'card-grid' }, archived.map((b) => billCard(ctx, b)))),
  ];
}

function billCard({ state, today }, bill) {
  const next = nextOccurrences(state, bill, today)[0];
  const segment = next?.segment ?? bill.segments.at(-1);
  const reminder = bill.reminderDays === 0 ? 'Reminds you on the day' : `Reminds you ${bill.reminderDays} ${bill.reminderDays === 1 ? 'day' : 'days'} before`;
  return h('li', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, bill.name), h('span', { class: 'tags' }, !bill.archived && isPaused(bill) && tag('Paused'), tag(isCardBill(bill) ? 'Card payment' : categoryName(state, bill.categoryId)))),
    h('p', { class: 'figure-value small' }, segment.variable && h('span', { class: 'of' }, 'about '), money(segment.amount)),
    h('p', { class: 'row-sub' }, describeSchedule(segment.schedule)),
    segment.funding && h('p', { class: 'row-sub' }, `${fundingText(state, segment)}.`),
    h('p', { class: 'row-sub' }, next ? `Next: ${formatDate(next.date)}. ${reminder}.` : isPaused(bill) ? 'No reminders while this is paused.' : 'Nothing left to pay.'),
    bill.accountId && h('p', { class: 'row-sub' }, `Usually paid from ${accountName(state, bill.accountId)}`),
    bill.notes && h('p', { class: 'row-sub' }, bill.notes),
    h('div', { class: 'button-row' }, button('Edit', () => billForm(bill), { class: 'button small', fk: `edit-${bill.id}`, 'aria-label': `Edit ${bill.name}` })));
}
