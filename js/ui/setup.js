// Forms that describe the household: bills, income sources, accounts, goals, categories and plans.

import * as act from '../core/actions.js';
import { addMonths, formatDate, formatMonth, monthOf, monthStart } from '../core/dates.js';
import { amountToInput, formatMoney, formatPercent, parsePercent } from '../core/money.js';
import {
  ACCOUNT_TYPES, GOAL_STATUSES, INCOME_TYPES, PRIORITIES, UNPLANNED, activeCategories, byId, categoryName, nextOccurrences, occurrenceId, uid,
} from '../core/model.js';
import { FREQUENCIES, PAYDAY, UNITS, normalizeSchedule, nextScheduled, perMonth, scheduleProblem } from '../core/schedule.js';
import { DEDUCTION_TIMINGS, ITEMS, TIMINGS, defaultPreset, estimateDeductions, estimateMonth } from '../core/payroll.js';
import { planChanges, planFor, usualPlan } from '../core/budget.js';
import { app, commit } from './context.js';
import { FieldError, checkbox, confirmAction, dateInput, field, h, icon, moneyInput, notesInput, numberInput, openForm, radios, readMoney, select, textInput } from './dom.js';
import { accountSelect, categorySelect, disclosure, money } from './parts.js';
import { billFundField } from './funding.js';
import { billsFundedBy } from '../core/funding.js';

export const REMINDERS = [[0, 'On the day'], [1, '1 day before'], [2, '2 days before'], [3, '3 days before'], [5, '5 days before'], [7, '7 days before'], [10, '10 days before'], [14, '14 days before'], [21, '21 days before'], [30, '30 days before']];
export function reminderSelect(name, value) {
  const options = REMINDERS.some(([d]) => d === value) ? REMINDERS : [...REMINDERS, [value, `${value} days before`]];
  return select(name, options, String(value));
}

// --------------------------------------------------------------- schedule

/**
 * Schedule controls. `word` names the date ("due" or "pay").
 * `start` can be moved by the caller when the person picks which occurrence a change begins from.
 */
function scheduleFields(initial, word, onchange = () => {}) {
  let baseline = initial.start;
  const freq = select('freq', FREQUENCIES, initial.freq, { onchange: () => { draw(); onchange(); } });
  const start = dateInput('start', initial.start, { required: true, oninput: onchange });
  const [firstDay, secondDay] = initial.days ?? [15, 30];
  const day1 = numberInput('day1', firstDay, { min: 1, max: 31, oninput: onchange });
  const day2 = numberInput('day2', secondDay, { min: 1, max: 31, oninput: onchange });
  const interval = numberInput('interval', initial.interval ?? 2, { min: 1, max: 366, oninput: onchange });
  const unit = select('unit', UNITS, initial.unit ?? 'month', { onchange });
  const end = dateInput('end', initial.end, { oninput: onchange });
  const extra = h('div', { class: 'stack' });
  const startField = h('div');
  function draw() {
    const kind = freq.value;
    const label = kind === 'once' ? `${word === 'due' ? 'Due' : 'Pay'} date` : kind === 'semimonthly' ? 'Starting from' : `First ${word} date to track`;
    startField.replaceChildren(field(label, start));
    extra.replaceChildren(...[
      kind === 'semimonthly' && h('div', { class: 'two' }, field('First day of the month', day1), field('Second day of the month', day2)),
      kind === 'custom' && h('div', { class: 'two' }, field('Repeat every', interval), field('Unit', unit)),
      kind !== 'once' && field('Last date (optional)', end),
    ].filter(Boolean));
  }
  draw();
  const read = () => {
    const keepsDay = start.value === baseline && freq.value === initial.freq;
    return normalizeSchedule({
      freq: freq.value,
      start: start.value,
      day: keepsDay ? initial.day : null,
      days: [Number(day1.value), Number(day2.value)],
      interval: Number(interval.value),
      unit: unit.value,
      end: end.value || null,
    });
  };
  return {
    node: h('div', { class: 'stack' }, h('div', { class: 'two' }, field('Repeats', freq), startField), extra,
      h('p', { class: 'hint' }, 'For days a month does not have, such as the 31st, the last day of that month is used.')),
    read,
    /** Read and check, pointing at the date when something is wrong. */
    require() {
      const schedule = read();
      const problem = scheduleProblem(schedule);
      if (problem) throw new FieldError(problem, /days? (of|that)|two days/i.test(problem) ? day1 : start);
      return schedule;
    },
    setStart(date) {
      if (start.value === baseline) start.value = date;
      baseline = date;
    },
  };
}

