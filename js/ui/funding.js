// "Fund from": the controls that say which money pays for something. Source names appear here
// because the person is choosing between them. Everywhere else says only "from income".

import * as act from '../core/actions.js';
import { formatDate, formatMonth, monthOf } from '../core/dates.js';
import { formatMoney, sum } from '../core/money.js';
import { byId, categoryName, isCardBill, nextOccurrences } from '../core/model.js';
import { EVERY, SHARED, directItems, fundingOf, fundingRules, halfOf, isDirect, nextPayday, paidFrom, roomIn, suggestDirect } from '../core/funding.js';
import { describeSchedule } from '../core/schedule.js';
import { app, commit } from './context.js';
import { FieldError, field, h, icon, moneyInput, openForm, readMoney, select } from './dom.js';
import { money } from './parts.js';

const byLabel = (a, b) => a.label.localeCompare(b.label);
const sourceOptions = (state, keepId) => state.incomeSources.filter((s) => !s.archived || s.id === keepId).sort(byLabel).map((s) => [s.id, s.archived ? `${s.label} (removed)` : s.label]);
const receiptsOf = (state, sourceId, month) => state.transactions.filter((tx) => tx.kind === 'income' && tx.sourceId === sourceId && monthOf(tx.date) === month).sort((a, b) => (a.date < b.date ? 1 : -1));
/** Payments still expected, from this month on. */
export const upcoming = (state, source, today, limit = 3) => nextOccurrences(state, source, today, 24).filter((p) => monthOf(p.date) >= monthOf(today)).slice(0, limit);
const NO_SOURCES = 'Add an income source first, under Income.';

/** Show the controls that go with the chosen kind of money. Returns the node and a reader. */
function fundPicker({ from, details, hint }) {
  const draw = () => {
    const income = from.value === 'income';
    details.hidden = !income;
    hint.hidden = !income;
  };
  draw();
  return { draw, node: h('div', { class: 'stack fund' }, field('Fund from', from, { hint: null }), details, hint) };
}

/**
 * For an expense or a bill being paid. An expense can only come from pay that has arrived, in the
 * same month. With `future`, it can also wait for a payment that is still expected.
 * With `ask`, nothing is chosen until the person decides.
 */
export function fundField({ date, receiptId = null, sourceId = null, exceptId = null, future = false, ask = false, onfuture = () => {} }) {
  const { state } = app.store;
  const current = receiptId && byId(state.transactions, receiptId);
  const keepId = current?.sourceId ?? sourceId;
  const from = select('fund', [...(ask ? [['', 'Choose…']] : []), [SHARED, 'Shared budget'], ['income', 'Income source']], ask ? '' : keepId ? 'income' : SHARED, { onchange: () => { picker.draw(); drawPayments(); } });
  const sources = sourceOptions(state, keepId);
  const source = select('fundSource', sources, keepId, { onchange: () => drawPayments() });
  const paymentBox = h('div');
  const hint = h('p', { class: 'hint', 'aria-live': 'polite' });
  const details = sources.length ? h('div', { class: 'two' }, field('Income source', source), paymentBox) : h('p', { class: 'note' }, icon('info'), NO_SOURCES);
  let payment = null;

  function drawPayments() {
    const month = monthOf(date.value || app.today);
    const chosen = byId(state.incomeSources, source.value);
    const options = !chosen ? [] : [
      ...receiptsOf(state, chosen.id, month).map((tx) => [`receipt:${tx.id}`, `${formatDate(tx.date)}, ${formatMoney(roomIn(state, tx, exceptId))} left`]),
      ...(future ? waiting(chosen) : []),
    ];
    const before = payment?.value || (receiptId && `receipt:${receiptId}`);
    payment = select('fundPayment', options.length ? options : [['', 'None to choose']], before, { onchange: explain });
    paymentBox.replaceChildren(field('Payment', payment));
    explain();
  }
  /** Payments still to come: one of them, or the same expense again and again. */
  function waiting(chosen) {
    const next = upcoming(state, chosen, app.today, 24);
    const from = (p) => formatDate(p.date);
    const half = [0, 1].map((i) => next.find((p) => halfOf(chosen, p.original) === i));
    return [
      ...next.slice(0, 3).map((p) => [`once:${p.id}`, `${from(p)}, when it arrives`]),
      ...(half[0] ? [[`first:${half[0].id}`, `Every 1st half, from ${from(half[0])}`]] : []),
      ...(half[1] ? [[`last:${half[1].id}`, `Every 2nd half, from ${from(half[1])}`]] : []),
      ...(next[0] ? [[`every:${next[0].id}`, `Every payment, from ${from(next[0])}`]] : []),
    ];
  }
  function explain() {
    const [kind] = payment.value.split(':');
    const waits = from.value === 'income' && Boolean(kind) && kind !== 'receipt';
    hint.textContent = waits ? kind === 'once' ? 'Saved as a bill. BDGT records the expense when you confirm that payment.' : 'Saved as a bill that repeats. BDGT records the expense each time you confirm one of these payments.'
      : payment.value ? 'Taken out of take-home pay before the rest joins the shared budget.'
        : `No payment from this source is recorded in ${formatMonth(monthOf(date.value || app.today))}. Confirm one under Income first.`;
    hint.hidden = from.value !== 'income' || !sources.length;
    onfuture(waits);
  }
  const picker = fundPicker({ from, details, hint });
  drawPayments();
  date.addEventListener('change', drawPayments);

  return {
    node: picker.node,
    /** { receiptId } to record now, or { payday, repeat } to wait for a payment. */
    read() {
      if (!from.value) throw new FieldError('Choose what pays for this.', from);
      if (from.value === SHARED) return { receiptId: null };
      if (!sources.length) throw new FieldError(NO_SOURCES, from);
      if (!payment.value) throw new FieldError('No payment from this source has arrived in that month. Choose another source or the shared budget.', payment);
      const [kind, ...rest] = payment.value.split(':');
      const id = rest.join(':');
      return kind === 'receipt' ? { receiptId: id } : { payday: id, repeat: kind === 'once' ? null : kind };
    },
  };
}

