// Entry forms for money moving: expenses, bill payments, income receipts, transfers and goals.

import * as act from '../core/actions.js';
import { formatDate } from '../core/dates.js';
import { formatMoney, sum } from '../core/money.js';
import {
  accountBalance, accountName, activeCategories, byId, categoryName, estimateIncome, findOccurrence, isCardBill,
} from '../core/model.js';
import { goalStatus } from '../core/budget.js';
import { app, commit } from './context.js';
import { checkbox, confirmAction, dateInput, field, h, icon, moneyInput, notesInput, openForm, radios, readMoney, select, textInput } from './dom.js';
import { accountSelect, categorySelect } from './parts.js';

const AMOUNT_ERROR = 'Enter an amount greater than zero, such as 125.50.';
const amountField = (centavos, label = 'Amount') => field(label, moneyInput('amount', centavos, { 'data-first': true, enterkeyhint: 'done' }), { class: 'amount-field' });
const readAmount = (form) => readMoney(form.elements.amount, AMOUNT_ERROR, { min: 1 });
const dateField = (value, label = 'Date') => field(label, dateInput('date', value, { max: app.today, required: true }));

// --------------------------------------------------------------- expenses

const expenseBody = (tx) => [
  amountField(tx.amount),
  h('div', { class: 'two' }, field('Category', categorySelect(app.store.state, 'category', tx.categoryId)), dateField(tx.date)),
  h('div', { class: 'two' },
    field('Paid from (optional)', accountSelect(app.store.state, 'account', tx.accountId)),
    field('Description (optional)', textInput('description', tx.description))),
];
const readExpense = (form) => ({
  amount: readAmount(form),
  categoryId: form.elements.category.value,
  date: form.elements.date.value,
  accountId: form.elements.account.value || null,
  description: form.elements.description.value,
});

export function addExpense(categoryId = activeCategories(app.store.state)[0].id) {
  openForm({
    title: 'Add expense',
    body: expenseBody({ amount: null, categoryId, date: app.today, accountId: null, description: '' }),
    onSubmit(form) {
      const input = readExpense(form);
      commit((d, today) => act.addExpense(d, input, today), `Saved ${formatMoney(input.amount)} to ${categoryName(app.store.state, input.categoryId)}.`);
    },
  });
}

function confirmDelete(tx, what, then) {
  const linked = tx.occurrenceId;
  const isIncome = tx.kind === 'income';
  confirmAction({
    title: `Delete this ${what}?`,
    message: linked
      ? (isIncome ? 'The payment goes back to waiting for confirmation.' : `This also marks ${findOccurrence(app.store.state, linked)?.owner.name ?? 'the bill'} as unpaid again.`)
      : 'Totals and balances will be recalculated. This cannot be undone.',
    confirmLabel: 'Delete',
    onConfirm() {
      commit((d) => act.deleteTransaction(d, tx.id), `Deleted the ${what}.`);
      then();
    },
  });
}

const unlinkAction = (tx) => ({
  label: 'Unlink from bill',
  run(close) {
    commit((d) => act.unlinkPayment(d, tx.id), 'Unlinked. The bill is unpaid again.');
    close();
  },
});

export function editExpense(tx) {
  openForm({
    title: tx.occurrenceId ? 'Edit bill payment' : 'Edit expense',
    body: [tx.occurrenceId && h('p', { class: 'note' }, icon('bills'), `Pays ${findOccurrence(app.store.state, tx.occurrenceId)?.owner.name}. Changes here update the bill too.`), expenseBody(tx)],
    onSubmit(form) {
      const input = readExpense(form);
      commit((d, today) => act.updateExpense(d, tx.id, input, today), 'Expense updated.');
    },
    actions: [...(tx.occurrenceId ? [unlinkAction(tx)] : []), { label: 'Delete', danger: true, run: (close) => confirmDelete(tx, 'expense', close) }],
  });
}

export const editPayment = (tx) => (tx.kind === 'transfer' ? transferForm(tx) : editExpense(tx));

// ---------------------------------------------------------- bill payments

