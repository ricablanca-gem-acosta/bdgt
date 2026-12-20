import { formatDate, todayKey } from '../core/dates.js';
import { archiveCategory, moveCategory } from '../core/actions.js';
import { adviceText, hasFigures } from '../core/advice.js';
import { exportDocument, readBackup, summarize } from '../core/backup.js';
import { app, commit } from '../ui/context.js';
import { confirmAction, field, h, icon, openForm, toast } from '../ui/dom.js';
import { categoryForm, reminderSelect } from '../ui/setup.js';
import { button, card, categoryMark, disclosure, iconButton, pageHead } from '../ui/parts.js';

export function settings({ state }) {
  const active = state.categories.filter((c) => !c.archived);
  const archived = state.categories.filter((c) => c.archived);
  const file = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', tabindex: -1, 'aria-label': 'Backup file', onchange: importFile });
  const reminder = reminderSelect('reminder', state.prefs.reminderDays);
  reminder.dataset.fk = 'default-reminder';
  reminder.addEventListener('change', () => commit((d) => { d.prefs.reminderDays = Number(reminder.value); }, 'Default reminder updated.'));

  return [
    pageHead('Settings'),
    card({ title: 'Backup' },
      h('p', {}, 'BDGT keeps everything in this browser on this device. Nothing is uploaded. Clearing browser data erases it, and other browsers or devices cannot see it, so export a backup now and then.'),
      h('p', { class: 'row-sub' }, state.prefs.lastBackup ? `Last exported ${formatDate(state.prefs.lastBackup)}.` : 'No backup exported from here yet.'),
      h('div', { class: 'button-row' },
        button('Export JSON', exportData, { class: 'button primary', fk: 'export' }),
        button('Import JSON', () => file.click(), { fk: 'import' }), file),
      h('p', { class: 'hint' }, 'The file is a portable copy of your finances in plain text. Keep it somewhere private.')),
    card({ title: 'Ask an AI assistant' },
      h('p', {}, 'Turn your figures into text you can paste into an AI assistant. It asks for a short summary and specific advice on your budget, bills, goals and the year ahead.'),
      hasFigures(state)
        ? h('div', { class: 'button-row' }, button('Create text', adviceForm, { fk: 'advice' }))
        : h('p', { class: 'hint' }, 'Add your income, bills or a few expenses first.')),
    card({ title: 'Categories', aside: button('Add category', () => categoryForm(), { class: 'button small', fk: 'add-category' }) },
      h('ul', { class: 'rows' }, active.map((c, i) => h('li', { class: 'row static' },
        categoryMark(c), h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, c.name)),
        h('span', { class: 'button-row tight' },
          iconButton('up', `Move ${c.name} up`, () => commit((d) => moveCategory(d, c.id, -1)), { disabled: i === 0, fk: `up-${c.id}` }),
          iconButton('down', `Move ${c.name} down`, () => commit((d) => moveCategory(d, c.id, 1)), { disabled: i === active.length - 1, fk: `down-${c.id}` }),
          button('Rename', () => categoryForm(c), { class: 'button small', fk: `rename-${c.id}`, 'aria-label': `Rename ${c.name}` }),
          button('Archive', () => archive(c, true), { class: 'button small', disabled: active.length === 1, fk: `archive-${c.id}`, 'aria-label': `Archive ${c.name}` }))))),
      archived.length > 0 && disclosure('archived-categories', `Archived (${archived.length})`,
        h('ul', { class: 'rows' }, archived.map((c) => h('li', { class: 'row static' }, categoryMark(c), h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, c.name)),
          button('Restore', () => archive(c, false), { class: 'button small', fk: `restore-${c.id}`, 'aria-label': `Restore ${c.name}` })))))),
    card({ title: 'Reminders' },
      field('Remind me about new bills', reminder, { hint: 'Each bill can have its own setting. Reminders appear on Home when BDGT is open.' })),
    card({ title: 'Currency' }, h('p', {}, 'Philippine peso (₱), exact to the centavo.')),
  ];
}

/** The text is shown before anything is copied, and can be changed. BDGT never sends it anywhere. */
function adviceForm() {
  const text = h('textarea', { name: 'advice', class: 'long-text', value: adviceText(app.store.state, app.today), spellcheck: 'false' });
  const failed = h('p', { class: 'form-error', role: 'alert', hidden: true }, 'This browser did not allow copying. The text is selected, so copy it from the menu or with the keyboard.');
  openForm({
    title: 'Text for an AI assistant',
    submitLabel: 'Copy',
    wide: true,
    body: [
      h('p', { class: 'note warn' }, icon('alert'), h('span', {}, 'BDGT does not send this anywhere. Once you paste it, the AI service you choose can read it and may keep it.')),
      h('p', { class: 'hint' }, 'It includes your totals and the names of your categories, bills, goals and deductions. It leaves out account and income source names, expense descriptions and notes.'),
      failed,
      field('Text to copy', text, { hint: 'You can change or remove anything before copying.' }),
    ],
    onSubmit(form, close) {
      copy(text).then((copied) => {
        failed.hidden = copied;
        if (!copied) return;
        close();
        toast('Copied. Paste it into your AI assistant.');
      });
      return false;
    },
  });
}
async function copy(control) {
  try {
    await navigator.clipboard.writeText(control.value);
    return true;
  } catch {
    // Older browsers, and pages opened without HTTPS, only allow copying a selection.
    control.focus();
    control.select();
    return document.execCommand('copy');
  }
}

const archive = (c, on) => commit((d) => archiveCategory(d, c.id, on), `${c.name} ${on ? 'archived. Past entries keep it' : 'restored'}.`);

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const anchor = h('a', { href: url, download: name });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function exportData() {
  commit((d, today) => { d.prefs.lastBackup = today; });
  download(exportDocument(app.store.state), `bdgt-backup-${todayKey()}.json`);
  toast('Backup file created.');
}
export const downloadRaw = (text) => download(text, `bdgt-unreadable-data-${todayKey()}.json`);

async function importFile(event) {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  let text;
  try {
    text = await file.text();
  } catch {
    toast('That file could not be read. Nothing was changed.');
    return;
  }
  const backup = readBackup(text);
  if (backup.errors) {
    openForm({
      title: 'This file cannot be imported',
      body: [h('p', {}, 'Your current data was not changed.'), h('ul', { class: 'problems' }, backup.errors.map((e) => h('li', {}, e)))],
    });
    return;
  }
  const current = summarize(app.store.state);
  const { rows, first, last } = backup.summary;
  confirmAction({
    title: 'Replace your data?',
    confirmLabel: 'Replace',
    message: [
      h('p', {}, `${file.name}${backup.exportedOn ? `, exported ${formatDate(backup.exportedOn)}` : ''}. ${first ? `It covers ${formatDate(first)} to ${formatDate(last)}.` : 'It has no transactions.'}`),
      h('table', { class: 'data compact' },
        h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'Now'), h('th', { scope: 'col' }, 'In the file'))),
        h('tbody', {}, rows.map(([label, count], i) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', {}, current.rows[i][1]), h('td', {}, count))))),
      h('p', { class: 'note warn' }, icon('alert'), 'Importing replaces everything in this browser. It does not merge.'),
      button('Export my current data first', exportData),
    ],
    onConfirm() {
      app.store.replace(text);
      toast('Backup imported.');
    },
  });
}