/** For a bill: the source and which of its payments to use each time. */
export function billFundField({ funding, sourceId = null, onchange }) {
  const { state } = app.store;
  const from = select('fund', [[SHARED, 'Shared budget'], ['income', 'Income source']], funding || sourceId ? 'income' : SHARED, { onchange: () => changed() });
  const sources = sourceOptions(state, funding?.sourceId);
  const source = select('fundSource', sources, funding?.sourceId ?? sourceId, { onchange: () => { drawRules(); changed(); } });
  const ruleBox = h('div');
  let rule = null;
  // Twice-a-month pay names its halves, so the choices depend on the source.
  function drawRules() {
    rule = select('fundRule', fundingRules(byId(state.incomeSources, source.value)), rule?.value ?? funding?.rule ?? 'first', { onchange: () => changed() });
    ruleBox.replaceChildren(field('Payment to use', rule));
  }
  const hint = h('p', { class: 'hint', 'aria-live': 'polite' });
  const details = sources.length ? h('div', { class: 'two' }, field('Income source', source), ruleBox) : h('p', { class: 'note' }, icon('info'), NO_SOURCES);
  const picker = fundPicker({ from, details, hint });
  drawRules();
  const isEvery = () => from.value === 'income' && sources.length > 0 && rule.value === EVERY;
  function changed() {
    picker.draw();
    const chosen = byId(state.incomeSources, source.value);
    const next = chosen && upcoming(state, chosen, app.today, 1)[0];
    hint.hidden = from.value !== 'income' || !chosen;
    hint.textContent = `Comes out of take-home pay, before the rest joins the shared budget. ${chosen && !next ? 'No payment is expected from this source right now. ' : isEvery() && next ? `The next payment is ${formatDate(next.date)}. ` : ''}Leave out anything payroll already deducts.`;
    onchange(isEvery());
  }
  return {
    node: picker.node,
    isEvery,
    start: () => changed(),
    /** The first payment a new "every payment" expense should use. */
    firstDate: () => upcoming(state, byId(state.incomeSources, source.value), app.today, 1)[0]?.original ?? app.today,
    read() {
      if (from.value === SHARED) return null;
      if (!sources.length) throw new FieldError(NO_SOURCES, from);
      return { sourceId: source.value, rule: rule.value };
    },
  };
}