export function markPaid(o) {
  const { state } = app.store;
  const bill = o.owner;
  const isCard = isCardBill(bill);
  const candidates = act.linkCandidates(state, o);
  const account = bill.accountId && !byId(state.accounts, bill.accountId)?.archived ? bill.accountId : null;

  const fresh = h('div', { class: 'stack' },
    amountField(o.amount || null),
    h('div', { class: 'two' }, dateField(app.today, 'Date paid'), field('Paid from (optional)', accountSelect(state, 'account', account, { exclude: bill.cardAccountId }))));
  const existing = h('div', { class: 'stack', hidden: true },
    field(isCard ? 'Transfer to this card' : 'Recorded expense', select('existing', candidates.slice(0, 200).map((tx) => [tx.id,
      `${formatDate(tx.date)}, ${formatMoney(tx.amount)}, ${tx.description || (isCard ? `from ${accountName(state, tx.fromAccountId)}` : categoryName(state, tx.categoryId))}`]), candidates[0]?.id),
    { hint: 'The bill uses this entry as its payment. Nothing is counted twice.' }));

  const modes = candidates.length > 0 && radios('mode', 'How was it paid?', [['new', 'Record a new payment'], ['link', isCard ? 'Link a transfer I already recorded' : 'Link an expense I already recorded']], 'new', (e) => {
    fresh.hidden = e.target.value === 'link';
    existing.hidden = e.target.value !== 'link';
  });

  openForm({
    title: `Pay ${bill.name}`,
    submitLabel: 'Mark paid',
    body: [
      h('p', { class: 'note' }, icon('bills'), `Due ${formatDate(o.date)}. `, isCard && `Paying the card lowers ${accountName(state, bill.cardAccountId)} debt. The purchases are already counted as spending.`),
      fresh, existing, modes,
    ],
    onSubmit(form) {
      if (form.elements.mode?.value === 'link') {
        const txId = form.elements.existing.value;
        commit((d) => act.linkPayment(d, o.id, txId), `${bill.name} is paid.`);
        return;
      }
      const input = { amount: readAmount(form), date: form.elements.date.value, accountId: form.elements.account.value || null };
      commit((d, today) => act.payBill(d, o.id, input, today), `${bill.name} is paid: ${formatMoney(input.amount)}.`);
    },
  });
}

/** Change one occurrence only. Works for bills and expected income. */
export function changeOne(o) {
  const name = o.owner.name ?? o.owner.label;
  openForm({
    title: 'Change this one only',
    body: [
      h('p', { class: 'note' }, icon('info'), `Only ${name} on ${formatDate(o.original)} changes. The rest of the schedule stays the same.`),
      field(o.owner.name ? 'Due date' : 'Expected date', dateInput('date', o.date)),
      field(o.segment.basis === 'gross' ? 'Gross amount' : 'Amount', moneyInput('amount', o.amount)),
    ],
    onSubmit(form) {
      const input = { date: form.elements.date.value, amount: readMoney(form.elements.amount, 'Enter a valid amount.') };
      commit((d) => act.changeOccurrence(d, o.id, input), `${name} updated for ${formatDate(input.date)}.`);
    },
  });
}

export const setSkipped = (o, skipped) =>
  commit((d) => act.skipOccurrence(d, o.id, skipped), skipped ? `Skipped ${o.owner.name ?? o.owner.label} for ${formatDate(o.date)}.` : 'No longer skipped.');

// -------------------------------------------------------- income receipts

