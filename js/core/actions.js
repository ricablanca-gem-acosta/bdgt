// Every change a person can make. Each function edits a draft of the data and throws a
// UserError with a plain message when the change is not allowed. The store discards the
// draft on any error, so a rejected change leaves everything as it was.

import { addDays, formatDate, isDate, maxDate, minDate } from './dates.js';
import { formatMoney, isAmount, sum } from './money.js';
import { normalizeSchedule, scheduleProblem } from './schedule.js';
import {
  FAR_PAST, accountBalance, byId, clone, findOccurrence, findOwner, indexOf, isCardBill, lastResolvedDate, occurrenceId,
  originalDates, originalDateOf, ownerIdOf, uid,
} from './model.js';
import { goalSaved } from './budget.js';

export class UserError extends Error {}
const fail = (message) => { throw new UserError(message); };

const requireAmount = (amount, message = 'Enter an amount greater than zero.') => (isAmount(amount, { min: 1 }) ? amount : fail(message));
const requireName = (name, message) => (String(name ?? '').trim() || fail(message));
function requireDate(date, today) {
  if (!isDate(date)) fail('Enter a valid date.');
  if (date > today) fail('Use today or an earlier date. For something coming up, add a bill, expected income or a monthly plan.');
  return date;
}
const requireAccount = (draft, id) => (!id ? null : byId(draft.accounts, id) ? id : fail('Choose an account from the list.'));
const requireItem = (list, id, message) => byId(list, id) ?? fail(message);
const addTx = (draft, tx) => {
  const record = { id: uid('tx'), createdAt: Date.now(), ...tx };
  draft.transactions.push(record);
  return record;
};
const findTx = (draft, id, kind) => {
  const tx = byId(draft.transactions, id);
  return tx && (!kind || tx.kind === kind) ? tx : fail('That entry no longer exists.');
};

// --------------------------------------------------------------- expenses

function expenseFields(draft, input, today) {
  requireItem(draft.categories, input.categoryId, 'Choose a category.');
  return {
    amount: requireAmount(input.amount),
    date: requireDate(input.date, today),
    categoryId: input.categoryId,
    accountId: requireAccount(draft, input.accountId),
    description: String(input.description ?? '').trim(),
  };
}

export const addExpense = (draft, input, today) => addTx(draft, { kind: 'expense', occurrenceId: null, ...expenseFields(draft, input, today) });

export function updateExpense(draft, id, input, today) {
  return Object.assign(findTx(draft, id, 'expense'), expenseFields(draft, input, today));
}

/** Deleting a linked payment or receipt reopens its scheduled item, because "paid" is derived from the link. */
export function deleteTransaction(draft, id) {
  findTx(draft, id);
  draft.transactions = draft.transactions.filter((tx) => tx.id !== id);
}

// ------------------------------------------------------------- scheduling

const recordFor = (draft, id) => {
  draft.occurrences[id] ??= { ownerId: ownerIdOf(id), original: originalDateOf(id), skipped: false, date: null, amount: null };
  return draft.occurrences[id];
};
const tidyRecord = (draft, id) => {
  const r = draft.occurrences[id];
  if (r && !r.skipped && r.date === null && r.amount === null) delete draft.occurrences[id];
};

function pendingOccurrence(draft, id) {
  const o = findOccurrence(draft, id) ?? fail('That scheduled item no longer exists.');
  if (o.status === 'done') fail('That item is already recorded.');
  return o;
}

export function skipOccurrence(draft, id, skipped = true) {
  pendingOccurrence(draft, id);
  recordFor(draft, id).skipped = skipped;
  tidyRecord(draft, id);
}

