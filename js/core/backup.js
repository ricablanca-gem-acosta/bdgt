// Structural checks for BDGT data. The same rules guard imports, loading and every save,
// so nothing can be written that a later visit would refuse to open.

import { isDate, isMonth, monthOf, todayKey } from './dates.js';
import { isAmount, sum } from './money.js';
import { PAYDAY, scheduleProblem } from './schedule.js';
import {
  ACCOUNT_TYPES, APP, DATA_VERSION, GOAL_STATUSES, INCOME_TYPES, UNPLANNED, findOwner, occurrenceId, originalDateOf, originalDates, ownerIdOf, upgradeState,
} from './model.js';
import { EVERY, FUNDING_RULES, SHARED } from './funding.js';
import { CHANGE_TYPES, HORIZONS } from './simulator.js';
import { DEDUCTION_TIMINGS, ITEMS, TIMINGS } from './payroll.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max = 2000) => typeof v === 'string' && v.length <= max;
const isName = (v) => isText(v, 200) && v.trim() !== '';
const oneOf = (pairs, v) => pairs.some(([key]) => key === v);
const isId = (v) => typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
const isFlag = (v) => typeof v === 'boolean';
const MAX_ERRORS = 20;

/** The bill or income source whose schedule really produces this occurrence ID. */
function scheduledOwner(state, id) {
  if (typeof id !== 'string' || !isDate(originalDateOf(id))) return null;
  const owner = findOwner(state, ownerIdOf(id));
  return owner && originalDates(state, owner, originalDateOf(id), originalDateOf(id)).length ? owner : null;
}

