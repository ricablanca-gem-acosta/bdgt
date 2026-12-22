// The shape of BDGT's data, plus the read-only lookups every calculation starts from.
// Totals, balances and "paid" states are never stored: they are derived from transactions.

import { addDays, addMonths, diffDays, maxDate, minDate, monthEnd, monthOf, monthStart } from './dates.js';
import { patternDates, perMonth, scheduleDates } from './schedule.js';
import { EACH_PAYDAY, estimateDeductions } from './payroll.js';

export const APP = 'BDGT';
// 2 added a funding choice to bills and expenses. 3 made typed deductions monthly amounts.
// 4 let plans change from a chosen month and goals start in a chosen month.
export const DATA_VERSION = 4;
export const FAR_PAST = '1900-01-01';
export const UNPLANNED = '*'; // plan key for spending in categories that have no plan of their own

export const ACCOUNT_TYPES = [['cash', 'Cash'], ['bank', 'Bank account'], ['ewallet', 'E-wallet'], ['card', 'Credit card'], ['savings', 'Savings'], ['custom', 'Custom']];
export const INCOME_TYPES = [['salary', 'Salary'], ['bonus', 'Bonus'], ['freelance', 'Freelance work'], ['business', 'Business income'], ['allowance', 'Allowance'], ['custom', 'Custom']];
export const GOAL_STATUSES = [['active', 'Active'], ['paused', 'Paused'], ['completed', 'Completed']];
export const PRIORITIES = [[1, 'High'], [2, 'Medium'], [3, 'Low']];

export const labelOf = (pairs, key) => pairs.find(([k]) => k === key)?.[1] ?? String(key);
export const clone = (value) => JSON.parse(JSON.stringify(value));
export const byId = (list, id) => list.find((item) => item.id === id) ?? null;