/** One bill, one time: the usual choice, the shared budget or a particular payment. Null for cards. */
export function oneTimeFundField(o) {
  const { state } = app.store;
  if (isCardBill(o.owner)) return null;
  const override = state.occurrences[o.id]?.payday ?? null;
  const usual = fundingOf(state, { ...o, id: '' }); // without this one's own choice
  const name = (p) => `${p.owner.label}, ${formatDate(p.tx?.date ?? p.date)}${p.tx ? `, ${formatMoney(roomIn(state, p.tx))} left` : ''}`;
  const month = monthOf(app.today);
  const paydays = state.incomeSources.filter((s) => !s.archived).sort(byLabel).flatMap((s) => [
    ...receiptsOf(state, s.id, month).reverse().map((tx) => ({ id: tx.occurrenceId, owner: s, tx })),
    ...upcoming(state, s, app.today, 4),
  ]);
  const options = [
    ['', usual ? `Usual: ${usual.payday ? name(usual.payday) : 'no payment to use'}` : 'Usual: shared budget'],
    ...(usual ? [[SHARED, 'Shared budget']] : []),
    ...paydays.filter((p) => p.id !== usual?.payday?.id).map((p) => [p.id, name(p)]),
  ];
  if (override && !options.some(([id]) => id === override)) options.push([override, override === SHARED ? 'Shared budget' : 'A payment that is no longer expected']);
  const control = select('fund', options, override ?? '');
  return { node: field('Fund from', control, { hint: 'Only this one changes.' }), read: () => control.value || null };
}

// ------------------------------------------------- inside an income receipt

const quietly = (input) => { try { return readMoney(input, ''); } catch { return null; } };
const line = (label, node, kind = '') => h('div', { class: kind }, h('dt', {}, label), h('dd', {}, node));
const toHousehold = (net, direct) => h('dl', { class: 'ledger' },
  line('Take-home pay', money(net)),
  line('Paid directly', money(0 - direct)),
  line('To the shared budget', money(net - direct), 'sum'));

/** The bills this payment pays, with a choice for each, and what is left for the household. */
export function directChoices(payday) {
  const { state } = app.store;
  const items = directItems(state, payday);
  if (!items.length) return null;
  const next = nextPayday(state, payday, app.today);
  const result = h('div', { 'aria-live': 'polite' });
  const rows = items.map((item, i) => {
    const bill = item.o.owner;
    const row = { item, touched: false };
    row.choice = select(`direct-${i}`, item.recorded
      ? [['pay', 'Fund it from this payment'], ['later', 'Keep it in the shared budget']]
      : [['pay', 'Pay it now'], ...(next ? [['next', `Move it to ${formatDate(next.date)}`]] : []), ['later', 'Leave it unpaid for now'], [SHARED, 'Use the shared budget instead'], ['withheld', 'Already taken out of this pay']],
    'pay', { 'aria-label': `What to do with ${bill.name}`, onchange: () => { row.touched = true; refresh(); } });
    row.amount = moneyInput(`direct-amount-${i}`, item.amount, { 'aria-label': `Amount for ${bill.name}`, oninput: () => refresh() });
    row.warning = h('p', { class: 'note warn', hidden: true });
    row.node = h('div', { class: 'direct' },
      h('div', {}, h('p', { class: 'row-title' }, bill.name),
        h('p', { class: 'row-sub' }, item.recorded ? `Already recorded on ${formatDate(item.recorded.date)}, ${formatMoney(item.recorded.amount)}` : `Due ${formatDate(item.o.date)}, ${formatMoney(item.amount)}`)),
      h('div', { class: 'direct-choice' }, row.choice, !item.recorded && row.amount),
      row.warning);
    return row;
  });

  let income = { net: null, deductions: [] };
  function refresh(now = income) {
    income = now;
    const { net, deductions } = income;
    result.replaceChildren();
    if (net === null) return;
    const suggested = suggestDirect(rows.map((r) => ({ ...r.item, amount: r.item.recorded?.amount ?? quietly(r.amount) ?? r.item.amount })), net, deductions);
    rows.forEach((row, i) => {
      const { choice, gap } = suggested[i];
      if (!row.touched) row.choice.value = choice;
      row.amount.hidden = row.choice.value !== 'pay';
      const short = !row.touched && gap > 0;
      row.warning.hidden = !short;
      if (short) row.warning.replaceChildren(icon('alert'), h('span', {}, `This payment leaves ${formatMoney(gap)} uncovered, so the bill stays open. Change the amount, ${next ? 'move it to the next payment ' : ''}or use the shared budget.`));
    });
    const direct = sum(rows.map((r, i) => (r.choice.value === 'pay' ? suggested[i].amount : 0)), (n) => n);
    result.append(direct > net
      ? h('p', { class: 'note bad' }, icon('alert'), `These come to ${formatMoney(direct - net)} more than this payment. Lower an amount or pay one another way.`)
      : toHousehold(net, direct));
  }
  return {
    node: h('div', { class: 'group' }, h('h3', {}, 'Paid directly from this'),
      h('p', { class: 'hint' }, 'Confirming records these once as expenses. BDGT does not move any money. Leave out anything already taken out before this amount reached you.'),
      rows.map((r) => r.node), result),
    refresh,
    read: () => rows.map((r) => ({ id: r.item.o.id, choice: r.choice.value, amount: r.item.recorded || r.choice.value !== 'pay' ? r.item.amount : readMoney(r.amount, `Enter an amount for ${r.item.o.owner.name}.`, { min: 1 }) })),
  };
}

