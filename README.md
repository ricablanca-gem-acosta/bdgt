# BDGT

A household budgeting app that runs entirely in the browser. It answers four questions: what can we spend this month, which bills still need attention, what changes if our income or plans change, and where this month's money came from and went.

It is a static site: plain HTML, CSS and JavaScript modules, with no build step, dependencies, server or sign-in.

## Your data

- Everything is saved in this browser's `localStorage`, on this device. Nothing is uploaded, and the page's security policy blocks network requests.
- Clearing browser data erases it, and other browsers or devices cannot see it. Use **Settings → Export JSON** for backups.
- The backup is plain text. Keep it somewhere private.
- Backups from before direct expenses still import, and everything in them is treated as shared. Data saved by this version cannot be opened by an older copy of BDGT.
- Before data version 3, a fixed deduction was taken in full on every payday. Older data is corrected when it opens. Confirmed receipts keep their amounts.
- Data version 4 added start months to plans and goals. Plans and goals saved earlier keep applying to every month, as before.
- On `https://<user>.github.io/<repository>/`, every project site of the same GitHub user shares one browser storage area. Only publish BDGT next to sites you trust, or give it its own domain.

## Run it locally

Browsers do not load JavaScript modules from `file://`, so use a local web server:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

## Test it

```bash
sh tests/run.sh
```

This uses Node.js if it is installed, and otherwise the JavaScript engine that ships with macOS. You can also open `/tests/` through the local server. The tests use made-up data and never touch a saved budget.

## Publish

1. Open the repository's **Settings → Pages** on GitHub.
2. Under **Build and deployment**, choose **Deploy from a branch**.
3. Select the `main` branch and `/ (root)` folder, then click **Save**.
4. Wait for the Pages build to finish. The published URL will appear on the Pages settings screen.

Push changes to `main` to publish updates. All links are relative and views live in the URL hash (`#/bills`), so the app works under a repository path and every view can be refreshed.

## How the figures work

| Figure | Meaning |
| --- | --- |
| Direct expenses | Expenses paid out of a payment before the rest is shared |
| Shared budget | Net income, less direct expenses |
| Spending | Direct and shared expenses together |
| Remaining today | Net income received this month, less spending and goal contributions so far |
| Projected month-end | The same, plus everything still expected this month |

- Money is stored as whole centavos. Dates are calendar dates, without time zones.
- Pay that arrives more than once a month shows one payday beside the full month.
- A fixed deduction you type, including your own amount for SSS, PhilHealth, Pag-IBIG or tax, is the total for the month. It is split across the month's paydays, or taken on the first or last one. A deduction you add yourself can also be taken in full on every payday. Percentages apply to each payday's gross pay.
- Twice-a-month income added partway through a month counts both of that month's paydays by default. If it starts later, Income says which payday is left out and can add it.
- Each scheduled item counts once: the estimate while it is pending, the real amount in the month it was paid.
- Overdue bills from earlier months are carried into the current projection. Expected income from earlier months is not, until you confirm it arrived.
- Paying a credit card is a transfer. The purchases were already counted as spending, so a balance owed from before you started using BDGT is never counted as spending.
- A category limit only warns. It covers all spending in the category, including bills.
- A plan can change from any month. Earlier months keep the plan they had, a later change is replaced, and a month with its own plan keeps it. Choosing **Every month, earlier ones too** applies the plan to all months.
- A goal's monthly contribution starts in the month you choose. New goals start in the current month. Months before the start plan nothing for that goal, and the completion date and amount needed each month count from the start.
- Simulator scenarios never change real data. There is no "apply" action.

## Expenses paid directly from income

An expense or bill is normally paid from the shared budget. Set **Fund from** to **Income source** when it comes out of someone's pay first. You can also add or link one from the source under **Income**.

- **Which payment:** a bill can use the first or last payment of the month it is due, the latest payment on or before its due date, or every payment. One occurrence can use a different payment without changing the rest.
- **Pay that comes twice a month:** choose the 1st or 2nd half of every month, for a bill or when adding an expense. A half that did not arrive is never swapped for the other one. The bill is flagged instead.
- **Confirming pay** lists what that payment covers and what is left for the shared budget. Each item can be paid, given another amount, moved to the next payment, left unpaid, paid from the shared budget, or marked as already taken out. Confirming records each expense once and clears its reminder. If it was already recorded, that record is used.
- **Not enough pay:** the bill stays unpaid and the missing amount is shown, even if the household has money left over. The forecast still counts the whole bill. Nothing moves to the shared budget unless you choose it.
- **A skipped payment** does not move its bills to another payday. They are flagged until you decide.
- **Already deducted by payroll:** an expense with the same name as one of the source's payroll deductions is treated as the same payment, so it is not counted twice. Rename it if it is separate. For income entered as take-home only, BDGT cannot check this, so leave out anything already taken out.
- An expense and the payment it comes from must be in the same month. Deleting a payment asks whether to delete the expenses it paid or move them to the shared budget.
- Removing a source that pays for bills archives it. Its bills stay linked and are flagged.

- **Under Income,** each income's estimate goes on past take-home pay to what it pays directly and what it adds to the shared budget, for the next payday and its month. It uses the same figures as the forecast on Home. A payday from an earlier month that was never confirmed shows what confirming it would suggest instead, because the forecast no longer counts it.

**Paid from** is separate: it only says which account the money left.

## Deposit plan

**Income** shows a deposit plan for the selected month: how much of each income goes where.

