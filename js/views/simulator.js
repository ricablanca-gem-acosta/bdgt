import { addMonths, formatDate, formatMonth, monthOf } from '../core/dates.js';
import { formatMoney } from '../core/money.js';
import { byId, clone, uid } from '../core/model.js';
import { CHANGE_TYPES, HORIZONS, baselineOf, describeTarget, newScenario, runScenario } from '../core/simulator.js';
import { deleteScenario, saveScenario } from '../core/actions.js';
import { app, commit } from '../ui/context.js';
import { FieldError, confirmAction, dateInput, field, h, icon, moneyInput, openForm, readMoney, select, textInput, toast } from '../ui/dom.js';
import { button, card, disclosure, money, pageHead } from '../ui/parts.js';
import { fundsChart } from '../ui/chart.js';

// The scenario being tried lives only here. Saving it is the only way it reaches stored data.
let draft = null;

export function simulator(ctx) {
  const { state, today, render } = ctx;
  draft ??= newScenario(today);
  if (draft.startMonth < monthOf(today)) draft.startMonth = monthOf(today);
  // A live edit can remove something this unsaved scenario pointed at.
  draft.changes = draft.changes.filter((c) => !c.targetId || byId(state[CHANGE_TYPES[c.type].target], c.targetId));

  const base = runScenario(state, baselineOf(draft), today);
  const changed = draft.changes.length > 0;
  const result = changed ? runScenario(state, draft, today) : base;
  const set = (key, value) => { draft = { ...draft, [key]: value }; render(); };

  return [
    pageHead('Simulator'),
    h('p', { class: 'note' }, icon('info'), 'Try a change and see what it does. Nothing here touches your real transactions, balances, bills or goals.'),
    setup(set, today),
    changes(state, set),
    outcome(base, result, changed),
    card({ title: 'Funds at the end of each month' },
      fundsChart({
        months: result.rows.map((r) => r.month),
        series: [...(changed ? [{ name: 'With changes', kind: 'scenario', values: result.rows.map((r) => r.closing) }] : []), { name: 'Current plan', kind: 'baseline', values: base.rows.map((r) => r.closing) }],
        label: `Funds at the end of each month. ${summaryText(result)} The table below has every figure.`,
      }),
      monthTable(result)),
    goalTable(base, result, changed),
    saved(ctx),
  ];
}

function summaryText(r) {
  return `${formatMonth(r.rows.at(-1).month)} closes at ${formatMoney(r.closing)}.${r.firstNegative ? ` Funds first fall below zero in ${formatMonth(r.firstNegative)}.` : ''}`;
}

function setup(set, today) {
  const months = Array.from({ length: 25 }, (_, i) => addMonths(monthOf(today), i));
  if (!months.includes(draft.startMonth)) months.push(draft.startMonth);
  const opening = moneyInput('opening', draft.opening, { signed: true, fk: 'sim-opening' });
  const problem = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'Enter a valid amount, such as 15000.');
  opening.addEventListener('change', () => {
    let value;
    try { value = readMoney(opening, '', { optional: true, signed: true }) ?? 0; } catch { opening.setAttribute('aria-invalid', 'true'); problem.hidden = false; return; }
    set('opening', value);
  });
  return card({ title: 'Starting point' },
    h('div', { class: 'three' },
      field('Start month', select('startMonth', months.map((m) => [m, formatMonth(m)]), draft.startMonth, { fk: 'sim-start', onchange: (e) => set('startMonth', e.target.value) })),
      field('Look ahead', select('horizon', HORIZONS.map((n) => [n, `${n} months`]), String(draft.horizon), { fk: 'sim-horizon', onchange: (e) => set('horizon', Number(e.target.value)) })),
      field('Funds at the start of that month', opening, { hint: 'Money free to spend. Leave out savings already set aside for goals.' })),
    problem,
    draft.startMonth === monthOf(today) && h('p', { class: 'hint' }, 'This month combines what has already happened with what is still planned, so use what you had on the 1st.'));
}

