import { formatDay } from '../core/dates.js';
import { formatMoney, sum } from '../core/money.js';
import { accountBalance, accountName } from '../core/model.js';
import { h, icon } from '../ui/dom.js';
import { correctBalanceForm, deleteCorrection, transferForm } from '../ui/forms.js';
import { accountForm } from '../ui/setup.js';
import { accountType, button, card, disclosure, empty, money, pageHead, tag } from '../ui/parts.js';

export function accounts({ state, today }) {
  const active = state.accounts.filter((a) => !a.archived);
  const archived = state.accounts.filter((a) => a.archived);
  const balances = active.map((a) => ({ account: a, balance: accountBalance(state, a) }));
  const held = sum(balances.filter((b) => b.account.type !== 'card'), (b) => b.balance);
  const owed = -sum(balances.filter((b) => b.account.type === 'card'), (b) => b.balance);
  const moves = state.transactions.filter((tx) => tx.kind === 'transfer' || tx.kind === 'adjustment').sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt ?? 0) - (a.createdAt ?? 0)));

  return [
    pageHead('Accounts',
      active.length > 1 && button('Transfer', () => transferForm(), { fk: 'transfer' }),
      button('Add account', () => accountForm(), { class: 'button primary', fk: 'add-account' })),
    active.length > 0 ? [
      h('div', { class: 'totals' },
        h('p', {}, 'Estimated money held', money(held)),
        h('p', {}, 'Estimated card debt', money(owed))),
      h('ul', { class: 'card-grid' }, balances.map(({ account, balance }) => accountCard(account, balance))),
    ] : empty('Accounts are optional. Add one if you want BDGT to estimate its balance as you record expenses and income.'),
    moves.length > 0 && card({ title: 'Transfers and corrections' },
      h('ul', { class: 'rows' }, moves.slice(0, 50).map((tx) => moveRow(state, tx, today))),
      moves.length > 50 && disclosure('older-moves', `Older entries (${moves.length - 50})`, h('ul', { class: 'rows' }, moves.slice(50).map((tx) => moveRow(state, tx, today))))),
    archived.length > 0 && disclosure('archived-accounts', `Archived accounts (${archived.length})`,
      h('ul', { class: 'card-grid' }, archived.map((a) => accountCard(a, accountBalance(state, a))))),
  ];
}

function accountCard(account, balance) {
  const isCard = account.type === 'card';
  return h('li', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, account.name), tag(accountType(account))),
    h('p', { class: 'figure-value small' }, money(isCard ? Math.abs(balance) : balance)),
    h('p', { class: 'row-sub' }, isCard ? (balance > 0 ? 'in credit, estimated' : 'owed, estimated') : account.opening === null ? 'estimated, no opening balance set' : 'estimated balance'),
    account.notes && h('p', { class: 'row-sub' }, account.notes),
    h('div', { class: 'button-row' },
      !account.archived && isCard && button('Pay card', () => transferForm(null, { toAccountId: account.id, title: `Pay ${account.name}`, amount: balance < 0 ? -balance : null }), { class: 'button small', fk: `pay-card-${account.id}` }),
      !account.archived && button('Correct balance', () => correctBalanceForm(account), { class: 'button small', fk: `correct-${account.id}`, 'aria-label': `Correct balance of ${account.name}` }),
      button('Edit', () => accountForm(account), { class: 'button small', fk: `edit-${account.id}`, 'aria-label': `Edit ${account.name}` })));
}

function moveRow(state, tx, today) {
  if (tx.kind === 'adjustment') {
    return h('li', { class: 'row static' }, h('span', { class: 'mark' }, icon('plan')),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, `${accountName(state, tx.accountId)} corrected`), h('span', { class: 'row-sub' }, formatDay(tx.date, today))),
      money(tx.delta, { plus: true }),
      button('Delete', () => deleteCorrection(tx), { class: 'button small', 'aria-label': `Delete correction of ${formatMoney(tx.delta)}` }));
  }
  return h('li', {}, h('button', { type: 'button', class: 'row', fk: `tx-${tx.id}`, onclick: () => transferForm(tx) },
    h('span', { class: 'mark' }, icon('next')),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, `${accountName(state, tx.fromAccountId)} to ${accountName(state, tx.toAccountId)}`, tx.occurrenceId && tag('Card bill')),
      h('span', { class: 'row-sub' }, [formatDay(tx.date, today), tx.description].filter(Boolean).join(' · '))),
    money(tx.amount)));
}