- Each income pays its own direct expenses first. The shared budget's bills, everyday spending and goal contributions are then split so that every income gives the same share of what it has left. No income is asked for more than it brings in, and incomes are listed alphabetically.
- Amounts are grouped by account. **Keep** means the money can stay in the account the pay arrives in, because that account pays for it. **Move** means it goes to another account, such as a bill's paid-from account or a goal's savings account. Bills and goals without an account, and everyday spending, are set aside by purpose. Money stays where it arrives whenever it can, so there are as few transfers as possible.
- The part of a bill that its payday cannot cover goes to the account that bill is paid from.
- If the month's pay is not enough, bills are covered first, then everyday spending, then goals, and what is not covered is listed. Money taken out of a goal that month is used before any income.
- Amounts use the same figures as the forecast on Home, so what is left over matches **Remaining**. BDGT never moves money itself.

## Money Flow

**Money Flow** draws the selected month as bands, all on one scale: twice the money is twice the width. Open it from the menu or with **View money flow** on Home.

- It rearranges the same monthly figures Home uses, so the totals always match. **Projected** adds what is still expected, including the unspent part of everyday plans.
- Income starts as one combined band. Individual sources appear only after you turn them on, and the switch goes back off when you leave the view.
- With individual sources on, **Where each income goes** shows each one as a bar: what it adds to the shared budget, then what it pays directly. The bars share one scale and are listed alphabetically. Open an income's list to see the expenses it pays. The chart goes away with the sources.
- Income recorded only as take-home pay counts as it is. When it is mixed with gross pay, the starting total is called "combined income", because BDGT never guesses a gross amount.
- Direct expenses branch off before the shared budget and go straight to their category. A category's total includes both kinds. Anything pay does not cover is drawn as a striped "Not covered by pay" band.
- Each percentage names what it is a share of, such as "30% of spending".
- Bands thinner than one pixel get a hairline so they stay visible. The table under the diagram lists every amount.

## Text for an AI assistant

**Settings → Ask an AI assistant → Create text** turns the household's figures into text to paste into an AI assistant. It asks for a short, pointed summary and specific advice.

- BDGT only copies the text. It never sends it. Once pasted, the AI service can read it and may keep it, so the text is shown first and can be edited.
- It covers this month, past months, spending by category, bills, goals, balances and a 12-month outlook. The amounts match the app, and it lists what is missing.
- If your records begin partway through a month, that month is marked and left out of the averages.
- Income is combined. Names of income sources and accounts, expense descriptions and notes are left out. Names of categories, bills, goals and deductions are included.

## Philippine payroll preset

The preset estimates employee deductions on a gross salary. Every line can be switched off or overridden. The rules are in [`js/core/payroll.js`](js/core/payroll.js) and were checked against these publications on December 20, 2026.

| Deduction | Rule used | In effect from | Source |
| --- | --- | --- | --- |
| SSS | 5% of the monthly salary credit, ₱5,000 to ₱35,000 | January 2025 | [Circular 2024-006](https://www.sss.gov.ph/wp-content/uploads/2024/12/CI-2024-006-Publication.pdf), [contribution table](https://www.sss.gov.ph/sss-contribution-table/) |
| PhilHealth | Half of 5% of basic pay, ₱10,000 floor and ₱100,000 ceiling | January 2024 | [Circular 2020-0005](https://www.philhealth.gov.ph/circulars/2020/circ2020-0005.pdf), [Advisory 2025-0002](https://www.philhealth.gov.ph/advisories/2025/PA2025-0002.pdf), [Advisory 2026-0042](https://www.philhealth.gov.ph/advisories/2026/PA2026-0042.pdf) |
| Pag-IBIG | 2% of pay up to ₱10,000 (1% if pay is ₱1,500 or less) | February 2024 | Circular 460, as quoted in [DBM Circular Letter 2024-2](https://www.dbm.gov.ph/wp-content/uploads/Issuances/2024/Circular-Letter/CIRCULAR-LETTER-NO-2024-2-DATED-FEBRUARY-01-2024.pdf) |
| Withholding tax | Weekly, semi-monthly and monthly tables, after the contributions above | January 2023 | [RR 11-2018](https://bir-cdn.bir.gov.ph/local/pdf/RR%20No.%2011-2018.pdf), [Annex E](https://bir-cdn.bir.gov.ph/local/pdf/Annex%20E%20RR%2011-2018.pdf) |

Monthly contributions are split across the paydays in a month, or taken on one of them if you choose. When no verified rule covers a payment, such as withholding tax on pay every two weeks or a payday before a rule took effect, the app says so and accepts your own figures.

Not covered: year-end tax adjustment, the 13th-month exemption, supplementary pay, GSIS, and employer shares. These are estimates, so check them against a payslip. To update a rule, add a dated version to `payroll.js` and extend the tests. Confirmed receipts keep the amounts they were saved with.

## Limits

- Reminders appear only while BDGT is open. It does not send notifications.
- There is no offline mode: the page needs a connection to load, even though the data is local.
- Philippine pesos only.

## Code map

| Path | Contents |
| --- | --- |
| `js/core/` | Money, dates, schedules, payroll, direct expenses, budget, deposit plan, money flow and its geometry, simulator, text for AI assistants, backups and storage. No page code. |
| `js/ui/` | Form, chart, diagram and layout helpers |
| `js/views/` | One file per view |
| `tests/` | Tests for `js/core/` |
