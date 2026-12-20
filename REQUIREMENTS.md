# BDGT — Household budgeting web app

## Purpose

Build on the existing BDGT website to help a household answer four questions quickly.

1. What can we spend this month?
2. Which bills are coming up, and which still need attention?
3. If our income, expenses or savings plans change, how much will we have left each month?
4. Where did this month's money come from, and where did it go?

Make recording an expense the fastest action in the app. Pool income by default and let users pay selected expenses directly from an income source first. Account balances can be approximate, but every transaction must affect the budget exactly once.

## Implementation brief for Codex

- Inspect the existing project, deployment setup and data format first. Identify what can be reused, outline a short plan, then implement and test the changes. Preserve working features and existing user data.
- Keep BDGT lightweight and client-side. Use the existing stack where practical and minimize dependencies. Support GitHub Pages under a repository subpath, including assets, navigation and page refreshes.
- Keep financial data on the device. Require no server, sign-in, bank connection, paid API or cloud database. Never send financial data to analytics or other external services.
- Use **BDGT** consistently. Default to Philippine pesos (PHP), format amounts with the ₱ symbol and preserve centavo precision. Use integer centavos or equivalent exact decimal arithmetic.
- Design for phones, tablets and desktops. Use readable text, large touch targets, labeled controls, keyboard navigation and visible focus. Pair status colors with words or icons.

## 1. Home and navigation

Home opens on the current month. Keep the category list easy to reach even when several bills are overdue.

| Area | What the user sees and does |
| --- | --- |
| Monthly summary | Switch months and see combined net income, the amount entering the shared budget, spending and goal contributions. Show **Remaining today** and **Projected month-end** side by side for the current month so upcoming commitments are visible. |
| Bill alerts | See overdue bills first, then bills due today and soon. Show name, amount, due date, time remaining and a **Mark paid** action. Collapse long lists behind a visible count and **View all**. |
| Add an expense | Tap a category, enter the amount and save. On wider screens the list can use a grid. |
| Recent expenses | Review and edit recent entries or open the full Activity list. |

Keep **Home**, **Activity**, **Accounts**, **Simulator** and **Goals** easy to reach. Provide separate **Income**, **Bills** and **Settings** views through secondary navigation. Link directly from the income summary and bill alerts to their respective views. Add a **View money flow** action to the monthly summary that opens the chart for the selected month.

### Quick expense entry

- Open a compact form with the category selected, today's date filled in and the amount field focused. A positive amount is the only additional required input.
- Allow changes to the category and date. Offer an optional **Paid from** account, an **Unspecified** choice and an optional description. Saving must work without any accounts configured.
- Show confirmation and refresh the summary, history and affected account immediately. Canceling leaves the data untouched.
- Start with Food, Groceries, Transport, Shopping, Utilities, Health, Leisure and Other. Allow users to create, rename, reorder and archive categories. Preserve historical entries when a category is archived.

## 2. Income and deductions

### Shared income

Show how much remains after each step from gross income to take-home pay, then to the shared budget after direct expenses, and finally to the remaining balance after shared spending and goal contributions. Use a compact breakdown that works on a phone. Show both planned and actual amounts for the selected month.

Show combined income on Home. Show individual source details only in Income, when editing a funding choice and in the optional source breakdown in Money Flow. Use neutral styling and user-defined or alphabetical ordering. Never rank earners. Attribute an expense to a source only when the user explicitly links them.

### Income management

- Let users add, edit, pause, resume and remove multiple sources. Preserve past receipts when a source stops.
- Capture a label, type, gross or take-home amount, payment date or schedule, deductions, optional receiving account and notes. Include salary, bonus, freelance work, business income, allowance and custom types.
- Support one-time payments and recurring schedules. Generate expected payments and let users confirm the actual amount, receipt date and receiving account. A salary forecast alone never increases an account balance.
- Allow fixed amounts, percentages, predefined formulas and manual deduction overrides per source. Support custom deductions such as loans or insurance. Deduct each item once before pooling take-home income.
- Accept an already-net amount without applying deductions. For mixed entries, show gross and deductions for known amounts, add net-only receipts separately and label the combined net total. Never infer an unknown gross salary.

### Expenses paid directly from income