export function uid(prefix) {
  let random = '';
  if (globalThis.crypto?.getRandomValues) {
    random = Array.from(globalThis.crypto.getRandomValues(new Uint32Array(2)), (n) => n.toString(36)).join('');
  } else {
    random = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
  return `${prefix}_${Date.now().toString(36)}${random.slice(0, 12)}`;
}

const STARTER_CATEGORIES = ['Food', 'Groceries', 'Transport', 'Shopping', 'Utilities', 'Health', 'Leisure', 'Other'];

export function emptyState() {
  return {
    version: DATA_VERSION,
    prefs: { currency: 'PHP', reminderDays: 3, lastBackup: null },
    categories: STARTER_CATEGORIES.map((name) => ({ id: `cat_${name.toLowerCase()}`, name, archived: false })),
    accounts: [],
    transactions: [],
    incomeSources: [],
    bills: [],
    occurrences: {},
    plans: { base: {}, months: {}, starts: {} },
    goals: [],
    scenarios: [],
  };
}

// ---------------------------------------------------------------- lookups

// Only states the store has finished writing are cached. A draft is rebuilt on every call,
// so a half-applied change can never be read through a stale index.
const sealed = new WeakSet();
const cache = new WeakMap();
export function seal(state) {
  sealed.add(state);
  return state;
}

export function indexOf(state) {
  if (cache.has(state)) return cache.get(state);
  const index = { txByOccurrence: new Map(), txByMonth: new Map(), recordsByOwner: new Map(), txById: new Map(), txByReceipt: new Map(), memo: new Map() };
  for (const tx of state.transactions) {
    index.txById.set(tx.id, tx);
    if (tx.occurrenceId) index.txByOccurrence.set(tx.occurrenceId, tx);
    if (tx.receiptId) index.txByReceipt.set(tx.receiptId, [...(index.txByReceipt.get(tx.receiptId) ?? []), tx]);
    const month = monthOf(tx.date);
    if (!index.txByMonth.has(month)) index.txByMonth.set(month, []);
    index.txByMonth.get(month).push(tx);
  }
  for (const record of Object.values(state.occurrences)) {
    if (!index.recordsByOwner.has(record.ownerId)) index.recordsByOwner.set(record.ownerId, []);
    index.recordsByOwner.get(record.ownerId).push(record);
  }
  if (sealed.has(state)) cache.set(state, index);
  return index;
}

/** Bring older data up to the current version. The caller still has to validate the result. */
export function upgradeState(state) {
  if (![1, 2, 3].includes(state?.version)) return state;
  const next = clone(state);
  next.version = DATA_VERSION;
  const list = (items) => (Array.isArray(items) ? items.filter((item) => item !== null && typeof item === 'object') : []);
  if (state.version === 1) {
    // There was no funding choice, so everything was paid from the shared budget.
    for (const tx of list(next.transactions)) if (tx.kind === 'expense') tx.receiptId = null;
    for (const bill of list(next.bills)) for (const segment of list(bill.segments)) segment.funding = null;
    for (const record of list(Object.values(next.occurrences ?? {}))) record.payday = null;
  }
  if (state.version < 3) {
    for (const source of list(next.incomeSources)) for (const segment of list(source.segments)) upgradeDeductions(segment, list);
  }
  // Plans had no changes over time, and goal contributions applied to every month.
  if (next.plans !== null && typeof next.plans === 'object') next.plans.starts = {};
  for (const goal of list(next.goals)) goal.start = null;
  return next;
}
/**
 * Typed deductions used to come out in full on every payday, which doubled them for pay twice a
 * month. A fixed amount now counts once a month. The boxes beside SSS and the others did ask for
 * an amount per payment, so those become a month's worth and the totals stay as they were, unless
 * the person had chosen a single payday for them.
 */
function upgradeDeductions({ schedule, deductions, preset }, list) {
  for (const d of list(deductions)) d.timing = d.kind === 'percent' ? EACH_PAYDAY : 'split';
  for (const [key, item] of Object.entries(preset?.items ?? {})) {
    const perPayment = key === 'tax' || preset.timing === 'split';
    if (perPayment && Number.isInteger(item?.override)) item.override *= perMonth(schedule ?? {});
  }
}

/** Keep a derived result for as long as a finished state lives. Drafts are always worked out afresh. */
export function remember(state, key, make) {
  const { memo } = indexOf(state);
  if (!memo.has(key)) memo.set(key, make());
  return memo.get(key);
}

export const inMonth = (state, month) => indexOf(state).txByMonth.get(month) ?? [];
export const categoryName = (state, id) => byId(state.categories, id)?.name ?? 'Unknown category';
export const accountName = (state, id) => (id ? byId(state.accounts, id)?.name ?? 'Unknown account' : 'Unspecified');
export const activeCategories = (state) => state.categories.filter((c) => !c.archived);
export const accountType = (account) => (account.type === 'custom' && account.customType ? account.customType : labelOf(ACCOUNT_TYPES, account.type));
export const activeAccounts = (state) => state.accounts.filter((a) => !a.archived);

// ------------------------------------------------------------ occurrences

/** An occurrence is identified by its owner and original due date, so it can only exist once. */
export const occurrenceId = (ownerId, original) => `${ownerId}@${original}`;
export const originalDateOf = (id) => id.slice(id.lastIndexOf('@') + 1);
export const ownerIdOf = (id) => id.slice(0, id.lastIndexOf('@'));

export const findOwner = (state, id) => byId(state.bills, id) ?? byId(state.incomeSources, id);

const isPausedOn = (owner, date) => owner.pauses.some((p) => date >= p.from && (p.to === null || date < p.to));

export function segmentFor(owner, date) {
  return owner.segments.filter((s) => s.from <= date).at(-1) ?? null;
}

/** "Every payment" has no dates of its own: it follows the paydays of the income that funds it. */
const followsPay = (segment) => segment.schedule.freq === 'payday';
export const followedSources = (owner) => [...new Set(owner.segments.filter(followsPay).map((s) => s.funding.sourceId))];
function payDates(state, { schedule, funding }, from, to) {
  const source = byId(state.incomeSources, funding.sourceId);
  const low = maxDate(from, schedule.start);
  const high = schedule.end ? minDate(to, schedule.end) : to;
  return source && low <= high ? originalDates(state, source, low, high) : [];
}

/** Original dates an owner's schedule produces in a window, honouring earlier versions of it. */
export function originalDates(state, owner, from, to) {
  const dates = [];
  owner.segments.forEach((segment, i) => {
    const next = owner.segments[i + 1];
    const low = from > segment.from ? from : segment.from;
    const high = next && addDays(next.from, -1) < to ? addDays(next.from, -1) : to;
    if (low <= high) dates.push(...(followsPay(segment) ? payDates(state, segment, low, high) : scheduleDates(segment.schedule, low, high)));
  });
  return dates;
}

function buildOccurrence(state, owner, original) {
  const id = occurrenceId(owner.id, original);
  const record = state.occurrences[id];
  const tx = indexOf(state).txByOccurrence.get(id) ?? null;
  const segment = segmentFor(owner, original);
  if (!segment) return null;
  const status = tx ? 'done' : record?.skipped ? 'skipped' : 'pending';
  if (status === 'pending' && isPausedOn(owner, original)) return null;
  let usual = original;
  if (followsPay(segment)) {
    const payday = findOccurrence(state, occurrenceId(segment.funding.sourceId, original));
    // While the income is paused there are no payments to take it from. A skipped payment is
    // different: the bill stays open and is flagged.
    if (status === 'pending' && !payday && !record?.payday) return null;
    usual = payday?.date ?? original;
  }
  return {
    id,
    owner,
    original,
    segment,
    status,
    tx,
    usual,
    date: record?.date ?? usual,
    amount: record?.amount ?? segment.amount,
    changed: record?.date != null || record?.amount != null || record?.payday != null,
  };
}

/** Occurrences whose due date (after any one-off move) falls inside [from, to]. */
export function occurrencesOf(state, owner, from, to) {
  const originals = new Set(originalDates(state, owner, from, to));
  const moved = [owner.id, ...followedSources(owner)].flatMap((id) => indexOf(state).recordsByOwner.get(id) ?? []);
  for (const record of moved) {
    if (record.date != null && record.date >= from && record.date <= to) {
      if (originalDates(state, owner, record.original, record.original).length) originals.add(record.original);
    }
  }
  return [...originals]
    .map((original) => buildOccurrence(state, owner, original))
    .filter((o) => o && o.date >= from && o.date <= to)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function findOccurrence(state, id) {
  const owner = findOwner(state, ownerIdOf(id));
  if (!owner) return null;
  const original = originalDateOf(id);
  if (!originalDates(state, owner, original, original).length) return null;
  return buildOccurrence(state, owner, original);
}

export const firstDate = (owner) => owner.segments[0].schedule.start;

/** The last original date already paid, received or skipped. History up to here is locked. */
export function lastResolvedDate(state, ownerId) {
  let last = null;
  // Bills that follow a source's paydays hold those paydays in place too.
  const owners = new Set([ownerId, ...state.bills.filter((b) => followedSources(b).includes(ownerId)).map((b) => b.id)]);
  const consider = (id) => {
    if (owners.has(ownerIdOf(id)) && (last === null || originalDateOf(id) > last)) last = originalDateOf(id);
  };
  for (const tx of state.transactions) if (tx.occurrenceId) consider(tx.occurrenceId);
  for (const record of Object.values(state.occurrences)) if (record.skipped) consider(occurrenceId(record.ownerId, record.original));
  return last;
}

/** Unresolved occurrences from the beginning, up to `limit` of them, ending no later than `to`. */
export function unresolved(state, owner, to, limit = Infinity) {
  const list = [];
  let from = FAR_PAST;
  // Walk forward in two-year steps so a daily schedule with no end stays cheap.
  let end = firstDate(owner) > from ? addDays(firstDate(owner), 730) : to;
  while (from <= to && list.length < limit) {
    const stop = end < to ? end : to;
    list.push(...occurrencesOf(state, owner, from, stop).filter((o) => o.status === 'pending'));
    from = addDays(stop, 1);
    end = addDays(stop, 730);
  }
  return list.slice(0, limit);
}

export function nextOccurrences(state, owner, today, limit = 1) {
  const horizon = monthEnd(addMonths(monthOf(today), 36));
  const start = firstDate(owner) > horizon ? firstDate(owner) : horizon;
  return unresolved(state, owner, start, limit);
}

// ---------------------------------------------------------- bill statuses

export const STATUS_LABELS = { overdue: 'Overdue', today: 'Due today', soon: 'Due soon', upcoming: 'Upcoming', paid: 'Paid', skipped: 'Skipped' };

export function billStatus(occurrence, today) {
  if (occurrence.status === 'done') return 'paid';
  if (occurrence.status === 'skipped') return 'skipped';
  const gap = diffDays(today, occurrence.date);
  if (gap < 0) return 'overdue';
  if (gap === 0) return 'today';
  return gap <= occurrence.owner.reminderDays ? 'soon' : 'upcoming';
}

/** Everything that still needs attention, oldest first, whichever month it came from. */
export function billAlerts(state, today) {
  return state.bills
    .flatMap((bill) => unresolved(state, bill, addDays(today, bill.reminderDays)))
    .map((o) => ({ ...o, alert: billStatus(o, today) }))
    .filter((o) => o.alert !== 'upcoming')
    .sort((a, b) => (a.date === b.date ? a.owner.name.localeCompare(b.owner.name) : a.date < b.date ? -1 : 1));
}

export const isCardBill = (bill) => bill.kind === 'card';

// ----------------------------------------------------------------- income

export function estimateIncome(occurrence, gross = occurrence.amount) {
  return estimateDeductions({ segment: occurrence.segment, gross, date: occurrence.date, original: occurrence.original });
}

/**
 * Paydays left out of the month a twice-a-month income began in, because tracking started after
 * them. They make that month's income look like half of what it is.
 */
export function missedPaydays(source) {
  const { schedule } = source.segments[0];
  return schedule.freq === 'semimonthly' ? patternDates(schedule, monthOf(schedule.start)).filter((d) => d < schedule.start) : [];
}

export const incomeInMonth = (state, month) =>
  state.incomeSources.flatMap((s) => occurrencesOf(state, s, monthStart(month), monthEnd(month)));

export const billsInMonth = (state, month) =>
  state.bills.flatMap((b) => occurrencesOf(state, b, monthStart(month), monthEnd(month)));

// --------------------------------------------------------------- accounts

const signed = (tx, accountId) => {
  switch (tx.kind) {
    case 'expense': return tx.accountId === accountId ? -tx.amount : 0;
    case 'income': return tx.accountId === accountId ? tx.net : 0;
    case 'adjustment': return tx.accountId === accountId ? tx.delta : 0;
    case 'transfer':
    case 'goal':
      return (tx.toAccountId === accountId ? tx.amount : 0) - (tx.fromAccountId === accountId ? tx.amount : 0);
    default: return 0;
  }
};

/** What an account holds. For a credit card this is negative while money is owed. */
export function accountBalance(state, account) {
  const opening = account.opening ?? 0;
  const start = account.type === 'card' ? -opening : opening;
  return state.transactions.reduce((total, tx) => total + signed(tx, account.id), start);
}