/** A receipt that is already in: what it paid for, and what reached the household. */
export function directPaid(receipt) {
  const { state } = app.store;
  const paid = paidFrom(state, receipt);
  if (!paid.length) return null;
  const total = sum(paid, (tx) => tx.amount);
  const result = h('div', { 'aria-live': 'polite' });
  return {
    node: h('div', { class: 'group' }, h('h3', {}, 'Paid directly from this'),
      h('dl', { class: 'ledger' }, paid.map((tx) => line([tx.description || categoryName(state, tx.categoryId), h('span', { class: 'row-sub' }, formatDate(tx.date))], money(tx.amount)))), result),
    refresh({ net }) {
      result.replaceChildren(...(net === null ? [] : [net < total
        ? h('p', { class: 'note bad' }, icon('alert'), `This is ${formatMoney(total - net)} less than these expenses. Change them first.`)
        : toHousehold(net, total)]));
    },
  };
}

// ------------------------------------------------------- linking from Income

/** Link something that is already in BDGT: a bill, or an expense recorded in the month of a receipt. */
export function linkExisting(source) {
  const { state } = app.store;
  const bills = state.bills.filter((b) => !b.archived && !isCardBill(b)).map((b) => ({ bill: b, next: nextOccurrences(state, b, app.today)[0] }))
    .filter(({ next }) => next && !next.segment.funding).sort((a, b) => a.bill.name.localeCompare(b.bill.name));
  const receipts = state.transactions.filter((tx) => tx.kind === 'income' && tx.sourceId === source.id).sort((a, b) => (a.date < b.date ? 1 : -1));
  const months = new Set(receipts.map((tx) => monthOf(tx.date)));
  const spent = state.transactions.filter((tx) => tx.kind === 'expense' && !isDirect(tx) && months.has(monthOf(tx.date))).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 100);
  if (!bills.length && !spent.length) {
    openForm({ title: 'Nothing to link yet', body: h('p', {}, 'Add a bill first, or record an expense in a month when this income arrived. Both can then be paid from it.') });
    return;
  }
  const what = select('what', [
    ...bills.map(({ bill, next }) => [`bill:${bill.id}`, `Bill: ${bill.name}, ${formatMoney(next.segment.amount)}`]),
    ...spent.map((tx) => [`tx:${tx.id}`, `Expense: ${formatDate(tx.date)}, ${tx.description || categoryName(state, tx.categoryId)}, ${formatMoney(tx.amount)}`]),
  ], null, { 'data-first': true, onchange: () => draw() });
  const how = h('div');
  let control;
  const chosen = () => { const [kind, id] = what.value.split(':'); return { kind, id }; };
  function draw() {
    const { kind, id } = chosen();
    if (kind === 'bill') {
      const { next } = bills.find((b) => b.bill.id === id);
      control = select('rule', fundingRules(source).filter(([rule]) => rule !== EVERY), 'first');
      how.replaceChildren(field('Payment to use', control, { hint: `From ${formatDate(next.date)} on. ${describeSchedule(next.segment.schedule)}, with the same reminders as before.` }));
    } else {
      const month = monthOf(byId(state.transactions, id).date);
      control = select('receipt', receipts.filter((tx) => monthOf(tx.date) === month).map((tx) => [tx.id, `${formatDate(tx.date)}, ${formatMoney(roomIn(state, tx))} left`]));
      how.replaceChildren(field('Payment it came from', control));
    }
  }
  draw();
  openForm({
    title: `Link to ${source.label}`,
    submitLabel: 'Link',
    body: [h('p', { class: 'hint' }, 'Linked expenses come out of this income first. Only the rest joins the shared budget.'), field('What to link', what), how],
    onSubmit() {
      const { kind, id } = chosen();
      if (kind === 'bill') {
        const { bill, next } = bills.find((b) => b.bill.id === id);
        commit((d) => act.fundBill(d, id, { sourceId: source.id, rule: control.value }, next.original), `${bill.name} is now paid from this income.`);
      } else {
        const tx = byId(state.transactions, id);
        commit((d, today) => act.updateExpense(d, id, { ...tx, receiptId: control.value }, today), 'Expense linked to this income.');
      }
    },
  });
}