- Offer **Fund from** when adding or editing an expense or recurring bill. Default to **Shared budget**. Choosing **Income source** lets the user select a source and the payday or schedule to use. Also let users add or link these expenses from Income. Keep the optional **Paid from** account separate from this funding choice.
- Support **Once**, **Every payment** and a recurring bill schedule. For example, a monthly insurance payment can come from the first salary payment of each month, even when the user is paid twice monthly. Reuse the bill's existing schedule and reminders. Allow an override or skip for one occurrence without changing future ones.
- Apply direct expenses to take-home pay after payroll deductions. Only the remainder enters the shared budget. Keep these expenses in Activity and their spending categories. Exclude any amount already withheld through payroll or already deducted from a net-only entry.
- Preview the linked expenses and the amount going to the household when confirming a receipt. Allow amount adjustments or deferral. On confirmation, automatically record each accepted expense once and resolve its bill reminder. Reuse any existing linked payment. A scheduled receipt alone affects projections only. BDGT records payments locally and never initiates a bank transfer.
- If the selected payment is missing or insufficient, flag the uncovered amount and keep the affected bill open. Let the user adjust it, choose another payment or explicitly switch to the shared budget. Never silently charge the shared budget. Keep the full obligation in the forecast and show any funding gap even if the household as a whole has a surplus.

### Philippine salary preset

Offer an editable preset by default when adding a gross salary. Include employee SSS, PhilHealth, Pag-IBIG and BIR withholding tax. Allow each item to be disabled or overridden. Leave the preset off for net-only entries and other income types unless applicable and selected.

Before implementing the calculations, verify the applicable schedules against official agency publications. Record source links and effective dates alongside the versioned rules. Apply the appropriate compensation basis, brackets, caps, employee shares, taxable pay and pay frequency. Avoid charging a full monthly contribution on each payday.

Label computed deductions as estimates and show the breakdown in Income. If no verified rule covers a payment, explain the gap and accept manual deductions or take-home pay. Preserve confirmed receipts when rules change.

## 3. Recurring bills and reminders

Keep a bill's recurring schedule separate from each amount due. A bill can be due without having been paid.

- Let users add, edit, pause and archive bills. Store the bill name, category, fixed amount or variable estimate, due date, recurrence, optional preferred account, reminder lead time, notes and active status.
- Support configurable reminders, including 1, 3, 7 and 14 days before the due date. Use **Upcoming**, **Due soon**, **Due today**, **Overdue**, **Paid** and **Skipped**. Recalculate using local calendar dates when the app opens, regains focus or crosses midnight.
- Show unresolved alerts on Home even after the month changes. Keep them visible until paid or skipped. In-app alerts are required. Browser notifications are optional, and the app must make no promise of alerts while closed.
- From **Mark paid**, prefill the expected amount, today's date and preferred account. Let the user adjust them, then create one linked expense or link an existing expense. Replace the estimate with the actual payment in the forecast.
- Paying twice or refreshing must never create a second payment. Editing the linked expense updates the bill. Deleting it reopens that occurrence after confirmation. Skipping affects only that occurrence and creates no expense.

### Schedule rules for bills and income

Support weekly, every two weeks, twice monthly, monthly and annual schedules. Allow custom intervals where practical. Twice monthly uses two calendar dates. Every two weeks uses a 14-day interval.

Give each occurrence a stable identity tied to its schedule and original due date. Reopening, importing or visiting a future month must not duplicate it. For a missing day such as February 31, use the last day of that month and retain the original day for later months. Allow a one-off change or a change to this and future occurrences without rewriting history.

## 4. Activity and accounts

**Activity** lists expenses newest first, including identifiable bill payments. Support search by description, filters by date, category and account, monthly totals, editing and deletion. Recalculate affected totals and balances after changes, including when a transaction moves to another month or account.

**Accounts** lists cash, bank accounts, e-wallets, credit cards, savings and custom accounts. Store a name, type, optional opening balance and notes. Show estimated balances, allow manual corrections and transfers, and support archiving while preserving history.

| Action | Household budget | Account tracking |
| --- | --- | --- |
| Receive income | Add net income once | Increase the selected account if supplied |
| Pay directly from income | Count the direct expense once before pooling the remainder | When the same account receives the pay and covers the expense, credit take-home pay and debit the expense once. The net balance change equals the remainder. |
| Record spending or pay a regular bill | Count one expense | Reduce the selected asset balance or increase card debt |
| Leave the account unspecified | Count the entry normally | Leave balances unchanged |
| Transfer funds or correct a balance | No income or spending | Update the affected balances |
| Pay a credit card for recorded purchases | No second expense | Reduce the paying account and card debt |
| Contribute to a goal | Reduce spendable funds once | Link any associated transfer to the same contribution |

Allow a credit card payment reminder to resolve through a transfer. Show it as a payment obligation without counting the underlying purchases twice. Never block expense entry because a balance is missing or appears insufficient.

## 5. Monthly planning and calculations

Plan each month using expected income after deductions, recurring bills, other spending and savings goals. Allow optional category limits and month-specific overrides. Keep bill estimates separate from everyday spending plans, even when they share a category.

