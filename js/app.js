// Entry point: routing, rendering, the midnight rollover and storage warnings.

import { monthOf, todayKey } from './core/dates.js';
import { createStore } from './core/store.js';
import { app } from './ui/context.js';
import { confirmAction, focusKey, h, icon } from './ui/dom.js';
import { button } from './ui/parts.js';
import { home } from './views/home.js';
import { activity } from './views/activity.js';
import { accounts } from './views/accounts.js';
import { simulator } from './views/simulator.js';
import { goals } from './views/goals.js';
import { income } from './views/income.js';
import { bills } from './views/bills.js';
import { plan } from './views/plan.js';
import { flow } from './views/flow.js';
import { downloadRaw, exportData, settings } from './views/settings.js';

const VIEWS = {
  home: ['Home', home], activity: ['Activity', activity], accounts: ['Accounts', accounts], simulator: ['Simulator', simulator], goals: ['Goals', goals],
  income: ['Income', income], bills: ['Bills', bills], plan: ['Plan', plan], flow: ['Money Flow', flow], settings: ['Settings', settings],
};
const PRIMARY = ['home', 'activity', 'accounts', 'simulator', 'goals'];
const SECONDARY = ['income', 'bills', 'plan', 'flow', 'settings'];

const main = document.querySelector('main');
const banner = document.getElementById('banner');
const route = () => {
  const name = location.hash.replace(/^#\/?/, '').split(/[?/]/)[0];
  return Object.hasOwn(VIEWS, name) ? name : 'home';
};

/** Some browsers throw as soon as localStorage is touched, so fall back to memory. */
function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    const unavailable = () => { throw new Error('Storage is unavailable'); };
    return { getItem: unavailable, setItem: unavailable };
  }
}

function render() {
  const name = route();
  const focused = document.activeElement?.dataset?.fk;
  const open = new Set([...main.querySelectorAll('details[open][data-fk]')].map((d) => d.dataset.fk));
  const [title, view] = VIEWS[name];
  const ctx = { state: app.store.state, today: app.today, month: app.month, render, setMonth(month) { app.month = month; render(); } };
  main.replaceChildren(...[view(ctx)].flat(Infinity).filter(Boolean));
  main.querySelectorAll('details[data-fk]').forEach((d) => { d.open = open.has(d.dataset.fk); });
  document.title = `${title} · BDGT`;
  document.querySelectorAll('[data-route]').forEach((a) => {
    if (a.dataset.route === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  renderBanner();
  if (focused && !document.querySelector('dialog[open]')) focusKey(focused);
}
app.render = render;

function renderBanner() {
  const { status } = app.store;
  banner.replaceChildren();
  if (status.kind === 'unsaved') {
    banner.append(h('div', { class: 'banner bad' }, icon('alert'),
      h('div', {}, h('strong', {}, 'Your changes are not being saved.'), h('p', {}, 'This browser refused to store them, perhaps because it is full or in private mode. They will be lost when this page closes. Export them now.')),
      h('div', { class: 'button-row' }, button('Export JSON', exportData, { class: 'button primary', fk: 'banner-export' }), button('Try saving again', () => app.store.retry(), { fk: 'banner-retry' }))));
  }
  if (status.kind === 'blocked') {
    banner.append(h('div', { class: 'banner bad' }, icon('alert'),
      h('div', {}, h('strong', {}, 'BDGT could not read the data saved in this browser.'),
        h('p', {}, `It has been left untouched, and nothing you do now will be saved until you choose. Reason: ${status.problems[0]}`)),
      h('div', { class: 'button-row' },
        button('Download the saved data', () => downloadRaw(status.raw), { class: 'button primary', fk: 'banner-raw' }),
        h('a', { class: 'button', href: '#/settings' }, 'Import a backup'),
        button('Start over', () => confirmAction({ title: 'Start over?', message: 'This erases the unreadable data from this browser. Download it first if you may need it.', confirmLabel: 'Erase and start over', onConfirm: () => app.store.startFresh() }), { fk: 'banner-reset' }))));
  }
}

function buildNav() {
  const item = (name, withIcon) => h('li', {}, h('a', { href: `#/${name}`, 'data-route': name }, withIcon && icon(name), h('span', {}, name === 'flow' ? [h('span', { class: 'nav-extra' }, 'Money '), 'Flow'] : VIEWS[name][0])));
  document.getElementById('nav-primary').append(...PRIMARY.map((n) => item(n, true)));
  document.getElementById('nav-secondary').append(...SECONDARY.map((n) => item(n, true)));
}

/** Due dates depend on the calendar day, so follow it across midnight and after sleep. */
function checkDay() {
  const now = todayKey();
  if (now === app.today) return false;
  const wasCurrent = app.month === monthOf(app.today);
  app.today = now;
  if (wasCurrent) app.month = monthOf(now);
  render();
  return true;
}
function wake() {
  if (document.visibilityState === 'hidden') return;
  app.store.refresh();
  checkDay();
}
function scheduleMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  setTimeout(() => { checkDay(); scheduleMidnight(); }, next - now);
}

app.today = todayKey();
app.month = monthOf(app.today);
app.store = createStore(browserStorage());
app.store.subscribe(render);
buildNav();
window.addEventListener('hashchange', () => {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  render();
  window.scrollTo(0, 0);
  main.querySelector('h1')?.focus({ preventScroll: true });
});
// Routes live in the hash, so the skip link moves focus itself instead of navigating.
document.querySelector('.skip-link').addEventListener('click', (event) => { event.preventDefault(); main.focus(); });
window.addEventListener('storage', () => app.store.refresh());
window.addEventListener('focus', wake);
window.addEventListener('pageshow', wake);
document.addEventListener('visibilitychange', wake);
scheduleMidnight();
render();
