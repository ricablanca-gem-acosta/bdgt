import { formatDate, formatMonth, monthOf } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { GOAL_STATUSES, PRIORITIES, accountName, labelOf } from '../core/model.js';
import { goalHistory, goalStatus } from '../core/budget.js';
import { h, icon } from '../ui/dom.js';
import { goalEntryForm, goalEntryLabel } from '../ui/forms.js';
import { goalForm } from '../ui/setup.js';
import { button, disclosure, empty, money, pageHead, tag } from '../ui/parts.js';

export function goals(ctx) {
  const { state } = ctx;
  const sorted = [...state.goals].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));
  const open = sorted.filter((g) => g.status !== 'completed');
  const done = sorted.filter((g) => g.status === 'completed');
  return [
    pageHead('Goals', button('Add goal', () => goalForm(), { class: 'button primary', fk: 'add-goal' })),
    open.length > 0 && h('ul', { class: 'card-grid wide' }, open.map((g) => goalCard(ctx, g))),
    !state.goals.length && empty('Save toward something. Set a target and a monthly amount, and BDGT will set that money aside in your forecast.'),
    done.length > 0 && disclosure('completed-goals', `Completed goals (${done.length})`, h('ul', { class: 'card-grid wide' }, done.map((g) => goalCard(ctx, g)))),
  ];
}

function goalCard({ state, today }, goal) {
  const s = goalStatus(state, goal, today);
  const percent = Math.floor(s.progress * 100);
  const entries = state.transactions.filter((tx) => tx.kind === 'goal' && tx.goalId === goal.id).sort((a, b) => (a.date < b.date ? 1 : -1));
  const fact = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
  const bar = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent, 'aria-label': `${goal.name} progress` }, h('span'));
  bar.firstChild.style.width = `${s.progress * 100}%`;

  return h('li', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, goal.name), h('span', { class: 'tags' }, goal.status !== 'active' && tag(labelOf(GOAL_STATUSES, goal.status)), tag(`${labelOf(PRIORITIES, goal.priority)} priority`))),
    h('p', { class: 'figure-value small' }, money(s.saved), h('span', { class: 'of' }, ` of ${formatMoney(goal.target)}`)),
    bar,
    h('p', { class: 'row-sub' }, s.reached ? `${percent}%. Target reached.` : `${percent}%. ${formatMoney(s.remaining)} to go.`),
    h('dl', { class: 'facts' },
      fact('Planned each month', goal.monthly ? `${formatMoney(goal.monthly)}${goal.start && goal.start > monthOf(today) ? ` from ${formatMonth(goal.start, { short: true })}` : ''}` : 'None'),
      fact('Estimated completion', s.completion ? formatMonth(s.completion) : s.completionNote),
      goal.targetDate && fact('Target date', formatDate(goal.targetDate)),
      s.needed !== null && fact('Needed each month', formatMoney(s.needed)),
      goal.accountId && fact('Linked account', accountName(state, goal.accountId))),
    s.deadline === 'past' && h('p', { class: 'note warn' }, icon('alert'), `The target date has passed with ${formatMoney(s.remaining)} still to save. Edit the goal to set a new date.`),
    s.deadline === 'ahead' && goal.status === 'active' && goal.monthly < s.needed && h('p', { class: 'note warn' }, icon('alert'), `The planned ${formatMoney(goal.monthly)} a month will miss the target date.`),
    goal.notes && h('p', { class: 'row-sub' }, goal.notes),
    h('div', { class: 'button-row' },
      button('Add money', () => goalEntryForm(goal), { class: 'button primary small', fk: `add-${goal.id}`, 'aria-label': `Add money to ${goal.name}` }),
      s.saved > 0 && button('Withdraw', () => goalEntryForm(goal, null, 'withdrawal'), { class: 'button small', fk: `withdraw-${goal.id}`, 'aria-label': `Withdraw from ${goal.name}` }),
      button('Edit', () => goalForm(goal), { class: 'button small', fk: `edit-${goal.id}`, 'aria-label': `Edit ${goal.name}` })),
    entries.length > 0 && disclosure(`history-${goal.id}`, 'Contributions by month',
      goalHistory(state, goal).map((m) => h('div', { class: 'history' },
        h('p', { class: 'history-head' }, h('strong', {}, formatMonth(m.month)), money(m.net, { plus: true })),
        h('ul', { class: 'rows' }, entries.filter((tx) => monthOf(tx.date) === m.month).map((tx) => h('li', {},
          h('button', { type: 'button', class: 'row', fk: `tx-${tx.id}`, onclick: () => goalEntryForm(goal, tx) },
            h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, goalEntryLabel(tx.type)), h('span', { class: 'row-sub' }, [formatDate(tx.date), tx.notes].filter(Boolean).join(' · '))),
            money(tx.type === 'withdrawal' ? -tx.amount : tx.amount, { plus: true })))))))));
}