/** Lets the person choose the first occurrence a schedule or amount change applies to. */
function applyFromField(owner, onpick) {
  if (!owner) return { node: null, read: () => null };
  // A paused item has no open occurrences, so offer the dates it would have had from today.
  const next = act.isPaused(owner)
    ? nextOccurrences(app.store.state, { ...owner, pauses: [] }, app.today, 60).filter((o) => o.original >= app.today).slice(0, 6)
    : nextOccurrences(app.store.state, owner, app.today, 6);
  if (!next.length) return { node: h('p', { class: 'note' }, icon('info'), 'Everything scheduled so far is settled. To add more, choose a new date below.'), read: () => null, segment: owner.segments.at(-1) };
  const control = select('applyFrom', next.map((o) => [o.original, `${formatDate(o.original)} and later`]), next[0].original, { onchange: () => onpick(control.value) });
  return {
    node: field('Apply amount and schedule changes to', control, { hint: 'Earlier items and anything already settled stay as they are.' }),
    read: () => control.value,
    segment: next[0].segment,
    first: next[0].original,
  };
}

/** Starting values for an edit: the version in force at the first open occurrence. */
function editingSchedule(apply, fallback) {
  if (!apply.segment) return fallback;
  return apply.first ? { ...apply.segment.schedule, start: apply.first } : apply.segment.schedule;
}

// ------------------------------------------------------------------ bills

export function billForm(bill = null, { sourceId = null } = {}) {
  const { state } = app.store;
  const cards = state.accounts.filter((a) => a.type === 'card' && (!a.archived || a.id === bill?.cardAccountId));
  const apply = applyFromField(bill, (date) => schedule.setStart(date));
  const segment = apply.segment ?? { amount: null, variable: false };
  // "Every payment" follows the income's own paydays, so the calendar fields start fresh if that is switched off.
  const usual = editingSchedule(apply, { freq: 'monthly', start: app.today });
  const follows = usual.freq === PAYDAY;
  const schedule = scheduleFields(follows ? { freq: 'monthly', start: usual.start } : usual, 'due');
  const lastPayment = dateInput('lastPayment', follows ? usual.end : null);
  const everyPart = field('Last date (optional)', lastPayment, { hint: 'Paid each time this income arrives, until you stop it.' });
  const fund = billFundField({ funding: segment.funding ?? null, sourceId, onchange: (every) => { schedule.node.hidden = every; everyPart.hidden = !every; } });
  const category = field('Category', categorySelect(state, 'category', bill?.categoryId ?? (byId(activeCategories(state), 'cat_utilities') ?? activeCategories(state)[0]).id));
  const card = field('Credit card', select('card', cards.map((a) => [a.id, a.name]), bill?.cardAccountId ?? cards[0]?.id), { hint: 'Paying it is a transfer to the card. Purchases were counted when you recorded them.' });
  const showKind = (kind) => {
    category.hidden = kind === 'card';
    card.hidden = kind !== 'card';
    fund.node.hidden = kind === 'card';
    if (kind === 'card') { schedule.node.hidden = false; everyPart.hidden = true; } else fund.start();
  };

  openForm({
    title: bill ? 'Edit bill' : 'Add bill',
    body: [
      field('Name', textInput('name', bill?.name, { 'data-first': true, placeholder: 'Electricity' })),
      cards.length > 0 && radios('kind', 'Type', [['expense', 'Household bill'], ['card', 'Credit card payment']], bill?.kind ?? 'expense', (e) => showKind(e.target.value)),
      category, card,
      apply.node,
      field('Amount', moneyInput('amount', segment.amount), { class: 'amount-field' }),
      checkbox('variable', 'The amount changes each time, so treat this as an estimate', segment.variable),
      fund.node,
      schedule.node, everyPart,
      h('div', { class: 'two' },
        field('Remind me', reminderSelect('reminder', bill?.reminderDays ?? state.prefs.reminderDays)),
        field('Usually paid from (optional)', accountSelect(state, 'account', bill?.accountId))),
      field('Notes (optional)', notesInput('notes', bill?.notes)),
    ],
    onSubmit(form) {
      const variable = form.elements.variable.checked;
      const kind = form.elements.kind?.value ?? 'expense';
      const every = kind !== 'card' && fund.isEvery();
      const applyFrom = apply.read();
      const input = {
        id: bill?.id,
        name: form.elements.name.value,
        kind,
        categoryId: form.elements.category.value,
        cardAccountId: form.elements.card.value || null,
        amount: readMoney(form.elements.amount, 'Enter an amount greater than zero.', { min: variable ? 0 : 1 }),
        variable,
        funding: kind === 'card' ? null : fund.read(),
        schedule: every ? { freq: PAYDAY, start: applyFrom ?? fund.firstDate(), end: lastPayment.value || null } : schedule.require(),
        applyFrom,
        reminderDays: Number(form.elements.reminder.value),
        accountId: form.elements.account.value || null,
        notes: form.elements.notes.value,
      };
      if (!input.name.trim()) throw new FieldError('Give the bill a name.', form.elements.name);
      commit((d) => act.saveBill(d, input), bill ? `${input.name} updated.` : `${input.name} added.`);
    },
    actions: bill ? ownerActions(bill, 'bill') : [],
  });
  showKind(bill?.kind ?? 'expense');
}

