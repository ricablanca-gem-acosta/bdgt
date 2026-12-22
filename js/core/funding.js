// Which money pays an expense: the shared budget, or one payday before it reaches the budget.
// A bill's schedule carries the usual choice, and a single occurrence can differ from it.
// A recorded expense points at the receipt that paid it, so a direct expense is never a guess.

import { addMonths, diffMonths, maxDate, minDate, monthEnd, monthOf, monthStart, ordinal } from './dates.js';
import { sum } from './money.js';
import {
  byId, estimateIncome, findOccurrence, indexOf, isCardBill, nextOccurrences, occurrenceId, occurrencesOf, originalDates, ownerIdOf, remember, segmentFor, unresolved,
} from './model.js';
import { halfDays, patternDates } from './schedule.js';
import { ITEMS } from './payroll.js';

export const SHARED = 'shared';
export const EVERY = 'every';
export const FUNDING_RULES = [
  ['first', 'First payment of the month it is due'],
  ['last', 'Last payment of the month it is due'],
  ['before', 'Latest payment on or before the due date'],
  [EVERY, 'Every payment'],
];

/** Which half of the month a twice-a-month payday is: 0 or 1. Null when pay comes on another schedule. */
export function halfOf(source, date) {
  const schedule = segmentFor(source, date)?.schedule;
  return halfDays(schedule) ? patternDates(schedule, monthOf(date)).indexOf(date) : null;
}
/** The choices for one income. Pay that comes twice a month is named by its halves. */
export function fundingRules(source) {
  const days = halfDays(source?.segments.at(-1).schedule);
  if (!days) return FUNDING_RULES;
  const halves = { first: `1st half of the month (${ordinal(days[0])})`, last: `2nd half of the month (${ordinal(days[1])})` };
  return FUNDING_RULES.map(([rule, label]) => [rule, halves[rule] ?? label]);
}
export const ruleName = (source, rule) => fundingRules(source).find(([key]) => key === rule)[1];

export const isDirect = (tx) => tx.kind === 'expense' && Boolean(tx.receiptId);
/** Expenses paid straight from a receipt, and how much of it is left for the shared budget. */
export const paidFrom = (state, receipt) => indexOf(state).txByReceipt.get(receipt.id) ?? [];
export const roomIn = (state, receipt, exceptId = null) =>
  receipt.net - sum(paidFrom(state, receipt).filter((tx) => tx.id !== exceptId), (tx) => tx.amount);

const usable = (payday) => (payday && payday.status !== 'skipped' ? payday : null);

/** The payday a rule points at. If that one was skipped there is none, and the bill is flagged. */
function paydayFor(state, { sourceId, rule }, o) {
  const source = byId(state.incomeSources, sourceId);
  if (!source) return null;
  if (rule === EVERY) return usable(findOccurrence(state, occurrenceId(sourceId, o.original)));
  const month = monthOf(o.date);
  const [from, to] = rule === 'before' ? [monthStart(addMonths(month, -1)), o.date] : [monthStart(month), monthEnd(month)];
  const dates = originalDates(state, source, from, to);
  // A half that was not paid is never swapped for the other one.
  const date = rule === 'first' ? dates.find((d) => halfOf(source, d) !== 1)
    : rule === 'last' ? dates.filter((d) => halfOf(source, d) !== 0).at(-1) : dates.at(-1);
  return date ? usable(findOccurrence(state, occurrenceId(sourceId, date))) : null;
}

/** Null means the shared budget. Otherwise the source, and the payday if there is one to use. */
export function fundingOf(state, o) {
  if (isCardBill(o.owner)) return null;
  const choice = state.occurrences[o.id]?.payday ?? null;
  if (choice === SHARED) return null;
  if (choice) return { sourceId: ownerIdOf(choice), payday: usable(findOccurrence(state, choice)) };
  const usual = o.segment.funding;
  return usual ? { sourceId: usual.sourceId, payday: paydayFor(state, usual, o) } : null;
}

// -------------------------------------------------------------- forecasts