/** Shared by confirming an expected payment and editing a past receipt. */
function receiptForm({ title, submitLabel, initial, accountId, estimate, note, onSave, actions }) {
  let rows = initial.deductions.map((d) => ({ ...d }));
  const grossInput = moneyInput('gross', initial.gross, { 'data-first': initial.gross !== null, oninput: () => refresh() });
  const netInput = moneyInput('net', initial.gross === null ? initial.net : null, { 'data-first': initial.gross === null });
  const list = h('div', { class: 'deductions' });
  const total = h('p', { class: 'total-line', 'aria-live': 'polite' });
  const netOnly = checkbox('netOnly', 'I only know the take-home amount', initial.gross === null, { onchange: () => toggle() });
  const netOnlyInput = netOnly.querySelector('input');

  const readRow = (row) => readMoney(row.input, `Enter a valid amount for ${row.nameInput.value || 'this deduction'}, or remove it.`);
  function refresh() {
    let text = 'Enter valid amounts to see take-home pay.';
    try {
      const net = readMoney(grossInput, '') - sum(rows, readRow);
      text = `Take-home pay: ${formatMoney(net)}`;
    } catch { /* still typing */ }
    total.textContent = text;
  }
  function draw() {
    list.replaceChildren(...rows.map((row, i) => {
      row.nameInput = textInput(`deduction-name-${i}`, row.name, { 'aria-label': 'Deduction name', oninput: (e) => { row.name = e.target.value; } });
      row.input = moneyInput(`deduction-${i}`, row.amount, { 'aria-label': `${row.name || 'Deduction'} amount`, oninput: () => { row.estimated = false; refresh(); } });
      return h('div', { class: 'deduction' }, row.nameInput, row.input,
        h('button', { type: 'button', class: 'button icon-only', 'aria-label': `Remove ${row.name || 'deduction'}`, onclick: () => { rows.splice(i, 1); draw(); } }, '×'));
    }));
    refresh();
  }
  const grossPart = h('div', { class: 'stack' },
    field('Gross amount', grossInput, { class: 'amount-field' }),
    h('div', { class: 'group' }, h('h3', {}, 'Deductions'), list,
      h('div', { class: 'button-row' },
        h('button', { type: 'button', class: 'button small', onclick: () => { rows.push({ name: '', amount: null, estimated: false }); draw(); rows.at(-1).nameInput.focus(); } }, 'Add deduction'),
        estimate && h('button', { type: 'button', class: 'button small', onclick: () => { const gross = readMoneyQuietly(grossInput); if (gross !== null) { rows = estimate(gross); draw(); } } }, 'Recalculate estimates'))),
    total);
  const netPart = field('Take-home amount', netInput, { class: 'amount-field', hint: 'BDGT never guesses the gross pay behind a take-home amount.' });
  const toggle = () => {
    grossPart.hidden = netOnlyInput.checked;
    netPart.hidden = !netOnlyInput.checked;
  };
  draw();
  toggle();

  openForm({
    title,
    submitLabel,
    body: [
      note, grossPart, netPart, initial.canBeGross && netOnly,
      h('div', { class: 'two' }, dateField(initial.date, 'Date received'), field('Received in (optional)', accountSelect(app.store.state, 'account', accountId))),
      field('Notes (optional)', notesInput('notes', initial.notes)),
    ],
    onSubmit(form) {
      const net = netOnlyInput.checked;
      onSave({
        gross: net ? null : readMoney(grossInput, AMOUNT_ERROR, { min: 1 }),
        net: net ? readMoney(netInput, AMOUNT_ERROR, { min: 1 }) : null,
        deductions: net ? [] : rows.map((row) => ({ name: row.name, amount: readRow(row), estimated: row.estimated })),
        date: form.elements.date.value,
        accountId: form.elements.account.value || null,
        notes: form.elements.notes.value,
      });
    },
    actions,
  });
}
function readMoneyQuietly(input) {
  try { return readMoney(input, ''); } catch { return null; }
}

export function confirmReceipt(o) {
  const estimate = estimateIncome(o);
  const toRows = (e) => e.lines.map(({ name, amount, estimated }) => ({ name, amount, estimated }));
  const account = o.owner.accountId && !byId(app.store.state.accounts, o.owner.accountId)?.archived ? o.owner.accountId : null;
  receiptForm({
    title: `Confirm ${o.owner.label}`,
    submitLabel: 'Confirm',
    initial: { gross: estimate.gross, net: estimate.net, deductions: toRows(estimate), date: o.date > app.today ? app.today : o.date, notes: '', canBeGross: estimate.gross !== null },
    accountId: account,
    estimate: o.segment.basis === 'gross' ? (gross) => toRows(estimateIncome(o, gross)) : null,
    note: h('p', { class: 'note' }, icon('income'), `Expected ${formatDate(o.date)}. Check the amounts against what actually arrived.`),
    onSave: (input) => commit((d, today) => act.confirmIncome(d, o.id, input, today), 'Income confirmed.'),
  });
}

export function editReceipt(tx) {
  const o = findOccurrence(app.store.state, tx.occurrenceId);
  receiptForm({
    title: `Edit ${tx.label}`,
    initial: { ...tx, canBeGross: tx.gross !== null || o?.segment.basis === 'gross' },
    accountId: tx.accountId,
    estimate: null,
    note: null,
    onSave: (input) => commit((d, today) => act.updateReceipt(d, tx.id, input, today), 'Receipt updated.'),
    actions: [{ label: 'Delete', danger: true, run: (close) => confirmDelete(tx, 'receipt', close) }],
  });
}

// --------------------------------------------------------------- accounts

export function transferForm(tx = null, defaults = {}) {
  const { state } = app.store;
  const start = tx ?? { amount: null, date: app.today, fromAccountId: null, toAccountId: null, description: '', ...defaults };
  openForm({
    title: tx ? 'Edit transfer' : defaults.title ?? 'Transfer',
    body: [
      h('p', { class: 'note' }, icon('info'), 'Transfers and card payments move balances only. They never count as income or spending.'),
      amountField(start.amount),
      h('div', { class: 'two' },
        field('From', accountSelect(state, 'from', start.fromAccountId)),
        field('To', accountSelect(state, 'to', start.toAccountId, { none: 'Choose an account' }))),
      h('div', { class: 'two' }, dateField(start.date), field('Description (optional)', textInput('description', start.description))),
    ],
    onSubmit(form) {
      const input = { amount: readAmount(form), fromAccountId: form.elements.from.value || null, toAccountId: form.elements.to.value || null, date: form.elements.date.value, description: form.elements.description.value };
      commit((d, today) => (tx ? act.updateTransfer(d, tx.id, input, today) : act.addTransfer(d, input, today)), tx ? 'Transfer updated.' : `Moved ${formatMoney(input.amount)}.`);
    },
    actions: tx ? [...(tx.occurrenceId ? [unlinkAction(tx)] : []), { label: 'Delete', danger: true, run: (close) => confirmDelete(tx, 'transfer', close) }] : [],
  });
}