function ownerActions(owner, what) {
  const name = owner.name ?? owner.label;
  const paidBills = what === 'income' ? billsFundedBy(app.store.state, owner.id).filter((b) => !b.archived) : [];
  const actions = [];
  if (!owner.archived) {
    actions.push({
      label: act.isPaused(owner) ? 'Resume' : 'Pause',
      run(close) { togglePause(owner); close(); },
    });
  }
  if (what === 'bill') {
    actions.push({ label: owner.archived ? 'Restore' : 'Archive', run(close) { toggleArchive(owner); close(); } });
    if (act.canDelete(app.store.state, owner.id)) {
      actions.push({
        label: 'Delete', danger: true,
        run: (close) => confirmAction({ title: `Delete ${name}?`, message: 'It has no payments yet, so it will be removed completely.', confirmLabel: 'Delete', onConfirm() { commit((d) => act.deleteBill(d, owner.id), `${name} deleted.`); close(); } }),
      });
    }
  } else if (!owner.archived) {
    actions.push({
      label: 'Remove', danger: true,
      run: (close) => confirmAction({
        title: `Remove ${name}?`,
        message: [
          act.canRemoveSource(app.store.state, owner.id) ? 'It has no confirmed payments, so it will be removed completely.' : 'Confirmed payments stay in your history. Expected payments stop.',
          ...(paidBills.length ? [h('p', { class: 'note warn' }, icon('alert'), `${paidBills.map((b) => b.name).join(', ')} ${paidBills.length === 1 ? 'is' : 'are'} paid from this. BDGT will flag ${paidBills.length === 1 ? 'it' : 'them'} until you choose what pays instead.`)] : []),
        ],
        confirmLabel: 'Remove',
        onConfirm() { commit((d) => act.removeIncomeSource(d, owner.id), `${name} removed.`); close(); },
      }),
    });
  }
  return actions;
}

export function togglePause(owner) {
  const paused = act.isPaused(owner);
  commit((d, today) => act.setPaused(d, owner.id, !paused, today), `${owner.name ?? owner.label} ${paused ? 'resumed' : 'paused'}.`);
}
export function toggleArchive(owner) {
  commit((d, today) => act.setArchived(d, owner.id, !owner.archived, today), `${owner.name} ${owner.archived ? 'restored' : 'archived. Anything already overdue stays until you pay or skip it'}.`);
}

// ----------------------------------------------------------------- income