/** How many months either side of a due date its payday can fall, counting paydays that moved. */
const reach = (state) => remember(state, 'reach', () => {
  let months = 1;
  const moved = (id, date) => { if (date && byId(state.incomeSources, ownerIdOf(id))) months = Math.max(months, 1 + Math.abs(diffMonths(monthOf(id.slice(id.lastIndexOf('@') + 1)), monthOf(date)))); };
  for (const [id, record] of Object.entries(state.occurrences)) moved(id, record.date);
  for (const tx of state.transactions) if (tx.kind === 'income') moved(tx.occurrenceId, tx.date);
  return months;
});

/** Bills that could belong to a month, whether by due date or by the payday that pays them. */
function candidates(state, month, withOverdue) {
  const found = new Map();
  const add = (o) => { if (o) found.set(o.id, o); };
  for (const bill of state.bills) {
    const wide = bill.segments.some((s) => s.funding) ? reach(state) : 0;
    occurrencesOf(state, bill, monthStart(addMonths(month, -wide)), monthEnd(addMonths(month, wide))).forEach(add);
    if (withOverdue) unresolved(state, bill, monthEnd(addMonths(month, -1))).forEach(add);
  }
  for (const [id, record] of Object.entries(state.occurrences)) if (record.payday && record.payday !== SHARED) add(findOccurrence(state, id));
  return [...found.values()];
}

const byDue = (a, b) => (a.date === b.date ? a.owner.name.localeCompare(b.owner.name) || a.id.localeCompare(b.id) : a.date < b.date ? -1 : 1);

/**
 * An open bill and the month its payment belongs to. A direct expense leaves with its pay, so
 * it counts in the payday's month. Without a payday still to use, it counts when it is due.
 */
function place(state, o, today) {
  const current = monthOf(today);
  const due = maxDate(monthOf(o.date), current);
  const funding = fundingOf(state, o);
  if (!funding) return { o, month: due, direct: false, payday: null };
  const { payday, sourceId } = funding;
  const arrives = payday && monthOf(payday.tx?.date ?? payday.date);
  return payday && arrives >= current
    ? { o, month: arrives, direct: true, sourceId, payday }
    : { o, month: due, direct: true, sourceId, payday: null, missed: Boolean(payday) };
}

/** Every unpaid bill a month still has to cover. Each one is in exactly one month. */
export function openBills(state, month, today) {
  if (month < monthOf(today)) return [];
  return remember(state, `open ${month} ${today}`, () => candidates(state, month, month === monthOf(today))
    .filter((o) => o.status === 'pending')
    .sort(byDue)
    .map((o) => place(state, o, today))
    .filter((b) => b.month === month));
}

/**
 * Share out each payday among the bills it pays, earliest due first. What it cannot cover is
 * the gap. The simulator passes its own amounts.
 */
export function allocate(state, bills, { netOf = (payday) => estimateIncome(payday).net, amountOf = (o) => o.amount } = {}) {
  const left = new Map();
  return bills.filter((b) => b.direct).map((b) => {
    const amount = amountOf(b.o);
    const have = !b.payday ? 0 : left.get(b.payday.id) ?? (b.payday.tx ? roomIn(state, b.payday.tx) : netOf(b.payday));
    const covered = Math.min(Math.max(0, have), amount);
    if (b.payday) left.set(b.payday.id, have - covered);
    return { ...b, amount, covered, gap: amount - covered };
  });
}

/** What a month was meant to take from each, whether or not any of it has been paid. */
export function plannedBills(state, month) {
  const meant = candidates(state, month, false).filter((o) => o.status !== 'skipped' && !isCardBill(o.owner)).sort(byDue).map((o) => {
    const funding = fundingOf(state, o);
    return { o, direct: Boolean(funding), payday: funding?.payday ? { ...funding.payday, tx: null } : null };
  }).filter((b) => monthOf(b.payday?.date ?? b.o.date) === month);
  const paid = allocate(state, meant);
  return { shared: sum(meant.filter((b) => !b.direct), (b) => b.o.amount), direct: sum(paid, (b) => b.covered), gap: sum(paid, (b) => b.gap) };
}

/** How one open bill stands: its payday, what that covers and what is missing. Null when shared. */
export function coverageOf(state, o, today) {
  if (o.status !== 'pending') return null;
  const { direct, month } = place(state, o, today);
  if (!direct) return null;
  return remember(state, `cover ${month} ${today}`, () => allocate(state, openBills(state, month, today))).find((b) => b.o.id === o.id) ?? null;
}