function changes(state, set) {
  return card({ title: 'Changes to try', aside: draft.changes.length > 0 && button('Reset to baseline', () => { set('changes', []); toast('Back to your current plan.'); }, { class: 'button small', fk: 'sim-reset' }) },
    draft.changes.length > 0 && h('ul', { class: 'rows' }, draft.changes.map((c) => h('li', {}, h('button', { type: 'button', class: 'row', fk: `change-${c.id}`, onclick: () => changeForm(state, set, c) },
      h('span', { class: 'row-main' },
        h('span', { class: 'row-title' }, [CHANGE_TYPES[c.type].label, describeTarget(state, c)].filter(Boolean).join(': ')),
        h('span', { class: 'row-sub' }, [when(c), c.note].filter(Boolean).join(' · '))),
      !CHANGE_TYPES[c.type].noAmount && money(c.amount, { plus: CHANGE_TYPES[c.type].signed }))))),
    !draft.changes.length && h('p', { class: 'quiet-line' }, 'You are looking at your current plan.'),
    button('Add a change', () => changeForm(state, set), { class: 'button primary', fk: 'sim-add' }));
}

function when(c) {
  if (!CHANGE_TYPES[c.type].ends) return formatDate(c.from);
  return c.to ? `${formatDate(c.from)} to ${formatDate(c.to)}` : `From ${formatDate(c.from)}`;
}

function changeForm(state, set, change = null) {
  const choices = {
    incomeSources: state.incomeSources.filter((s) => !s.archived).map((s) => [s.id, s.label]),
    bills: state.bills.filter((b) => !b.archived && b.kind !== 'card').map((b) => [b.id, b.name]),
    goals: state.goals.map((g) => [g.id, g.name]),
  };
  const usable = Object.entries(CHANGE_TYPES).filter(([, t]) => !t.target || t.targetOptional || choices[t.target].length);
  const type = select('type', usable.map(([key, t]) => [key, t.label]), change?.type ?? 'purchase', { onchange: () => draw() });
  const target = h('div');
  const amount = moneyInput('amount', change?.amount ?? null, { signed: true });
  const amountPart = h('div');
  const from = dateInput('from', change?.from ?? (draft.startMonth === monthOf(app.today) ? app.today : `${draft.startMonth}-01`), { required: true });
  const to = dateInput('to', change?.to);
  const dates = h('div', { class: 'two' });
  let targetSelect = null;

  function draw() {
    const t = CHANGE_TYPES[type.value];
    const options = t.target ? [...(t.targetOptional ? [['', t.targetOptional]] : []), ...choices[t.target]] : null;
    targetSelect = options && select('target', options, change?.targetId ?? options[0][0]);
    target.replaceChildren(...(targetSelect ? [field({ incomeSources: 'Income', bills: 'Bill', goals: 'Goal' }[t.target], targetSelect)] : []));
    amountPart.replaceChildren(...(t.noAmount ? [] : [field(t.amountLabel, amount, { class: 'amount-field', hint: type.value === 'raise' ? 'Enter it the way the source does, gross or take-home. Deductions are worked out again.' : null })]));
    dates.replaceChildren(...[field(t.ends ? 'From' : 'Date', from), t.ends && field(type.value === 'gap' ? 'Until' : 'Until (optional)', to)].filter(Boolean));
  }
  draw();

  openForm({
    title: change ? 'Edit change' : 'Add a change',
    submitLabel: change ? 'Update' : 'Add',
    body: [field('What changes?', type), target, amountPart, dates, field('Note (optional)', textInput('note', change?.note))],
    onSubmit(form) {
      const t = CHANGE_TYPES[type.value];
      const next = {
        id: change?.id ?? uid('chg'),
        type: type.value,
        targetId: targetSelect?.value || null,
        amount: t.noAmount ? 0 : readMoney(amount, t.signed ? 'Enter an amount, such as −2000 to spend less.' : 'Enter a valid amount.', { signed: t.signed, ...(t.signed ? {} : { min: t.zero ? 0 : 1 }) }),
        from: from.value,
        to: t.ends ? to.value || null : null,
        note: form.elements.note.value.trim(),
      };
      if (!from.checkValidity() || !next.from) throw new FieldError('Enter a valid date.', from);
      if (type.value === 'gap' && !next.to) throw new FieldError('Enter when income starts again.', to);
      if (next.to && next.to < next.from) throw new FieldError('The end date must be on or after the start date.', to);
      set('changes', change ? draft.changes.map((c) => (c.id === change.id ? next : c)) : [...draft.changes, next]);
    },
    actions: change ? [{ label: 'Remove', danger: true, run(close) { set('changes', draft.changes.filter((c) => c.id !== change.id)); close(); } }] : [],
  });
}