export function incomeForm(source = null) {
  const { state } = app.store;
  const apply = applyFromField(source, (date) => { schedule.setStart(date); preview(); });
  const segment = apply.segment ?? { basis: 'gross', amount: null, deductions: [], preset: null };
  const schedule = scheduleFields(editingSchedule(apply, { freq: 'monthly', start: app.today }), 'pay', () => {
    // Twice-a-month pay added partway through a month should still count both of its paydays.
    if (!source) schedule.setStart(schedule.read().freq === 'semimonthly' ? monthStart(monthOf(app.today)) : app.today);
    preview();
  });
  let presetTouched = Boolean(source);
  const preset = segment.preset ?? defaultPreset();
  const deductions = segment.deductions.map((d) => ({ ...d }));

  const type = select('type', INCOME_TYPES, source?.type ?? 'salary', { onchange: () => { custom.hidden = type.value !== 'custom'; if (!presetTouched) presetOn.checked = type.value === 'salary'; preview(); } });
  const custom = field('Name this type', textInput('customType', source?.customType));
  const amount = moneyInput('amount', segment.amount, { oninput: () => preview() });
  const amountLabel = field('Amount', amount, { class: 'amount-field' });

  // Philippine payroll preset
  const presetBox = checkbox('preset', 'Estimate Philippine payroll deductions', source ? Boolean(segment.preset) : true, { onchange: () => { presetTouched = true; preview(); } });
  const presetOn = presetBox.querySelector('input');
  const timing = select('timing', TIMINGS, preset.timing, { onchange: () => preview() });
  const monthlyBasic = moneyInput('monthlyBasic', preset.monthlyBasic, { oninput: () => preview() });
  const nonTaxable = moneyInput('nonTaxable', preset.nonTaxable || null, { oninput: () => preview() });
  const items = Object.fromEntries(ITEMS.map(([key, name]) => [key, {
    enabled: h('input', { type: 'checkbox', checked: preset.items[key].enabled, onchange: () => preview() }),
    override: moneyInput(`override-${key}`, preset.items[key].override, { placeholder: 'Estimate', 'aria-label': `${name}: your own amount for the month`, oninput: () => preview() }),
  }]));
  const presetOptions = h('div', { class: 'stack' },
    h('div', { class: 'preset-items' }, ITEMS.map(([key, name]) => h('div', { class: 'preset-item' }, h('label', { class: 'check' }, items[key].enabled, h('span', {}, name)), items[key].override))),
    h('p', { class: 'hint' }, 'Turn an item off if it does not apply, or type your own total for the month. Minimum-wage earners can turn off withholding tax. Government employees can turn off SSS and add GSIS below.'),
    field('When monthly contributions are taken', timing),
    disclosure('preset-more', 'Pay details', h('div', { class: 'two' },
      field('Monthly basic salary', monthlyBasic, { hint: 'For PhilHealth. Leave blank if it equals your regular pay.' }),
      field('Non-taxable pay each payment', nonTaxable, { hint: 'Allowances that are not taxed.' }))));

  // The person's own deductions
  const list = h('div', { class: 'deductions' });
  function drawDeductions() {
    list.replaceChildren(...deductions.map((d, i) => {
      const name = textInput(`custom-name-${i}`, d.name, { 'aria-label': 'Deduction name', placeholder: 'Loan, insurance', oninput: () => { d.name = name.value; preview(); } });
      const kind = select(`custom-kind-${i}`, [['fixed', '₱'], ['percent', '%']], d.kind, { 'aria-label': 'Peso amount or percentage', onchange: () => preview() });
      const value = h('input', { type: 'text', inputmode: 'decimal', class: 'money-input', 'aria-label': 'Deduction amount or percentage', value: d.text ?? (d.value === null ? '' : d.kind === 'percent' ? formatPercent(d.value).replace('%', '') : amountToInput(d.value)), oninput: () => preview() });
      // Only a fixed amount, in pay that comes more than once a month, has a timing to choose.
      const timing = select(`custom-timing-${i}`, DEDUCTION_TIMINGS, d.timing ?? 'split', { 'aria-label': `When ${d.name || 'this deduction'} is taken`, class: 'wide', onchange: () => preview() });
      d.controls = { name, kind, value, timing };
      return h('div', { class: 'deduction with-kind' }, name, kind, value,
        h('button', { type: 'button', class: 'button icon-only', 'aria-label': `Remove ${d.name || 'deduction'}`, onclick: () => { keepTyped(); deductions.splice(i, 1); drawDeductions(); preview(); } }, '×'),
        timing);
    }));
    showTimings();
  }
  function showTimings() {
    const often = perMonth(schedule.read()) > 1;
    for (const { controls } of deductions) controls.timing.hidden = !often || controls.kind.value === 'percent';
    monthHint.hidden = !deductions.some(({ controls }) => !controls.timing.hidden);
  }
  const keepTyped = () => deductions.forEach((d) => { d.text = d.controls.value.value; d.kind = d.controls.kind.value; d.name = d.controls.name.value; d.timing = d.controls.timing.value; });
  const readDeduction = ({ id, controls: { name, kind, value, timing } }) => {
    if (!name.value.trim()) throw new FieldError('Name each deduction, or remove it.', name);
    const parsed = kind.value === 'percent' ? parsePercent(value.value) : readMoney(value, 'Enter a valid deduction amount.');
    if (parsed === null) throw new FieldError('Enter a percentage from 0 to 100.', value);
    return { id, name: name.value.trim(), kind: kind.value, value: parsed, timing: timing.value };
  };

  const monthHint = h('p', { class: 'hint' }, 'Type the total for the whole month, unless you choose to take the amount on every payday.');
  const grossPart = h('div', { class: 'group' },
    h('h3', {}, 'Deductions'), presetBox, presetOptions, list, monthHint,
    h('button', { type: 'button', class: 'button small', onclick: () => { keepTyped(); deductions.push({ id: uid('ded'), name: '', kind: 'fixed', value: null }); drawDeductions(); deductions.at(-1).controls.name.focus(); } }, 'Add another deduction'));
  const result = h('div', { class: 'breakdown', 'aria-live': 'polite' });
  const basis = radios('basis', 'The amount you enter is', [['gross', 'Gross pay, before deductions'], ['net', 'Take-home pay, already net']], segment.basis, () => preview());
  const basisValue = () => basis.querySelector('input:checked').value;
  const received = source ? null : checkbox('received', 'I already received this', false);

  function readSegment() {
    const isNet = basisValue() === 'net';
    const usePreset = !isNet && presetOn.checked;
    return {
      basis: basisValue(),
      amount: readMoney(amount, 'Enter an amount greater than zero.', { min: 1 }),
      schedule: schedule.require(),
      deductions: isNet ? [] : deductions.map(readDeduction),
      preset: usePreset ? {
        monthlyBasic: readMoney(monthlyBasic, 'Enter a valid monthly basic salary.', { optional: true, min: 1 }),
        nonTaxable: readMoney(nonTaxable, 'Enter a valid non-taxable amount.', { optional: true }) ?? 0,
        timing: timing.value,
        items: Object.fromEntries(ITEMS.map(([key, name]) => [key, { enabled: items[key].enabled.checked, override: readMoney(items[key].override, `Enter a valid amount for ${name}, or leave it blank.`, { optional: true }) }])),
      } : null,
    };
  }
  function preview() {
    const isNet = basisValue() === 'net';
    grossPart.hidden = isNet;
    presetOptions.hidden = !presetOn.checked;
    const s = schedule.read();
    showTimings();
    amountLabel.querySelector('label').textContent = `${isNet ? 'Take-home' : 'Gross'} amount ${s.freq === 'once' ? '' : 'each payday'}`.trim();
    if (received) received.hidden = s.freq !== 'once' || s.start > app.today;
    let draft;
    try { draft = readSegment(); } catch { result.replaceChildren(h('p', { class: 'hint' }, 'Enter an amount to see the estimate.')); return; }
    const date = nextScheduled(draft.schedule);
    result.replaceChildren(...breakdown(draft, { date, title: `Estimate for the first payday, ${formatDate(date)}` }));
  }

  openForm({
    title: source ? 'Edit income' : 'Add income',
    wide: true,
    body: [
      h('div', { class: 'two' }, field('Label', textInput('label', source?.label, { 'data-first': true, placeholder: 'Main job' })), field('Type', type)),
      custom, basis, apply.node, amountLabel, schedule.node, received, grossPart, result,
      field('Received in (optional)', accountSelect(state, 'account', source?.accountId), { hint: 'A balance changes only when you confirm a payment.' }),
      field('Notes (optional)', notesInput('notes', source?.notes)),
    ],
    onSubmit(form) {
      const label = form.elements.label.value;
      if (!label.trim()) throw new FieldError('Give this income a label.', form.elements.label);
      const draft = readSegment();
      const estimate = estimateDeductions({ segment: draft, date: draft.schedule.start });
      if (estimate.net < 0) throw new FieldError('Deductions are more than the gross amount.', amount);
      const input = { id: source?.id, label, type: type.value, customType: form.elements.customType.value, accountId: form.elements.account.value || null, notes: form.elements.notes.value, segment: draft, applyFrom: apply.read() };
      const confirmNow = received && !received.hidden && received.querySelector('input').checked;
      commit((d, today) => {
        const saved = act.saveIncomeSource(d, input);
        if (confirmNow) {
          act.confirmIncome(d, occurrenceId(saved.id, draft.schedule.start), {
            gross: estimate.gross, net: estimate.net, deductions: estimate.lines, date: draft.schedule.start, accountId: input.accountId, notes: '',
          }, today);
        }
      }, source ? 'Income updated.' : confirmNow ? 'Income recorded.' : 'Income added.');
    },
    actions: source ? ownerActions(source, 'income') : [],
  });
  custom.hidden = type.value !== 'custom';
  drawDeductions();
  preview();
}