/** Move or re-price a single occurrence. The rest of the schedule is untouched. */
export function changeOccurrence(draft, id, { date, amount }) {
  const o = pendingOccurrence(draft, id);
  if (!isDate(date)) fail('Enter a valid date.');
  if (!isAmount(amount)) fail('Enter a valid amount.');
  const record = recordFor(draft, id);
  record.date = date === o.original ? null : date;
  record.amount = amount === o.segment.amount ? null : amount;
  tidyRecord(draft, id);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** True when `data` would produce exactly what `segment` already does from `applyFrom` on. */
function isUnchanged(segment, data, applyFrom) {
  const { from: _from, schedule: oldSchedule, ...oldRest } = segment;
  const { schedule, ...rest } = data;
  return same(oldRest, rest)
    && same({ ...oldSchedule, start: null }, { ...schedule, start: null })
    && (schedule.start === oldSchedule.start || schedule.start === applyFrom);
}

/**
 * Start a new version of a schedule from one occurrence onwards. Earlier occurrences,
 * and anything already paid, received or skipped, keep the version they were made with.
 */
function applySegment(draft, owner, input, applyFrom) {
  const problem = scheduleProblem(input.schedule);
  if (problem) fail(problem);
  const data = { ...input, schedule: normalizeSchedule(input.schedule) };
  const start = data.schedule.start;
  if (!owner.segments.length) {
    owner.segments.push({ from: start, ...data });
    return;
  }
  const current = (applyFrom && owner.segments.filter((s) => s.from <= applyFrom).at(-1)) || owner.segments.at(-1);
  if (isUnchanged(current, data, applyFrom)) return;

  const locked = lastResolvedDate(draft, owner.id);
  const from = applyFrom ? minDate(applyFrom, start) : start;
  if (locked && from <= locked) fail(`The item dated ${formatDate(locked)} is already settled. Choose a date after it.`);
  if (applyFrom) {
    const previous = originalDates(owner, FAR_PAST, addDays(applyFrom, -1)).at(-1);
    if (previous && start <= previous) fail(`Choose a date after the previous item on ${formatDate(previous)}.`);
  }
  const earlier = owner.segments.filter((s) => s.from < from);
  const producedAny = earlier.length > 0 && originalDates({ segments: earlier }, FAR_PAST, addDays(from, -1)).length > 0;
  owner.segments = [...(producedAny ? earlier : []), { from, ...data }];
  for (const [id, record] of Object.entries(draft.occurrences)) {
    if (record.ownerId === owner.id && record.original >= from) delete draft.occurrences[id];
  }
}

export function setPaused(draft, ownerId, paused, today) {
  const owner = findOwner(draft, ownerId) ?? fail('That item no longer exists.');
  const open = owner.pauses.find((p) => p.to === null);
  if (paused && !open) owner.pauses.push({ from: today, to: null });
  if (!paused && open) {
    open.to = maxDate(open.from, today);
    if (open.from === open.to) owner.pauses = owner.pauses.filter((p) => p !== open);
  }
}

export function setArchived(draft, ownerId, archived, today) {
  setPaused(draft, ownerId, archived, today);
  findOwner(draft, ownerId).archived = archived;
}

export const isPaused = (owner) => owner.pauses.some((p) => p.to === null);
const usedByScenario = (draft, id) => draft.scenarios.some((s) => s.changes.some((c) => c.targetId === id));
const hasHistory = (draft, ownerId) => lastResolvedDate(draft, ownerId) !== null;
export const canDelete = (state, ownerId) => !hasHistory(state, ownerId) && !usedByScenario(state, ownerId);

function dropOwner(draft, list, ownerId) {
  draft[list] = draft[list].filter((item) => item.id !== ownerId);
  for (const [id, record] of Object.entries(draft.occurrences)) if (record.ownerId === ownerId) delete draft.occurrences[id];
}

// ------------------------------------------------------------------ bills

export function saveBill(draft, input) {
  const name = requireName(input.name, 'Give the bill a name.');
  if (input.kind === 'card') {
    const card = byId(draft.accounts, input.cardAccountId);
    if (card?.type !== 'card') fail('Choose the credit card this pays.');
    if (input.accountId === card.id) fail('Pay the card from a different account.');
  } else {
    requireItem(draft.categories, input.categoryId, 'Choose a category.');
  }
  if (!isAmount(input.amount, { min: input.variable ? 0 : 1 })) fail('Enter an amount greater than zero.');
  if (!Number.isInteger(input.reminderDays) || input.reminderDays < 0 || input.reminderDays > 60) fail('Choose a reminder from 0 to 60 days.');

  let bill = input.id ? requireItem(draft.bills, input.id, 'That bill no longer exists.') : null;
  if (bill && bill.kind !== input.kind && hasHistory(draft, bill.id)) fail('A bill with past payments cannot change type. Add a new bill instead.');
  if (!bill) {
    bill = { id: uid('bill'), archived: false, pauses: [], segments: [] };
    draft.bills.push(bill);
  }
  Object.assign(bill, {
    name,
    kind: input.kind,
    categoryId: input.kind === 'card' ? null : input.categoryId,
    cardAccountId: input.kind === 'card' ? input.cardAccountId : null,
    accountId: requireAccount(draft, input.accountId),
    reminderDays: input.reminderDays,
    notes: String(input.notes ?? '').trim(),
  });
  applySegment(draft, bill, { amount: input.amount, variable: Boolean(input.variable), schedule: input.schedule }, input.applyFrom);
  return bill;
}

export function deleteBill(draft, id) {
  if (!canDelete(draft, id)) fail('This bill has history, so it can only be archived.');
  dropOwner(draft, 'bills', id);
}

/**
 * Pay one occurrence. If it already has a payment, that payment is returned unchanged,
 * so a double tap, a reload or a second tab can never pay twice.
 */
export function payBill(draft, id, input, today) {
  const existing = indexOf(draft).txByOccurrence.get(id);
  if (existing) return existing;
  const o = findOccurrence(draft, id) ?? fail('That bill is no longer due.');
  const base = { amount: requireAmount(input.amount), date: requireDate(input.date, today), occurrenceId: id };
  const accountId = requireAccount(draft, input.accountId);
  if (draft.occurrences[id]) {
    draft.occurrences[id].skipped = false;
    tidyRecord(draft, id);
  }
  if (isCardBill(o.owner)) {
    if (accountId === o.owner.cardAccountId) fail('Pay the card from a different account.');
    return addTx(draft, { kind: 'transfer', ...base, fromAccountId: accountId, toAccountId: o.owner.cardAccountId, description: o.owner.name });
  }
  return addTx(draft, { kind: 'expense', ...base, categoryId: o.owner.categoryId, accountId, description: o.owner.name });
}

/** Entries that could settle this occurrence: unlinked expenses, or transfers to the same card. */
export const linkCandidates = (state, occurrence) =>
  state.transactions
    .filter((tx) => !tx.occurrenceId && (isCardBill(occurrence.owner) ? tx.kind === 'transfer' && tx.toAccountId === occurrence.owner.cardAccountId : tx.kind === 'expense'))
    .sort((a, b) => (a.date < b.date ? 1 : -1));

export function linkPayment(draft, id, txId) {
  const o = findOccurrence(draft, id) ?? fail('That bill is no longer due.');
  if (o.status === 'done') fail('That bill is already paid.');
  const tx = linkCandidates(draft, o).find((t) => t.id === txId) ?? fail('Choose an entry that is not linked to another bill.');
  if (draft.occurrences[id]) {
    draft.occurrences[id].skipped = false;
    tidyRecord(draft, id);
  }
  tx.occurrenceId = id;
  return tx;
}

export function unlinkPayment(draft, txId) {
  const tx = findTx(draft, txId);
  if (tx.kind === 'income') fail('A receipt stays with its income source. Delete it instead.');
  tx.occurrenceId = null;
  return tx;
}

// ----------------------------------------------------------------- income

export function saveIncomeSource(draft, input) {
  const label = requireName(input.label, 'Give this income a label.');
  requireAmount(input.segment.amount);
  let source = input.id ? requireItem(draft.incomeSources, input.id, 'That income source no longer exists.') : null;
  if (!source) {
    source = { id: uid('inc'), archived: false, pauses: [], segments: [] };
    draft.incomeSources.push(source);
  }
  Object.assign(source, {
    label,
    type: input.type,
    customType: String(input.customType ?? '').trim(),
    accountId: requireAccount(draft, input.accountId),
    notes: String(input.notes ?? '').trim(),
  });
  const { basis, amount, schedule, deductions, preset } = clone(input.segment);
  const net = basis === 'net';
  applySegment(draft, source, { basis, amount, schedule, deductions: net ? [] : deductions, preset: net ? null : preset }, input.applyFrom);
  return source;
}

function receiptFields(draft, input, today) {
  const net = input.gross === null ? input.net : input.gross - sum(input.deductions, (d) => d.amount);
  if (input.gross !== null) requireAmount(input.gross);
  for (const d of input.deductions) {
    requireName(d.name, 'Name each deduction.');
    if (!isAmount(d.amount)) fail('Enter a valid amount for each deduction.');
  }
  if (net < 0) fail('Deductions are more than the gross amount.');
  if (input.gross === null) requireAmount(net);
  return {
    date: requireDate(input.date, today),
    gross: input.gross,
    deductions: input.gross === null ? [] : input.deductions.map((d) => ({ name: d.name.trim(), amount: d.amount, estimated: Boolean(d.estimated) })),
    net,
    accountId: requireAccount(draft, input.accountId),
    notes: String(input.notes ?? '').trim(),
  };
}

/** Confirm an expected payment. Like bills, an occurrence can only ever have one receipt. */
export function confirmIncome(draft, id, input, today) {
  const existing = indexOf(draft).txByOccurrence.get(id);
  if (existing) return existing;
  const o = findOccurrence(draft, id) ?? fail('That payment is no longer expected.');
  const fields = receiptFields(draft, input, today);
  if (draft.occurrences[id]) {
    draft.occurrences[id].skipped = false;
    tidyRecord(draft, id);
  }
  return addTx(draft, { kind: 'income', sourceId: o.owner.id, label: o.owner.label, occurrenceId: id, ...fields });
}

export function updateReceipt(draft, txId, input, today) {
  return Object.assign(findTx(draft, txId, 'income'), receiptFields(draft, input, today));
}

/** Remove a source. Past receipts are kept, so a source that has any is retired instead of erased. */
export function removeIncomeSource(draft, id) {
  const source = requireItem(draft.incomeSources, id, 'That income source no longer exists.');
  if (canDelete(draft, id)) {
    dropOwner(draft, 'incomeSources', id);
    return;
  }
  source.archived = true;
  source.pauses = [{ from: FAR_PAST, to: null }];
}

// --------------------------------------------------------------- accounts

export function saveAccount(draft, input) {
  const fields = {
    name: requireName(input.name, 'Give the account a name.'),
    type: input.type,
    customType: String(input.customType ?? '').trim(),
    opening: input.opening,
    notes: String(input.notes ?? '').trim(),
  };
  if (input.id) return Object.assign(requireItem(draft.accounts, input.id, 'That account no longer exists.'), fields);
  const account = { id: uid('acc'), archived: false, ...fields };
  draft.accounts.push(account);
  return account;
}

const accountInUse = (state, id) =>
  state.transactions.some((tx) => [tx.accountId, tx.fromAccountId, tx.toAccountId].includes(id))
  || [...state.bills, ...state.incomeSources, ...state.goals].some((x) => x.accountId === id || x.cardAccountId === id);
export const canDeleteAccount = (state, id) => !accountInUse(state, id);

export function deleteAccount(draft, id) {
  if (accountInUse(draft, id)) fail('This account is in use, so it can only be archived.');
  draft.accounts = draft.accounts.filter((a) => a.id !== id);
}

export const archiveAccount = (draft, id, archived) => {
  requireItem(draft.accounts, id, 'That account no longer exists.').archived = archived;
};

/** Record what an account really holds. Only the balance moves; income and spending do not. */
export function correctBalance(draft, accountId, actual, date, today) {
  const account = requireItem(draft.accounts, accountId, 'Choose an account.');
  if (!isAmount(actual, { min: -Infinity })) fail('Enter a valid balance.');
  const delta = actual - accountBalance(draft, account);
  if (delta === 0) return null;
  return addTx(draft, { kind: 'adjustment', accountId, delta, date: requireDate(date, today), description: 'Balance correction' });
}

function transferFields(draft, input, today) {
  const toAccountId = requireAccount(draft, input.toAccountId) ?? fail('Choose the account the money goes to.');
  const fromAccountId = requireAccount(draft, input.fromAccountId);
  if (fromAccountId === toAccountId) fail('Choose two different accounts.');
  return { amount: requireAmount(input.amount), date: requireDate(input.date, today), fromAccountId, toAccountId, description: String(input.description ?? '').trim() };
}
export const addTransfer = (draft, input, today) => addTx(draft, { kind: 'transfer', occurrenceId: null, ...transferFields(draft, input, today) });
export function updateTransfer(draft, id, input, today) {
  const tx = findTx(draft, id, 'transfer');
  const fields = transferFields(draft, input, today);
  if (tx.occurrenceId && fields.toAccountId !== tx.toAccountId) fail('This settles a credit card bill, so it must go to that card.');
  return Object.assign(tx, fields);
}

// ------------------------------------------------------------------ goals

export function saveGoal(draft, input) {
  const fields = {
    name: requireName(input.name, 'Give the goal a name.'),
    target: requireAmount(input.target, 'Enter a target greater than zero.'),
    starting: isAmount(input.starting) ? input.starting : fail('Enter valid starting savings.'),
    monthly: isAmount(input.monthly) ? input.monthly : fail('Enter a valid monthly contribution.'),
    targetDate: input.targetDate ? (isDate(input.targetDate) ? input.targetDate : fail('Enter a valid target date.')) : null,
    priority: input.priority,
    status: input.status,
    accountId: requireAccount(draft, input.accountId),
    notes: String(input.notes ?? '').trim(),
  };
  if (input.id) return Object.assign(requireItem(draft.goals, input.id, 'That goal no longer exists.'), fields);
  const goal = { id: uid('goal'), ...fields };
  draft.goals.push(goal);
  return goal;
}

function goalFields(draft, input, today, replacing = null) {
  const goal = requireItem(draft.goals, input.goalId, 'Choose a goal.');
  const amount = requireAmount(input.amount);
  const before = goalSaved({ ...draft, transactions: draft.transactions.filter((tx) => tx !== replacing) }, goal);
  if (input.type === 'withdrawal' && amount > before) fail(`This goal has ${formatMoney(before)} saved.`);
  const fromAccountId = requireAccount(draft, input.fromAccountId);
  const toAccountId = requireAccount(draft, input.toAccountId);
  if (fromAccountId && fromAccountId === toAccountId) fail('Choose two different accounts, or leave one unspecified.');
  return { goalId: goal.id, type: input.type, amount, date: requireDate(input.date, today), fromAccountId, toAccountId, notes: String(input.notes ?? '').trim() };
}
/** A contribution and the transfer behind it are one record, so spendable funds drop once. */
export const addGoalEntry = (draft, input, today) => addTx(draft, { kind: 'goal', ...goalFields(draft, input, today) });
export function updateGoalEntry(draft, id, input, today) {
  const tx = findTx(draft, id, 'goal');
  return Object.assign(tx, goalFields(draft, input, today, tx));
}

export const canDeleteGoal = (state, id) => !state.transactions.some((tx) => tx.goalId === id) && !usedByScenario(state, id);
export function deleteGoal(draft, id) {
  if (!canDeleteGoal(draft, id)) fail('This goal has history. Mark it completed or paused instead.');
  draft.goals = draft.goals.filter((g) => g.id !== id);
}

// --------------------------------------------------- categories and plans

function uniqueCategoryName(draft, name, exceptId = null) {
  const clean = requireName(name, 'Give the category a name.');
  if (draft.categories.some((c) => c.id !== exceptId && c.name.toLowerCase() === clean.toLowerCase())) fail(`There is already a category called ${clean}.`);
  return clean;
}
export function addCategory(draft, name) {
  const category = { id: uid('cat'), name: uniqueCategoryName(draft, name), archived: false };
  draft.categories.push(category);
  return category;
}
export function renameCategory(draft, id, name) {
  requireItem(draft.categories, id, 'That category no longer exists.').name = uniqueCategoryName(draft, name, id);
}
export function archiveCategory(draft, id, archived) {
  requireItem(draft.categories, id, 'That category no longer exists.').archived = archived;
  if (!draft.categories.some((c) => !c.archived)) fail('Keep at least one category active.');
}
/** Move a category one place among the ones on screen, skipping over archived ones. */
export function moveCategory(draft, id, step) {
  const list = draft.categories;
  const from = list.findIndex((c) => c.id === id);
  let to = from + step;
  while (list[to]?.archived) to += step;
  if (from < 0 || !list[to]) return;
  [list[from], list[to]] = [list[to], list[from]];
}

export function setPlan(draft, month, categoryId, { planned, limit }) {
  for (const value of [planned, limit]) if (value !== null && !isAmount(value)) fail('Enter a valid amount, or leave it blank.');
  if (month) {
    draft.plans.months[month] ??= {};
    draft.plans.months[month][categoryId] = { planned, limit };
  } else if (planned === null && limit === null) {
    delete draft.plans.base[categoryId];
  } else {
    draft.plans.base[categoryId] = { planned, limit };
  }
}
export function clearMonthPlan(draft, month, categoryId) {
  const plan = draft.plans.months[month];
  if (!plan) return;
  delete plan[categoryId];
  if (!Object.keys(plan).length) delete draft.plans.months[month];
}

// -------------------------------------------------------------- scenarios

export function saveScenario(draft, scenario) {
  const record = { ...clone(scenario), id: scenario.id ?? uid('sim'), name: requireName(scenario.name, 'Name this scenario.') };
  if (draft.scenarios.some((s) => s.id !== record.id && s.name.toLowerCase() === record.name.toLowerCase())) fail(`There is already a scenario called ${record.name}.`);
  const at = draft.scenarios.findIndex((s) => s.id === record.id);
  if (at < 0) draft.scenarios.push(record);
  else draft.scenarios[at] = record;
  return record;
}
export const deleteScenario = (draft, id) => {
  draft.scenarios = draft.scenarios.filter((s) => s.id !== id);
};

export { occurrenceId };