| Figure | Calculation |
| --- | --- |
| Net income | Gross receipts less their deductions, plus receipts entered as net |
| Direct expenses | Expenses paid from a linked income receipt, including linked bills |
| Amount entering the shared budget | Net income less direct expenses |
| Shared spending | Everyday expenses and paid bills funded from the shared budget |
| Actual spending | Direct expenses plus shared spending, counting each expense once |
| Net goal contributions | Contributions less withdrawals back to spendable funds |
| Remaining today | Amount entering the shared budget this month less shared spending and actual net goal contributions this month |
| Projected month-end surplus | Forecast net income less forecast direct expenses, shared spending and net goal contributions, counting each occurrence once |
| Projected closing funds in Simulator | Opening spendable funds plus projected month-end surplus |

Use actual dates for recorded cash movements. Forecast each scheduled item once, using the confirmed amount when available and the estimate while pending. A payment in a different month replaces the original forecast and appears in its payment month.

For a partially completed month, include only the unspent part of each everyday spending plan and the outstanding part of each planned goal contribution alongside actuals. Spending above plan stays visible. A category limit is a warning threshold and does not create another expense. Show deficits as negative amounts.

## 6. Goals

- Give each goal a name, target amount, starting savings and planned monthly contribution. Support a target date, priority, linked account and active, paused or completed status.
- Show current savings, remaining amount, progress, contributions by month and estimated completion date. With a deadline, show the monthly amount needed to reach it, rounded up to a centavo.
- Record actual contributions, extra deposits and withdrawals separately from the plan. Starting savings count toward progress only. A linked account does not automatically assign its entire balance to a goal.
- Forecast contributions only for active goals. Cap the last planned deposit at the remaining target and release later allocations. If there is no monthly contribution, show that a completion date cannot yet be estimated. Handle reached targets and past deadlines without dividing by zero.

## 7. Budget simulator

Open a separate Simulator view using the household plan as the baseline. Let users choose a start month, opening spendable funds and a horizon of 3, 6, 12, 24 or 36 months. Default opening funds to zero when unknown. Keep money already set aside for goals out of this amount.

1. Populate the baseline from scheduled income and deductions, bills, planned everyday spending, one-time items and active goals. Apply direct expenses before pooling each payment. Recalculate these amounts when simulated pay changes and flag any uncovered bills.
2. Let users try a raise, temporary income gap, bonus, bill change, large purchase, spending adjustment or revised goal contribution. Support effective dates and optional end dates.
3. Show monthly opening funds, net income, bills, other expenses, goal contributions, surplus or deficit and closing funds. Carry each closing amount into the next month. Provide a trend chart and an accessible monthly table.
4. Distinguish a monthly deficit from a negative closing balance. Highlight the first month funds fall below zero and show how the scenario changes goal completion dates.
5. Allow reset to baseline and saving, reopening and comparing named scenarios. Keep simulations isolated from live transactions, balances, plans and schedules. Any action to apply a plan must preview changes and require confirmation.

## 8. Local data and JSON backups

- Autosave accepted changes to browser `localStorage` and restore on reopening. If storage fails, show a clear warning, keep current work in memory and offer JSON export.
- Provide **Export JSON** and **Import JSON** in Settings. Explain that browser data is local to this browser and device and that the downloaded file is a portable backup.
- Export a versioned JSON document containing preferences, categories, accounts, transactions, income sources, deduction settings, schedules, occurrence states, monthly plans, overrides, goals, contribution history and saved scenarios. Preserve stable IDs, funding choices and links between sources, receipts, bills and expenses. Treat expenses in older backups without a funding choice as shared. Recompute derived totals on load.
- Validate file structure, supported version, amounts, dates, IDs and references before replacing any data. Show a summary, offer a backup and require confirmation before overwriting existing data. Canceling or rejecting an invalid file must leave current data intact.

## 9. Money Flow

Add a dedicated **Money Flow** view with an interactive Sankey diagram. Each band represents an amount of money. Use a common scale so a ₱10,000 band is twice as wide as a ₱5,000 band.

### What the diagram shows

- **Income sources.** Combine sources by default. A **Show individual income sources** toggle reveals each source's name and amount. Turning it off also hides source details in tooltips and the accessible table. Home stays combined.
- **Payroll deductions.** Split known gross income into deductions by type and take-home pay. Net-only receipts start at take-home pay. Never invent gross amounts or deduct payroll items twice.
- **Direct expenses.** Branch these payments off before the shared pool. Combine them by category by default. When source details are visible, show each direct payment branching from the selected source's take-home pay to its expense category.
- **Shared budget.** Merge only the remainder of each receipt. End source colors at the pool. Never draw a direct expense from the pool a second time.
- **Spending.** A category can receive both direct and shared payments. Show its combined total and let users expand it to see individual expenses and recurring bills, with dates and amounts. Count each payment once.
- **Goals and remainder.** Show contributions to each goal separately from spending. Show withdrawals as funds returned from goals. Route any surplus to **Remaining**. For a deficit, show the negative balance and a **Shortfall** band covering the gap. Exclude that band from income.

### Controls and behavior