/**
 * Gross → each deduction → take-home, with anything BDGT could not work out spelled out.
 * Pay that arrives more than once a month shows the full month beside the single payday.
 */
/**
 * Gross pay down to take-home pay, for one payday and for a full month. With `split`, it goes on
 * to what is paid directly and what is left for the shared budget: { payday, month }, each
 * { direct, gap, short } as paydaySplit gives them.
 */
export function breakdown(segment, { date, original = date, gross = segment.amount, title, split = null }) {
  const e = estimateDeductions({ segment, gross, date, original });
  const month = estimateMonth({ segment, gross, date, original });
  const many = month.count > 1;
  const netOnly = e.gross === null;
  if (netOnly && !split) return [h('p', { class: 'total-line' }, 'Take-home pay: ', money(e.net), many ? [' each payday, ', money(month.net), ` in a full month of ${month.count} paydays`] : '', '. No deductions are applied.')];
  const here = (id) => e.lines.find((l) => l.id === id)?.amount ?? 0;
  const rows = [
    !netOnly && ['Gross pay', e.gross, month.gross],
    ...(netOnly ? [] : month.lines.map((l) => [[l.name, h('span', { class: 'row-sub' }, l.detail)], 0 - here(l.id), 0 - l.amount])),
    ['Take-home pay', e.net, month.net, netOnly ? '' : 'sum'],
    split && ['Paid directly', 0 - split.payday.direct, 0 - split.month.direct],
    split && ['To the shared budget', e.net - split.payday.direct, month.net - split.month.direct, 'sum'],
  ].filter(Boolean);
  const short = split?.month.short ?? [];
  return [
    title && h('h3', {}, title),
    many
      ? h('table', { class: 'flow' },
        h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'This payday'), h('th', { scope: 'col' }, 'Full month', h('span', { class: 'row-sub' }, `${month.count} paydays`)))),
        h('tbody', {}, rows.map(([label, own, total, kind = '']) => h('tr', { class: kind }, h('th', { scope: 'row' }, label), h('td', {}, money(own)), h('td', {}, money(total))))))
      : h('dl', { class: 'ledger' }, rows.map(([label, own, , kind = '']) => h('div', { class: kind }, h('dt', {}, label), h('dd', {}, money(own))))),
    netOnly && h('p', { class: 'hint' }, 'Entered as take-home pay, so no deductions are applied.'),
    short.length > 0 && h('p', { class: 'row-sub gap' }, icon('alert', 'icon small'),
      h('span', {}, `Not covered by this pay: ${short.map((b) => `${b.name} ${formatMoney(b.gap)}`).join(', ')}. The forecast still counts ${short.length === 1 ? 'it' : 'them'} in full.`)),
    e.gaps.length > 0 && h('div', { class: 'note warn' }, icon('alert'), h('div', {}, e.gaps.map((g) => h('p', {}, g)), h('p', {}, 'Type your own amount for these, or enter take-home pay instead.'))),
  ].filter(Boolean);
}