export function correctBalanceForm(account) {
  const isCard = account.type === 'card';
  const balance = accountBalance(app.store.state, account);
  openForm({
    title: 'Correct balance',
    body: [
      h('p', { class: 'note' }, icon('info'), `BDGT estimates ${isCard ? `${formatMoney(-balance)} owed on` : `${formatMoney(balance)} in`} ${account.name}. Enter the real figure and the difference is saved as a correction. Income and spending do not change.`),
      field(isCard ? 'Amount owed now' : 'Balance now', moneyInput('amount', isCard ? -balance : balance, { signed: true, 'data-first': true }), { class: 'amount-field' }),
    ],
    onSubmit(form) {
      const typed = readMoney(form.elements.amount, 'Enter a valid balance.', { signed: true });
      commit((d, today) => act.correctBalance(d, account.id, isCard ? 0 - typed : typed, today, today), `${account.name} updated.`);
    },
  });
}

export function deleteCorrection(tx) {
  confirmDelete(tx, 'correction', () => {});
}

// ------------------------------------------------------------------ goals

const GOAL_ENTRY = {
  contribution: ['Contribution', 'Counts toward this month’s planned contribution'],
  extra: ['Extra deposit', 'On top of the plan'],
  withdrawal: ['Withdrawal', 'Returns money to your spendable funds'],
};
export const goalEntryLabel = (type) => GOAL_ENTRY[type][0];

export function goalEntryForm(goal, tx = null, type = 'contribution') {
  const { state } = app.store;
  const start = tx ?? { type, amount: null, date: app.today, fromAccountId: type === 'withdrawal' ? goal.accountId : null, toAccountId: type === 'withdrawal' ? null : goal.accountId, notes: '' };
  const from = accountSelect(state, 'from', start.fromAccountId);
  const to = accountSelect(state, 'to', start.toAccountId);
  const swap = () => { const value = from.value; from.value = to.value; to.value = value; };
  let wasWithdrawal = start.type === 'withdrawal';
  openForm({
    title: tx ? 'Edit goal entry' : `${type === 'withdrawal' ? 'Withdraw from' : 'Add to'} ${goal.name}`,
    body: [
      amountField(start.amount),
      radios('type', 'Type', Object.entries(GOAL_ENTRY).map(([key, [label, hint]]) => [key, `${label}. ${hint}.`]), start.type, (e) => {
        const isWithdrawal = e.target.value === 'withdrawal';
        if (isWithdrawal !== wasWithdrawal) swap();
        wasWithdrawal = isWithdrawal;
      }),
      dateField(start.date),
      h('div', { class: 'two' }, field('From account (optional)', from), field('To account (optional)', to)),
      h('p', { class: 'hint' }, 'If you choose accounts, their balances move as part of this same entry.'),
      field('Notes (optional)', notesInput('notes', start.notes)),
    ],
    onSubmit(form) {
      const input = { goalId: goal.id, type: form.elements.type.value, amount: readAmount(form), date: form.elements.date.value, fromAccountId: from.value || null, toAccountId: to.value || null, notes: form.elements.notes.value };
      commit((d, today) => (tx ? act.updateGoalEntry(d, tx.id, input, today) : act.addGoalEntry(d, input, today)), tx ? 'Goal entry updated.' : `${goalEntryLabel(input.type)} of ${formatMoney(input.amount)} saved.`);
      const now = byId(app.store.state.goals, goal.id);
      if (!tx && goalStatus(app.store.state, now, app.today).reached && now.status === 'active') setTimeout(() => goalReached(now));
    },
    actions: tx ? [{ label: 'Delete', danger: true, run: (close) => confirmDelete(tx, 'goal entry', close) }] : [],
  });
}

function goalReached(goal) {
  confirmAction({
    title: `${goal.name} reached its target`,
    message: 'Mark it completed? You can still add or withdraw money later.',
    confirmLabel: 'Mark completed',
    danger: false,
    onConfirm: () => { commit((d) => act.saveGoal(d, { ...goal, status: 'completed' }), `${goal.name} is completed.`); },
  });
}
