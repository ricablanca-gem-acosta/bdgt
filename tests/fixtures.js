// Fictional data builders shared by the tests.
import { emptyState } from '../js/core/model.js';
import * as act from '../js/core/actions.js';

export const P = (pesos) => Math.round(pesos * 100);
export const TODAY = '2026-06-15';

export const monthly = (start, extra = {}) => ({ freq: 'monthly', start, end: null, ...extra });
export const once = (start) => ({ freq: 'once', start, end: null });

export function household() {
  return emptyState();
}

export function bill(state, over = {}) {
  return act.saveBill(state, {
    name: 'Internet', kind: 'expense', categoryId: 'cat_utilities', accountId: null, reminderDays: 3, notes: '',
    amount: P(3000), variable: false, schedule: monthly('2026-06-20'), ...over,
  });
}

export function income(state, { segment = {}, ...over } = {}) {
  return act.saveIncomeSource(state, {
    label: 'Day job', type: 'salary', customType: '', accountId: null, notes: '',
    segment: { basis: 'net', amount: P(20000), schedule: monthly('2026-06-01'), deductions: [], preset: null, ...segment },
    ...over,
  });
}

export function goal(state, over = {}) {
  return act.saveGoal(state, { name: 'Emergency fund', target: P(100000), starting: 0, monthly: P(2000), targetDate: null, priority: 2, status: 'active', accountId: null, notes: '', ...over });
}

export function account(state, name, type = 'bank', opening = null) {
  return act.saveAccount(state, { name, type, customType: '', opening, notes: '' });
}

export function spend(state, amount, over = {}, today = TODAY) {
  return act.addExpense(state, { amount, date: today, categoryId: 'cat_food', accountId: null, description: '', ...over }, today);
}

/** An in-memory stand-in for localStorage. Set `broken` to make every write fail. */
export function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    broken: false,
    getItem: (k) => data.get(k) ?? null,
    setItem(k, v) {
      if (this.broken) throw new Error('QuotaExceededError');
      data.set(k, String(v));
    },
    data,
  };
}