// --------------------------------------------------------------- accounts

export function accountForm(account = null) {
  const custom = field('Name this type', textInput('customType', account?.customType));
  const type = select('type', ACCOUNT_TYPES, account?.type ?? 'bank', { onchange: () => draw() });
  const opening = h('div');
  const openingInput = moneyInput('opening', account?.opening ?? null, { signed: true });
  function draw() {
    custom.hidden = type.value !== 'custom';
    opening.replaceChildren(type.value === 'card'
      ? field('Amount owed at the start (optional)', openingInput)
      : field('Opening balance (optional)', openingInput, { hint: 'What was there before the first entry you record in BDGT. An estimate is fine.' }));
  }
  openForm({
    title: account ? 'Edit account' : 'Add account',
    body: [
      h('div', { class: 'two' }, field('Name', textInput('name', account?.name, { 'data-first': true, placeholder: 'Payroll account' })), field('Type', type)),
      custom, opening, field('Notes (optional)', notesInput('notes', account?.notes)),
    ],
    onSubmit(form) {
      const input = { id: account?.id, name: form.elements.name.value, type: type.value, customType: form.elements.customType.value, opening: readMoney(openingInput, 'Enter a valid balance, or leave it blank.', { optional: true, signed: true }), notes: form.elements.notes.value };
      if (!input.name.trim()) throw new FieldError('Give the account a name.', form.elements.name);
      commit((d) => act.saveAccount(d, input), account ? `${input.name} updated.` : `${input.name} added.`);
    },
    actions: account ? [
      { label: account.archived ? 'Restore' : 'Archive', run(close) { commit((d) => act.archiveAccount(d, account.id, !account.archived), `${account.name} ${account.archived ? 'restored' : 'archived. Its history is kept'}.`); close(); } },
      ...(act.canDeleteAccount(app.store.state, account.id) ? [{ label: 'Delete', danger: true, run(close) { commit((d) => act.deleteAccount(d, account.id), `${account.name} deleted.`); close(); } }] : []),
    ] : [],
  });
  draw();
}