function outcome(base, result, changed) {
  const last = result.rows.at(-1).month;
  const difference = result.closing - base.closing;
  return h('div', { class: 'stack' },
    h('div', { class: 'totals' },
      h('p', {}, `Funds at the end of ${formatMonth(last)}`, money(result.closing)),
      changed && h('p', {}, 'Compared with current plan', money(difference, { plus: true })),
      h('p', {}, `Lowest point, ${formatMonth(result.lowest.month)}`, money(result.lowest.closing))),
    result.firstNegative
      ? h('p', { class: 'note bad' }, icon('alert'), h('span', {}, h('strong', {}, `Funds first fall below zero in ${formatMonth(result.firstNegative)}.`), ' You would need savings or credit to cover the gap.'))
      : h('p', { class: 'note good' }, icon('check'), 'Funds stay at or above zero the whole time.'),
    uncoveredNote(result),
    result.deficits > 0 && h('p', { class: 'note warn' }, icon('alert'), `${result.deficits === 1 ? '1 month spends' : `${result.deficits} months spend`} more than comes in. A deficit only becomes a problem when funds run out.`));
}

/** Bills that simulated pay cannot cover. They still count in the totals. */
function uncoveredNote({ rows }) {
  const list = rows.flatMap((r) => r.uncovered.map((b) => `${b.name} in ${formatMonth(r.month)}, ${formatMoney(b.amount)}`));
  return list.length > 0 && h('div', { class: 'note warn' }, icon('alert'), h('div', {},
    h('p', {}, h('strong', {}, 'Some bills are not covered by the pay they are linked to.'), ' They are still counted below.'),
    h('ul', {}, list.slice(0, 5).map((text) => h('li', {}, text)), list.length > 5 && h('li', {}, `and ${list.length - 5} more`))));
}

