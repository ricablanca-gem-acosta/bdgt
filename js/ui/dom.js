// Small DOM helpers. All text goes in as text nodes, so names and notes can never become markup.

import { amountToInput, parseAmount } from '../core/money.js';
import { UserError } from '../core/actions.js';

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'fk') node.dataset.fk = value; // focus key: lets focus survive a re-render
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = true;
    else node.setAttribute(key, value === true ? '' : value);
  }
  append(node, children);
  return node;
}
export function append(node, children) {
  for (const child of [children].flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}
export function svg(tag, props = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(props)) if (value !== null && value !== undefined) node.setAttribute(key, value);
  append(node, children);
  return node;
}

const ICONS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  activity: 'M5 6h14M5 12h14M5 18h9',
  accounts: 'M3 7h18v12H3zM3 11h18M7 15h4',
  simulator: 'M4 19V5M4 19h16M7 15l4-4 3 3 5-6',
  goals: 'M6 21V4M6 5h12l-3 4 3 4H6',
  income: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  bills: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  plan: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4',
  flow: 'M4 5c9 0 7 5 16 5M4 12h16M4 19c9 0 7-5 16-5',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M8 15v4',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  alert: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2',
  check: 'M5 12l5 5 9-10',
  skip: 'M5 5l8 7-8 7zM18 5v14',
  pause: 'M8 5v14M16 5v14',
  info: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 11v5M12 8v.5',
  cat_food: 'M4 11h16a8 8 0 01-16 0zM8 7c0-2 2-2 2-4M13 7c0-2 2-2 2-4',
  cat_groceries: 'M3 4h3l2 11h10l2-8H7M9 19.5v.5M17 19.5v.5',
  cat_transport: 'M5 6h14v11H5zM5 12h14M8 17v2M16 17v2M8 14.5v.2M16 14.5v.2',
  cat_shopping: 'M5 8h14l1 12H4zM9 8a3 3 0 016 0',
  cat_utilities: 'M13 3L5 14h6l-1 7 8-11h-6z',
  cat_health: 'M9 4h6v5h5v6h-5v5H9v-5H4V9h5z',
  cat_leisure: 'M12 4l2.4 5 5.6.8-4 3.9.9 5.5L12 16.6 7.100 19.200 8 13.700 4 9.800 9.600 9z',
  cat_other: 'M6 12v.2M12 12v.2M18 12v.2',
};
export function icon(name, className = 'icon') {
  return svg('svg', { class: className, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: ICONS[name] }));
}
export const hasIcon = (name) => Object.hasOwn(ICONS, name);

// ------------------------------------------------------------ form fields

let nextId = 0;
export const newId = (prefix = 'f') => `${prefix}${++nextId}`;

export function field(label, control, { hint, class: className } = {}) {
  control.id ||= newId();
  const hintId = hint ? newId('hint') : null;
  if (hintId) control.setAttribute('aria-describedby', hintId);
  return h('div', { class: `field ${className ?? ''}` }, h('label', { for: control.id }, label), control, hint && h('p', { class: 'hint', id: hintId }, hint));
}
export const textInput = (name, value = '', props = {}) => h('input', { type: 'text', name, value: value ?? '', autocomplete: 'off', maxlength: 200, ...props });
export const numberInput = (name, value, props = {}) => h('input', { type: 'number', inputmode: 'numeric', name, value: value ?? '', ...props });
export const dateInput = (name, value, props = {}) => h('input', { type: 'date', name, value: value ?? '', ...props });
export const notesInput = (name, value = '') => h('textarea', { name, rows: 2, value: value ?? '', maxlength: 2000 });
export function moneyInput(name, centavos, props = {}) {
  return h('input', { type: 'text', inputmode: props.signed ? 'text' : 'decimal', name, value: amountToInput(centavos), autocomplete: 'off', placeholder: '0.00', class: 'money-input', ...props, signed: undefined });
}
export function select(name, options, value, props = {}) {
  const node = h('select', { name, ...props }, options.map(([key, label]) => h('option', { value: key }, label)));
  node.value = value ?? '';
  if (node.selectedIndex < 0) node.selectedIndex = 0;
  return node;
}
export function checkbox(name, label, checked, props = {}) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', name, checked, ...props }), h('span', {}, label));
}
export function radios(name, legend, options, value, onchange) {
  return h('fieldset', { class: 'choices' }, h('legend', {}, legend),
    options.map(([key, label]) => h('label', { class: 'check' }, h('input', { type: 'radio', name, value: key, checked: key === value, onchange }), h('span', {}, label))));
}