/** Returns a list of plain-language problems. An empty list means the data is sound. */
export function validateState(state) {
  const errors = [];
  const check = (ok, message) => {
    if (!ok && errors.length < MAX_ERRORS) errors.push(message);
    return Boolean(ok);
  };
  if (!check(isObject(state), 'The data is not an object.')) return errors;
  if (!check(state.version === DATA_VERSION, `Data version ${String(state.version)} is not supported.`)) return errors;
  const lists = ['categories', 'accounts', 'transactions', 'incomeSources', 'bills', 'goals', 'scenarios'];
  const shaped = lists.map((key) => check(Array.isArray(state[key]), `"${key}" must be a list.`)).every(Boolean)
    & ['prefs', 'occurrences', 'plans'].map((key) => check(isObject(state[key]), `"${key}" must be an object.`)).every(Boolean);
  if (!shaped) return errors;

  // IDs first: everything below resolves links through these sets.
  const ids = {};
  const seen = new Set();
  for (const key of lists) {
    ids[key] = new Set();
    state[key].forEach((item, i) => {
      const where = `${key}[${i + 1}]`;
      if (!check(isObject(item) && isId(item.id), `${where}: missing or invalid ID.`)) return;
      check(!seen.has(item.id), `${where}: the ID "${item.id}" is used more than once.`);
      seen.add(item.id);
      ids[key].add(item.id);
    });
  }
  if (errors.length) return errors;

  const optional = (test) => (v) => v === null || test(v);
  const account = optional((id) => ids.accounts.has(id));
  const money = (v, min = 0) => isAmount(v, { min });
  const each = (key, name, test) => state[key].forEach((item, i) => test(item, `${name} ${i + 1}${isName(item.name ?? item.label) ? ` (${item.name ?? item.label})` : ''}`));

  check(state.prefs.currency === 'PHP', 'Only Philippine pesos (PHP) are supported.');
  check(Number.isInteger(state.prefs.reminderDays) && state.prefs.reminderDays >= 0 && state.prefs.reminderDays <= 60, 'The default reminder must be 0 to 60 days.');
  check(state.prefs.lastBackup == null || isDate(state.prefs.lastBackup), 'The last backup date is invalid.');

  each('categories', 'Category', (c, at) => check(isName(c.name) && isFlag(c.archived), `${at}: needs a name.`));
  each('accounts', 'Account', (a, at) => {
    check(isName(a.name) && isFlag(a.archived), `${at}: needs a name.`);
    check(oneOf(ACCOUNT_TYPES, a.type), `${at}: unknown account type.`);
    check(a.opening === null || isAmount(a.opening, { min: -Infinity }), `${at}: invalid opening balance.`);
    check(isText(a.customType) && isText(a.notes), `${at}: invalid notes.`);
  });

  const checkOwner = (owner, at) => {
    check(isFlag(owner.archived) && isText(owner.notes), `${at}: invalid status or notes.`);
    check(account(owner.accountId), `${at}: links to an account that does not exist.`);
    const pauses = check(Array.isArray(owner.pauses), `${at}: invalid pause history.`) ? owner.pauses : [];
    for (const p of pauses) check(isObject(p) && isDate(p.from) && (p.to === null || (isDate(p.to) && p.to >= p.from)), `${at}: invalid pause dates.`);
    if (!check(Array.isArray(owner.segments) && owner.segments.length > 0, `${at}: has no schedule.`)) return;
    let previous = '';
    for (const s of owner.segments) {
      if (!check(isObject(s) && isDate(s.from) && s.from > previous, `${at}: schedule versions are out of order.`)) return;
      previous = s.from;
      const problem = scheduleProblem(s.schedule);
      check(!problem, `${at}: ${problem}`);
      check(money(s.amount), `${at}: invalid amount.`);
    }
  };

  each('bills', 'Bill', (b, at) => {
    check(isName(b.name), `${at}: needs a name.`);
    check(b.kind === 'expense' || b.kind === 'card', `${at}: unknown bill type.`);
    if (b.kind === 'expense') check(ids.categories.has(b.categoryId), `${at}: links to a category that does not exist.`);
    if (b.kind === 'card') check(ids.accounts.has(b.cardAccountId), `${at}: links to a credit card that does not exist.`);
    check(Number.isInteger(b.reminderDays) && b.reminderDays >= 0 && b.reminderDays <= 60, `${at}: the reminder must be 0 to 60 days.`);
    checkOwner(b, at);
    for (const s of Array.isArray(b.segments) ? b.segments : []) {
      check(isFlag(s?.variable), `${at}: invalid amount type.`);
      const funding = s?.funding ?? null;
      const funded = funding === null || (b.kind === 'expense' && isObject(funding) && ids.incomeSources.has(funding.sourceId) && oneOf(FUNDING_RULES, funding.rule));
      check(funded, `${at}: is paid from income that does not exist.`);
      check((funding?.rule === EVERY) === (s?.schedule?.freq === PAYDAY), `${at}: its schedule does not match the income that pays it.`);
    }
  });

  each('incomeSources', 'Income source', (s, at) => {
    check(isName(s.label), `${at}: needs a label.`);
    check(oneOf(INCOME_TYPES, s.type) && isText(s.customType), `${at}: unknown income type.`);
    checkOwner(s, at);
    for (const seg of Array.isArray(s.segments) ? s.segments : []) {
      if (!isObject(seg)) continue;
      check(seg.schedule?.freq !== PAYDAY, `${at}: needs a schedule of its own.`);
      check(seg.basis === 'gross' || seg.basis === 'net', `${at}: must be gross or take-home.`);
      if (check(Array.isArray(seg.deductions), `${at}: invalid deductions.`)) {
        for (const d of seg.deductions) {
          const ok = isObject(d) && isId(d.id) && isName(d.name) && oneOf(DEDUCTION_TIMINGS, d.timing) && (d.kind === 'fixed' ? money(d.value) : d.kind === 'percent' && Number.isInteger(d.value) && d.value >= 0 && d.value <= 10_000);
          check(ok, `${at}: has an invalid deduction.`);
        }
      }
      if (seg.preset !== null) {
        const p = seg.preset;
        const ok = isObject(p) && isObject(p.items) && oneOf(TIMINGS, p.timing)
          && (p.monthlyBasic === null || money(p.monthlyBasic)) && money(p.nonTaxable)
          && ITEMS.every(([key]) => isObject(p.items[key]) && isFlag(p.items[key].enabled) && (p.items[key].override === null || money(p.items[key].override)));
        check(ok, `${at}: has invalid payroll settings.`);
      }
    }
  });

  each('goals', 'Goal', (g, at) => {
    check(isName(g.name), `${at}: needs a name.`);
    check(money(g.target, 1), `${at}: the target must be more than zero.`);
    check(money(g.starting) && money(g.monthly), `${at}: invalid savings amounts.`);
    check(g.targetDate === null || isDate(g.targetDate), `${at}: invalid target date.`);
    check(g.start === null || isMonth(g.start), `${at}: invalid start month.`);
    check([1, 2, 3].includes(g.priority) && oneOf(GOAL_STATUSES, g.status) && isText(g.notes), `${at}: invalid priority or status.`);
    check(account(g.accountId), `${at}: links to an account that does not exist.`);
  });
  if (errors.length) return errors;

  const linked = new Set();
  const receipts = new Map(state.transactions.filter((tx) => tx.kind === 'income').map((tx) => [tx.id, { ...tx, left: tx.net }]));
  each('transactions', 'Transaction', (tx, at) => {
    check(isDate(tx.date), `${at}: invalid date.`);
    check(tx.createdAt == null || Number.isFinite(tx.createdAt), `${at}: invalid creation time.`);
    if (tx.occurrenceId != null) {
      const owner = scheduledOwner(state, tx.occurrenceId);
      const fits = owner && (tx.kind === 'income' ? ids.incomeSources.has(owner.id) : ids.bills.has(owner.id) && tx.kind === (owner.kind === 'card' ? 'transfer' : 'expense'));
      check(fits, `${at}: links to a scheduled item that does not exist.`);
      check(!linked.has(tx.occurrenceId), `${at}: the same scheduled item is paid or received twice.`);
      linked.add(tx.occurrenceId);
    }
    switch (tx.kind) {
      case 'expense':
        check(money(tx.amount, 1), `${at}: invalid amount.`);
        check(ids.categories.has(tx.categoryId), `${at}: links to a category that does not exist.`);
        check(account(tx.accountId), `${at}: links to an account that does not exist.`);
        check(isText(tx.description), `${at}: invalid description.`);
        if (tx.receiptId != null) {
          const receipt = receipts.get(tx.receiptId);
          if (!check(receipt, `${at}: is paid from an income receipt that does not exist.`)) break;
          check(isDate(tx.date) && isDate(receipt.date) && monthOf(tx.date) === monthOf(receipt.date), `${at}: is in a different month from the income that pays it.`);
          receipt.left -= tx.amount;
          check(receipt.left >= 0, `${at}: the income that pays this does not cover it.`);
        }
        break;
      case 'income': {
        check(ids.incomeSources.has(tx.sourceId), `${at}: links to an income source that does not exist.`);
        check(account(tx.accountId), `${at}: links to an account that does not exist.`);
        check(isText(tx.notes) && isName(tx.label), `${at}: invalid label or notes.`);
        const deductions = Array.isArray(tx.deductions) ? tx.deductions : [null];
        const ok = deductions.every((d) => isObject(d) && isName(d.name) && money(d.amount));
        if (!check(ok && money(tx.net) && (tx.gross === null || money(tx.gross)), `${at}: invalid income amounts.`)) break;
        check(tx.gross === null ? deductions.length === 0 : tx.gross - sum(deductions, (d) => d.amount) === tx.net, `${at}: gross less deductions does not equal take-home pay.`);
        break;
      }
      case 'transfer':
        check(money(tx.amount, 1), `${at}: invalid amount.`);
        check(account(tx.fromAccountId) && ids.accounts.has(tx.toAccountId) && tx.fromAccountId !== tx.toAccountId, `${at}: needs two different accounts that exist.`);
        check(isText(tx.description), `${at}: invalid description.`);
        break;
      case 'adjustment':
        check(ids.accounts.has(tx.accountId), `${at}: links to an account that does not exist.`);
        check(isAmount(tx.delta, { min: -Infinity }) && tx.delta !== 0 && isText(tx.description), `${at}: invalid correction.`);
        break;
      case 'goal':
        check(ids.goals.has(tx.goalId), `${at}: links to a goal that does not exist.`);
        check(['contribution', 'extra', 'withdrawal'].includes(tx.type) && money(tx.amount, 1) && isText(tx.notes), `${at}: invalid goal entry.`);
        check(account(tx.fromAccountId) && account(tx.toAccountId), `${at}: links to an account that does not exist.`);
        check(tx.fromAccountId === null || tx.fromAccountId !== tx.toAccountId, `${at}: needs two different accounts.`);
        break;
      default:
        check(false, `${at}: unknown transaction type.`);
    }
  });

  const paydayOk = (id, payday) => payday === null
    || (ids.bills.has(ownerIdOf(id)) && (payday === SHARED || (typeof payday === 'string' && ids.incomeSources.has(ownerIdOf(payday)) && isDate(originalDateOf(payday)))));
  for (const [id, r] of Object.entries(state.occurrences)) {
    const ok = isObject(r) && isDate(r.original) && occurrenceId(r.ownerId, r.original) === id && (ids.bills.has(ownerIdOf(id)) || ids.incomeSources.has(ownerIdOf(id)));
    if (!check(ok, `Scheduled item "${id}" has no matching bill or income source.`)) continue;
    check(isFlag(r.skipped) && (r.date === null || isDate(r.date)) && (r.amount === null || money(r.amount)) && paydayOk(id, r.payday ?? null), `Scheduled item "${id}" has invalid changes.`);
    check(!(r.skipped && linked.has(id)), `Scheduled item "${id}" is both skipped and paid.`);
  }

  const checkPlan = (plan, at) => {
    if (!check(isObject(plan), `${at}: invalid plan.`)) return;
    for (const [id, p] of Object.entries(plan)) {
      check(id === UNPLANNED || ids.categories.has(id), `${at}: plans for a category that does not exist.`);
      check(isObject(p) && (p.planned == null || money(p.planned)) && (p.limit == null || money(p.limit)), `${at}: invalid planned amount.`);
    }
  };
  checkPlan(state.plans.base, 'Monthly plan');
  if (check(isObject(state.plans.months), 'Monthly plan overrides are invalid.')) {
    for (const [month, plan] of Object.entries(state.plans.months)) {
      check(isMonth(month), 'A monthly plan has an invalid month.');
      checkPlan(plan, `Plan for ${month}`);
    }
  }
  if (check(isObject(state.plans.starts), 'Plan changes are invalid.')) {
    for (const [month, plan] of Object.entries(state.plans.starts)) {
      check(isMonth(month), 'A plan change has an invalid month.');
      checkPlan(plan, `Plan change from ${month}`);
    }
  }

  each('scenarios', 'Scenario', (s, at) => {
    check(isName(s.name) && isMonth(s.startMonth) && HORIZONS.includes(s.horizon) && isAmount(s.opening, { min: -Infinity }), `${at}: invalid settings.`);
    if (!check(Array.isArray(s.changes), `${at}: invalid changes.`)) return;
    for (const c of s.changes) {
      const type = isObject(c) && Object.hasOwn(CHANGE_TYPES, c.type) ? CHANGE_TYPES[c.type] : null;
      if (!check(type && isId(c.id), `${at}: unknown type of change.`)) continue;
      check(isDate(c.from) && (c.to === null || (isDate(c.to) && c.to >= c.from)), `${at}: a change has invalid dates.`);
      check(isAmount(c.amount, { min: type.signed ? -Infinity : 0 }) && isText(c.note), `${at}: a change has an invalid amount.`);
      if (type.target) check(ids[type.target].has(c.targetId) || (type.targetOptional && c.targetId === null), `${at}: a change links to an item that does not exist.`);
    }
  });
  return errors;
}