- Allow month selection and switching between **Actual** and **Projected**. Start on Actual. Reuse the calculations in section 5 and update the chart when records change. Exclude account transfers, balance corrections and card repayments for purchases already counted.
- Label bands with exact peso amounts. On hover, tap or keyboard focus, show the amount and percentage of the relevant total. Name the denominator, such as “₱6,000 · 30% of spending”. Omit percentages when the total is zero.
- Use distinct, consistent colors for income, deductions, spending, goals and remaining funds. Lay out the chart left to right on wide screens and top to bottom on phones. Keep labels readable without relying on color or hover. Provide the same breakdown in an accessible table.

## 10. Acceptance checks

Use fictional fixtures. The deduction amounts below are test inputs, independent of statutory rates.

| Check | Expected result |
| --- | --- |
| Quick entry | With no accounts, select Food, enter ₱125.50 and save. One expense appears today. Reloading preserves it. |
| Pooled income | A ₱50,000 salary with ₱5,000 manual deductions plus a ₱10,000 net bonus gives ₱55,000 combined net. Home shows no contributor comparison. |
| Direct recurring expense | A ₱50,000 salary less ₱5,000 in payroll deductions leaves ₱45,000 take-home pay. A ₱3,000 recurring insurance payment comes directly from that salary. Confirming pay puts ₱42,000 into the shared budget, records one Insurance expense and clears the reminder. After ₱2,000 in shared groceries, total spending is ₱5,000 and ₱40,000 remains. |
| Twice-monthly pay | Link a ₱3,000 monthly bill to the first of two ₱20,000 net paychecks. The two payments contribute ₱17,000 and ₱20,000 to the pool. Money Flow shows one ₱3,000 branch before the pool. Reloading or restoring a backup preserves the link and the single payment. |
| Insufficient income | A ₱2,000 receipt cannot cover a linked ₱3,000 bill. Show the ₱1,000 gap, leave the bill unpaid and make no automatic charge to shared funds. |
| Money Flow breakdown | Using the pooled income example, show ₱55,000 net by default. Reveal the two sources and the ₱5,000 deduction. With ₱14,000 in rent, ₱6,000 in groceries and ₱5,000 saved toward a goal, show ₱30,000 remaining. Groceries represent 30% of spending. Hiding the sources leaves every total unchanged. |
| Money Flow forecast | With ₱10,000 received, ₱8,000 spent and a ₱3,000 unpaid utility bill, Actual shows ₱2,000 remaining. Projected shows a ₱1,000 shortfall. Pay the bill and open Utilities. The payment appears once and both views show the same shortfall. |
| Upcoming commitments | With ₱20,000 received, ₱5,000 spent, a ₱3,000 unpaid bill and ₱2,000 still planned for a goal, Home shows ₱15,000 remaining today and ₱10,000 projected at month-end. Paying the bill as estimated changes only the first figure to ₱12,000. |
| Recurring reminders | A bill due on the 10th with three days' notice appears on the 7th, is due today on the 10th and overdue on the 11th. Skipping it leaves the next occurrence intact. |
| Variable bill | Pay an estimated ₱3,200 bill for ₱3,050. The forecast improves by ₱150. One expense remains after a second tap and reload. Deleting it restores the reminder. |
| Calendar boundaries | A monthly item starting January 31 falls on February 28 or 29 and March 31. Revisiting March creates no duplicates. |
| Accounts | Record a ₱900 card purchase, then pay the card from a bank account. Spending stays ₱900. A manual balance correction leaves that total unchanged. |
| Monthly plan | With ₱10,000 planned for everyday spending and ₱6,000 already spent, forecast ₱4,000 more. At ₱11,000 spent, forecast ₱11,000 total. |
| Goal | Start at ₱7,500 toward ₱10,000 with ₱1,000 per month. Forecast ₱1,000, ₱1,000 and ₱500, then stop. Forecasting leaves actual savings at ₱7,500. |
| Simulator | From zero, ₱80,000 net less ₱25,000 bills, ₱30,000 other spending and ₱10,000 ongoing savings leaves ₱15,000 monthly. A ₱40,000 purchase in month two gives closing funds of ₱15,000, −₱10,000 and ₱5,000. Reset restores ₱45,000 at month three without changing live data. |
| Backup and restore | Export and import into a fresh browser. Totals, links, paid states and saved scenarios match. Invalid JSON, an unsupported version and a canceled import leave existing data unchanged. |
| Deployment | Test expense entry, bill payment and navigation on mobile, tablet and desktop under a GitHub Pages repository path. Refresh each view and check that controls and assets remain usable. |

Before handoff, run the project's existing checks and add focused tests for money calculations, Money Flow totals, payroll rule boundaries, recurrence, duplicate prevention, simulation isolation and JSON round trips. Summarize changes, verification results, payroll sources and any remaining limitations.