// ------------------------------------------------------- confirming a payday

/** The payment after this one, where a deferred bill can go. */
export const nextPayday = (state, payday, today) =>
  nextOccurrences(state, payday.owner, today, 12).find((p) => p.original > payday.original) ?? null;

/** Bills this payday pays, including any already recorded without being linked to a receipt. */
export function directItems(state, payday) {
  const month = monthOf(payday.original);
  const from = minDate(monthStart(month), payday.date);
  const to = maxDate(monthEnd(addMonths(month, 1)), payday.date);
  const found = new Map();
  const add = (o) => {
    if (!o || found.has(o.id) || o.status === 'skipped' || o.tx?.receiptId || fundingOf(state, o)?.payday?.id !== payday.id) return;
    found.set(o.id, { o, amount: o.tx?.amount ?? o.amount, recorded: o.tx });
  };
  for (const bill of state.bills) occurrencesOf(state, bill, from, to).forEach(add);
  for (const id of Object.keys(state.occurrences)) if (byId(state.bills, ownerIdOf(id))) add(findOccurrence(state, id));
  // Money already spent comes first, then whatever is due first.
  return [...found.values()].sort((a, b) => Number(Boolean(b.recorded)) - Number(Boolean(a.recorded)) || byDue(a.o, b.o));
}

const key = (name) => name.trim().toLowerCase();
/** A payroll deduction with the same name as an expense is taken to be the same payment. */
export const alreadyWithheld = (name, deductions) => deductions.some((d) => d.amount !== 0 && key(d.name) === key(name));
/** The names of what a source's latest schedule takes out before pay arrives. */
export function withheldBy(source) {
  const { basis, deductions, preset } = source.segments.at(-1);
  if (basis === 'net') return [];
  return [...deductions.map((d) => d.name), ...(preset ? ITEMS.filter(([item]) => preset.items[item].enabled).map(([, name]) => name) : [])];
}
export const isWithheldBy = (source, name) => withheldBy(source).some((n) => key(n) === key(name));

/**
 * What one payday pays directly, as the forecast on Home counts it. The rest of its take-home pay
 * goes to the shared budget. `short` lists the bills it cannot cover in full.
 */
export function paydaySplit(state, payday, today) {
  if (payday.status === 'skipped') return { direct: 0, gap: 0, short: [] };
  if (payday.tx) return { direct: sum(paidFrom(state, payday.tx), (tx) => tx.amount), gap: 0, short: [] };
  const current = monthOf(today);
  let items;
  if (monthOf(payday.date) < current) {
    // The forecast stops counting a payday this late, so show what confirming it would suggest.
    const e = estimateIncome(payday);
    items = suggestDirect(directItems(state, payday), e.net, e.lines).filter((item) => item.choice !== 'withheld')
      .map((item) => ({ o: item.o, covered: item.choice === 'pay' ? item.amount : 0, gap: item.gap }));
  } else {
    const month = monthOf(payday.date);
    items = remember(state, `cover ${month} ${today}`, () => allocate(state, openBills(state, month, today))).filter((b) => b.payday?.id === payday.id);
  }
  return {
    direct: sum(items, (b) => b.covered),
    gap: sum(items, (b) => b.gap),
    short: items.filter((b) => b.gap > 0).map((b) => ({ name: b.o.owner.name, gap: b.gap })),
  };
}

/** A starting choice for each item: pay what fits, and leave the rest open with its gap. */
export function suggestDirect(items, net, deductions = []) {
  let left = Math.max(0, net);
  return items.map((item) => {
    if (alreadyWithheld(item.o.owner.name, deductions)) return { ...item, choice: 'withheld', gap: 0 };
    const gap = Math.max(0, item.amount - left);
    if (!gap) left -= item.amount;
    return { ...item, choice: gap ? 'later' : 'pay', gap };
  });
}

/** Bills whose schedule, or a single occurrence, is paid from this source. */
export const billsFundedBy = (state, sourceId) => state.bills.filter((b) => b.segments.some((s) => s.funding?.sourceId === sourceId)
  || (indexOf(state).recordsByOwner.get(b.id) ?? []).some((r) => r.payday && r.payday !== SHARED && ownerIdOf(r.payday) === sourceId));