// ------------------------------------------------------------ JSON backup

export const BACKUP_FORMAT = 'bdgt-backup';

export function exportDocument(state, now = new Date()) {
  return JSON.stringify({ app: APP, format: BACKUP_FORMAT, version: DATA_VERSION, exportedAt: now.toISOString(), data: state }, null, 2);
}

/** Read a backup without touching current data: { state, summary, exportedOn } or { errors }. */
export function readBackup(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { errors: ['This file is not valid JSON.'] };
  }
  if (!isObject(doc) || doc.format !== BACKUP_FORMAT || !isObject(doc.data)) return { errors: ['This file is not a BDGT backup.'] };
  if (!Number.isInteger(doc.version) || doc.version < 1 || doc.version > DATA_VERSION) {
    return { errors: [`This backup uses version ${String(doc.version)}. This copy of BDGT can read versions 1 to ${DATA_VERSION}.`] };
  }
  const state = upgradeState(doc.data);
  const errors = validateState(state);
  if (errors.length) return { errors };
  return { state, summary: summarize(state), exportedOn: Number.isNaN(Date.parse(doc.exportedAt)) ? null : todayKey(new Date(doc.exportedAt)) };
}

export function summarize(state) {
  const count = (kind) => state.transactions.filter((tx) => tx.kind === kind).length;
  const dates = state.transactions.map((tx) => tx.date).sort();
  return {
    rows: [
      ['Expenses', count('expense')],
      ['Paid directly from income', state.transactions.filter((tx) => tx.receiptId).length],
      ['Income receipts', count('income')],
      ['Transfers and corrections', count('transfer') + count('adjustment')],
      ['Goal entries', count('goal')],
      ['Categories', state.categories.length],
      ['Accounts', state.accounts.length],
      ['Income sources', state.incomeSources.length],
      ['Bills', state.bills.length],
      ['Goals', state.goals.length],
      ['Saved scenarios', state.scenarios.length],
    ],
    first: dates[0] ?? null,
    last: dates.at(-1) ?? null,
  };
}