// ------------------------------------------------------------------ goals

/** Months around one month, for choosing when something starts. Any month already in use is kept. */
function monthChoices(center, { before, after, keep = [] }) {
  const months = new Set(keep.filter(Boolean));
  for (let i = -before; i <= after; i++) months.add(addMonths(center, i));
  return [...months].sort().map((m) => [m, formatMonth(m)]);
}

export function goalForm(goal = null) {
  const { state } = app.store;
  const current = monthOf(app.today);
  // Goals saved before start months existed have none, and keep saving every month until changed.
  const starts = [...(goal && goal.start === null ? [['', 'Already started']] : []), ...monthChoices(current, { before: 12, after: 36, keep: [goal?.start] })];
  openForm({
    title: goal ? 'Edit goal' : 'Add goal',
    body: [
      field('Name', textInput('name', goal?.name, { 'data-first': true, placeholder: 'Emergency fund' })),
      h('div', { class: 'two' },
        field('Target amount', moneyInput('target', goal?.target)),
        field('Already saved (optional)', moneyInput('starting', goal?.starting || null), { hint: 'Counts toward progress only, not this month’s budget.' })),
      h('div', { class: 'two' },
        field('Planned each month (optional)', moneyInput('monthly', goal?.monthly || null)),
        field('Contributions start in', select('start', starts, goal ? goal.start ?? '' : current), { hint: 'Earlier months plan nothing for this goal.' })),
      h('div', { class: 'two' }, field('Target date (optional)', dateInput('targetDate', goal?.targetDate)), field('Priority', select('priority', PRIORITIES, String(goal?.priority ?? 2)))),
      field('Status', select('status', GOAL_STATUSES, goal?.status ?? 'active')),
      field('Linked account (optional)', accountSelect(state, 'account', goal?.accountId), { hint: 'Used to fill in contributions. Its balance is not counted as goal savings.' }),
      field('Notes (optional)', notesInput('notes', goal?.notes)),
    ],
    onSubmit(form) {
      const el = form.elements;
      if (!el.name.value.trim()) throw new FieldError('Give the goal a name.', el.name);
      const input = {
        id: goal?.id, name: el.name.value,
        target: readMoney(el.target, 'Enter a target greater than zero.', { min: 1 }),
        starting: readMoney(el.starting, 'Enter a valid amount, or leave it blank.', { optional: true }) ?? 0,
        monthly: readMoney(el.monthly, 'Enter a valid amount, or leave it blank.', { optional: true }) ?? 0,
        targetDate: el.targetDate.value || null, start: el.start.value || null, priority: Number(el.priority.value), status: el.status.value, accountId: el.account.value || null, notes: el.notes.value,
      };
      commit((d) => act.saveGoal(d, input), goal ? `${input.name} updated.` : `${input.name} added.`);
    },
    actions: goal && act.canDeleteGoal(state, goal.id) ? [{ label: 'Delete', danger: true, run(close) { commit((d) => act.deleteGoal(d, goal.id), `${goal.name} deleted.`); close(); } }] : [],
  });
}

