// The running app: live data, today's date and the month on screen.

import { toast } from './dom.js';

export const app = { store: null, today: '', month: '', render() {} };

/** Apply a change and confirm it on screen. Errors travel up to the form that asked. */
export function commit(action, message) {
  const result = app.store.update((draft) => action(draft, app.today));
  if (message) toast(app.store.status.kind === 'ok' ? message : `${message} Not saved to this browser yet.`);
  return result;
}
