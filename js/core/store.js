// Holds the live data and keeps it in this browser's localStorage.

import { clone, emptyState, seal, upgradeState } from './model.js';
import { readBackup, validateState } from './backup.js';
import { UserError } from './actions.js';

export const STORAGE_KEY = 'bdgt:data';

/**
 * status.kind is one of:
 *   'ok'       saved normally
 *   'unsaved'  storage failed; current work is only in memory
 *   'blocked'  stored data could not be read, so it is left alone until the person decides
 */
export function createStore(storage) {
  let raw = null;
  let status = { kind: 'ok' };
  let state = seal(emptyState());
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => fn(state));

  function adopt(text) {
    const problems = [];
    let data = null;
    try {
      data = upgradeState(JSON.parse(text));
      problems.push(...validateState(data));
    } catch {
      problems.push('The saved data is not valid JSON.');
    }
    if (problems.length) {
      status = { kind: 'blocked', problems, raw: text };
      return;
    }
    raw = text;
    state = seal(data);
    if (status.kind === 'blocked') status = { kind: 'ok' };
  }

  function load() {
    try {
      const text = storage.getItem(STORAGE_KEY);
      if (text !== null) adopt(text);
    } catch {
      status = { kind: 'unsaved' };
    }
  }

  function persist(next) {
    if (status.kind === 'blocked') return;
    try {
      const text = JSON.stringify(next);
      storage.setItem(STORAGE_KEY, text);
      raw = text;
      status = { kind: 'ok' };
    } catch {
      status = { kind: 'unsaved' };
    }
  }

  /** Pick up changes another tab has saved, so edits never start from stale data. */
  function sync() {
    if (status.kind !== 'ok') return false;
    let text;
    try {
      text = storage.getItem(STORAGE_KEY);
    } catch {
      return false;
    }
    if (text === raw || text === null) return false;
    adopt(text);
    return true;
  }

  load();

  return {
    get state() { return state; },
    get status() { return status; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /** Run an action against a copy, check the result, then save it. Throws and changes nothing on error. */
    update(action) {
      sync();
      const draft = clone(state);
      const result = action(draft);
      const problems = validateState(draft);
      if (problems.length) throw new UserError(problems[0]);
      state = seal(draft);
      persist(state);
      notify();
      return result;
    },

    refresh() { if (sync()) notify(); },

    /** Swap in a validated backup. The caller has already shown a summary and asked. */
    replace(text) {
      const backup = readBackup(text);
      if (backup.errors) throw new UserError(backup.errors[0]);
      status = { kind: 'ok' };
      state = seal(backup.state);
      persist(state);
      notify();
    },

    /** Leave unreadable data behind and begin again, only ever after an explicit confirmation. */
    startFresh() {
      status = { kind: 'ok' };
      state = seal(emptyState());
      persist(state);
      notify();
    },

    retry() { persist(state); notify(); },
  };
}