// --------------------------------------------------- categories and plans

export function categoryForm(category = null) {
  openForm({
    title: category ? 'Rename category' : 'Add category',
    body: field('Name', textInput('name', category?.name, { 'data-first': true, maxlength: 40 })),
    onSubmit(form) {
      const name = form.elements.name.value;
      commit((d) => (category ? act.renameCategory(d, category.id, name) : act.addCategory(d, name)), category ? `Renamed to ${name.trim()}.` : `${name.trim()} added.`);
    },
  });
}

export function planForm(categoryId, month) {
  const { state } = app.store;
  const isRest = categoryId === UNPLANNED;
  const name = isRest ? 'Everything else' : categoryName(state, categoryId);
  const plan = planFor(state, categoryId, month);
  const from = select('from', [['', 'Every month, earlier ones too'], ...monthChoices(month, { before: 24, after: 24, keep: [plan.from] })], month);
  const effect = h('p', { class: 'hint', 'aria-live': 'polite' });
  const fromField = field('Starting in', from);
  fromField.append(effect);
  const amount = (p) => (p.planned === null ? 'no plan' : formatMoney(p.planned));
  /** Says what happens to the months around the change, before it is saved. */
  function explain() {
    const scope = fromField.closest('form')?.elements.scope?.value ?? (plan.overridden ? 'month' : 'from');
    fromField.hidden = scope === 'month';
    const start = from.value;
    if (!start) {
      effect.textContent = 'Every month uses this, unless it has a plan of its own.';
      return;
    }
    const later = planChanges(state, categoryId, start).map((c) => formatMonth(c.month));
    effect.textContent = [
      `Months before ${formatMonth(start)} keep ${amount(usualPlan(state, categoryId, addMonths(start, -1)))}.`,
      later.length && `This replaces the change set for ${later.join(' and ')}.`,
    ].filter(Boolean).join(' ');
  }
  from.addEventListener('change', explain);
  const form = openForm({
    title: `Plan for ${name}`,
    body: [
      field('Planned everyday spending', moneyInput('planned', plan.planned, { 'data-first': true }), {
        class: 'amount-field',
        hint: isRest ? 'Covers spending in every category without its own plan.' : 'Leave blank for no plan. Recurring bills are forecast separately, so leave them out.',
      }),
      !isRest && field('Warning limit (optional)', moneyInput('limit', plan.limit), { hint: 'Warns you when everything spent in this category, bills included, gets close. It does not change the forecast.' }),
      radios('scope', 'Use this for', [['month', `${formatMonth(month)} only`], ['from', 'Every month, starting from the month below']], plan.overridden ? 'month' : 'from', explain),
      fromField,
    ],
    onSubmit(form) {
      const input = {
        planned: readMoney(form.elements.planned, 'Enter a valid amount, or leave it blank.', { optional: true }),
        limit: isRest ? null : readMoney(form.elements.limit, 'Enter a valid limit, or leave it blank.', { optional: true }),
      };
      const onlyMonth = form.elements.scope.value === 'month';
      const start = form.elements.from.value || null;
      commit((d) => {
        if (onlyMonth) return act.setPlan(d, month, categoryId, input);
        // The month on screen should show the new plan, so its own plan gives way if the change covers it.
        if (!start || start <= month) act.clearMonthPlan(d, month, categoryId);
        return act.setPlanFrom(d, start, categoryId, input);
      }, onlyMonth || !start ? `Plan for ${name} saved.` : `Plan for ${name} saved from ${formatMonth(start)}.`);
    },
    actions: [
      plan.overridden && { label: `Remove ${formatMonth(month)} plan`, run(close) { commit((d) => act.clearMonthPlan(d, month, categoryId), `${name} uses the usual plan again.`); close(); } },
      !plan.overridden && plan.from === month && { label: `Undo the change from ${formatMonth(month)}`, run(close) { commit((d) => act.clearPlanStart(d, month, categoryId), `${name} follows the earlier plan again.`); close(); } },
    ].filter(Boolean),
  });
  explain();
  return form;
}