/** An error tied to one control, so the form can point at it. */
export class FieldError extends UserError {
  constructor(message, control) {
    super(message);
    this.control = control;
  }
}
/** Read an amount from an input. Blank gives null when `optional`. */
export function readMoney(control, message, { optional = false, signed = false, min = signed ? -Infinity : 0 } = {}) {
  if (optional && control.value.trim() === '') return null;
  const value = parseAmount(control.value, { allowNegative: signed });
  if (value === null || value < min) throw new FieldError(message, control);
  return value;
}

// --------------------------------------------------------------- dialogs

const focusSelector = (fk) => `[data-fk="${CSS.escape(fk)}"]`;
export function focusKey(fk) {
  const target = fk && document.querySelector(focusSelector(fk));
  if (target) target.focus({ preventScroll: true });
  return Boolean(target);
}

/**
 * Open a modal form. `onSubmit` does the work and may throw a UserError, which is shown
 * in place. Cancel and Escape close it without calling anything.
 */
export function openForm({ title, submitLabel = 'Save', body, onSubmit, actions = [], wide = false }) {
  const opener = document.activeElement?.dataset?.fk;
  const titleId = newId('title');
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const form = h('form', { novalidate: true, class: 'sheet-form' },
    h('header', { class: 'sheet-head' },
      h('button', { type: 'button', class: 'button quiet', onclick: () => dialog.close() }, onSubmit ? 'Cancel' : 'Close'),
      h('h2', { id: titleId }, title),
      onSubmit ? h('button', { type: 'submit', class: 'button primary' }, submitLabel) : h('span')),
    h('div', { class: 'sheet-body' }, error, body,
      actions.length > 0 && h('div', { class: 'sheet-actions' }, actions.map((a) => h('button', { type: 'button', class: `button ${a.danger ? 'danger' : ''}`, onclick: () => a.run(close) }, a.label)))));
  const dialog = h('dialog', { class: `sheet ${wide ? 'wide' : ''}`, 'aria-labelledby': titleId }, form);
  const close = () => dialog.close();

  let busy = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy || !onSubmit) return;
    busy = true;
    error.hidden = true;
    form.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
    try {
      if (onSubmit(form, close) !== false) close();
    } catch (problem) {
      if (!(problem instanceof UserError)) console.error(problem);
      error.textContent = problem instanceof UserError ? problem.message : 'Something went wrong. Nothing was changed.';
      error.hidden = false;
      problem.control?.setAttribute('aria-invalid', 'true');
      (problem.control ?? error).focus?.();
      if (!problem.control) error.scrollIntoView({ block: 'nearest' });
    } finally {
      busy = false;
    }
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (!focusKey(opener)) document.querySelector('main h1')?.focus({ preventScroll: true });
  });
  document.body.append(dialog);
  dialog.showModal();
  (form.querySelector('[data-first]') ?? form.querySelector('.sheet-body input:not([type=hidden]), .sheet-body select'))?.focus();
  return { dialog, form, close };
}

export function confirmAction({ title, message, confirmLabel, danger = true, onConfirm }) {
  const form = openForm({ title, submitLabel: confirmLabel, body: [message].flat().map((m) => (m instanceof Node ? m : h('p', {}, m))), onSubmit: onConfirm });
  const submit = form.form.querySelector('[type=submit]');
  if (danger) submit.classList.replace('primary', 'danger-fill');
  form.form.querySelector('.sheet-head .quiet').focus();
  return form;
}

let toastTimer;
export function toast(message) {
  const node = document.getElementById('toast');
  node.textContent = '';
  clearTimeout(toastTimer);
  // Clearing first makes screen readers announce a repeated message again.
  requestAnimationFrame(() => {
    node.textContent = message;
    node.classList.add('show');
    toastTimer = setTimeout(() => node.classList.remove('show'), 4000);
  });
}