const monthTable = (result) => h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Monthly projection, scrolls sideways' },
  h('table', { class: 'data' },
    h('caption', {}, 'Monthly projection'),
    h('thead', {}, h('tr', {}, ['Month', 'Opening', 'Net income', 'Direct expenses', 'Shared bills', 'Other expenses', 'Goals', 'Surplus or deficit', 'Closing'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, result.rows.map((r) => h('tr', { class: r.negative ? 'negative-row' : '' },
      h('th', { scope: 'row' }, formatMonth(r.month, { short: true })),
      h('td', {}, money(r.opening)), h('td', {}, money(r.netIncome)),
      h('td', {}, money(r.direct + r.gap), r.gap > 0 && h('span', { class: 'cell-note bad' }, `${formatMoney(r.gap)} not covered`)),
      h('td', {}, money(r.bills)), h('td', {}, money(r.other)), h('td', {}, money(r.goals)),
      h('td', {}, money(r.surplus, { plus: true }), r.deficit && h('span', { class: 'cell-note' }, 'Deficit')),
      h('td', {}, money(r.closing), r.negative && h('span', { class: 'cell-note bad' }, r.month === result.firstNegative ? 'First below zero' : 'Below zero')))))));

function goalTable(base, result, changed) {
  if (!result.goals.length) return null;
  const done = (g) => (g.reached ? 'Reached' : g.completion ? formatMonth(g.completion) : 'No estimate');
  return card({ title: 'Goal completion' }, h('div', { class: 'scroll' }, h('table', { class: 'data compact' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Goal'), h('th', { scope: 'col' }, 'Current plan'), changed && h('th', { scope: 'col' }, 'With changes'))),
    h('tbody', {}, result.goals.map((g, i) => h('tr', {}, h('th', { scope: 'row' }, g.name), h('td', {}, done(base.goals[i])), changed && h('td', {}, done(g), done(g) !== done(base.goals[i]) && h('span', { class: 'cell-note' }, 'Changed'))))))));
}

function saved({ state, today, render }) {
  const name = draft.id && byId(state.scenarios, draft.id)?.name;
  const compare = (label, scenario) => {
    // Everything is judged from the same starting point, so only the changes differ.
    const r = runScenario(state, { ...scenario, startMonth: draft.startMonth, horizon: draft.horizon, opening: draft.opening }, today);
    return h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, money(r.closing)), h('td', {}, money(r.lowest.closing)), h('td', {}, r.firstNegative ? formatMonth(r.firstNegative, { short: true }) : 'Never'), h('td', {}, String(r.deficits)));
  };
  return card({ title: 'Saved scenarios' },
    h('div', { class: 'button-row' },
      name && button(`Save “${name}”`, () => commit((d) => saveScenario(d, draft), `${name} saved.`), { fk: 'sim-save' }),
      button(name ? 'Save as new' : 'Save this scenario', () => nameForm(render), { fk: 'sim-save-new' }),
      name && button('Start a new one', () => { draft = newScenario(today); render(); }, { fk: 'sim-new' })),
    state.scenarios.length > 0 ? [
      h('ul', { class: 'rows' }, state.scenarios.map((s) => h('li', { class: 'row static' },
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, s.name), h('span', { class: 'row-sub' }, `${s.changes.length} ${s.changes.length === 1 ? 'change' : 'changes'}, ${s.horizon} months from ${formatMonth(s.startMonth)}`)),
        h('span', { class: 'button-row tight' },
          button('Open', () => { draft = clone(s); render(); toast(`${s.name} opened.`); }, { class: 'button small', fk: `open-${s.id}`, 'aria-label': `Open ${s.name}` }),
          button('Delete', () => confirmAction({ title: `Delete ${s.name}?`, message: 'Only the saved scenario is removed.', confirmLabel: 'Delete', onConfirm() { if (draft.id === s.id) draft = { ...draft, id: null, name: '' }; commit((d) => deleteScenario(d, s.id), `${s.name} deleted.`); } }), { class: 'button small', fk: `delete-${s.id}`, 'aria-label': `Delete ${s.name}` }))))),
      disclosure('compare', 'Compare scenarios',
        h('p', { class: 'hint' }, 'All of them use the start month, length and opening funds chosen above.'),
        h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': 'Scenario comparison, scrolls sideways' }, h('table', { class: 'data' },
          h('thead', {}, h('tr', {}, ['Scenario', 'Closing funds', 'Lowest point', 'Below zero', 'Deficit months'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, compare('Current plan', baselineOf(draft)), state.scenarios.map((s) => compare(s.name, s)))))),
    ] : h('p', { class: 'quiet-line' }, 'Save a scenario to come back to it or compare it with others.'));
}

function nameForm(render) {
  openForm({
    title: 'Save scenario',
    body: field('Name', textInput('name', '', { 'data-first': true, maxlength: 60, placeholder: 'New laptop in March' })),
    onSubmit(form) {
      const record = commit((d) => saveScenario(d, { ...draft, id: null, name: form.elements.name.value.trim() }), 'Scenario saved.');
      draft = clone(record);
      render();
    },
  });
}
