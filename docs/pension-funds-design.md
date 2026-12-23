# Pension fund tracking

The owner can track a pension fund with two figures from a statement. Record how much has gone into the fund and what it is worth on the same date.
The [glossary](../GLOSSARY.md) defines the pension terms used here.

## Create and update a fund

In **Pension funds**, create a separate entry for each fund. Only the name is required. The provider and notes are optional.
Use EUR for all amounts.

Default the snapshot date to today. Allow the owner to select an earlier date.
Use **Update values** to record pension snapshots alongside cash balances and instrument prices.
Show the previous contributions and fund value beside the new inputs. Use the latest snapshot before the chosen date for these amounts.

| Field | What to enter | First snapshot | Later snapshots |
| --- | --- | --- | --- |
| Total contributions | All personal payments, employer payments, and TFR paid into the fund through that date | Required | Prefill the previous total |
| Fund value | What the owner's savings are worth on that date | Required | Leave blank for a fresh value |
| Total withdrawals | All withdrawals through that date | Optional, starts at zero | Prefill the previous total |

The owner can copy these amounts from a statement without entering individual payments.
Recording a snapshot leaves bank and broker cash balances unchanged. The snapshot gives no payment dates or source accounts.

## Review and correct history

Plot fund value and total contributions as two lines on the fund's detail page.
Below the chart, list all snapshots with their dates, amounts, differences, and edit controls.

- Keep one snapshot per fund per day. For an existing date, offer to edit the saved snapshot. A new date preserves earlier entries.
- Ask for confirmation before deleting a snapshot.
- Accept zero for each amount and reject negative amounts.
- Warn if cumulative contributions or withdrawals decrease. Allow the owner to confirm a correction. A drop in fund value alone needs no warning.

## Show pension values

Hide the pension summary on **Overview** until the owner records a fund.
Then show the pension summary even when pensions are excluded. Label it **Excluded from total** while the switch is off.
Show each fund's value and the combined pension value separately from cash and investments.
Give **Overview** and **Reports** independent **Include pension funds** switches.
Both start off. Remember each choice separately. When the owner opts in, add the combined pension value once.

For example, an owner has €50,000 in cash and investments and two pension funds worth €18,000 and €5,500.
The pension subtotal is €23,500. Total assets are €50,000 by default and €73,500 with pensions included.

## Read pension performance

Show the difference for each fund and for all open funds combined.

- **Difference in EUR** = fund value + total withdrawals − total contributions.
- **Difference (%)** = difference in EUR ÷ total contributions × 100. Omit the percentage when contributions are zero.

For the combined percentage, sum the amounts across open funds before dividing. Each fund's weight depends on its contributions.
These figures do not represent annualized or money-weighted returns because the snapshots omit individual payment dates.

| Fund | Contributions | Fund value | Withdrawals | Difference | Difference (%) |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | €20,000 | €23,500 | €0 | +€3,500 | +17.50% |
| B | €10,000 | €11,000 | €0 | +€1,000 | +10.00% |
| **Combined** | €30,000 | €34,500 | €0 | +€4,500 | +15.00% |

For example, a fund with €20,000 in contributions, €5,000 in withdrawals, and €18,000 remaining has a difference of +€3,000 (+15%).
Only the €18,000 still in the fund counts towards total assets when the owner includes pensions.

## Close or reopen a fund

Use **Close fund** to record the final withdrawal and a zero balance on the closing date.
Add the final withdrawal to any earlier withdrawals exactly once. A zero balance alone leaves the fund open.

For example, withdrawing the remaining €18,000 in the previous example brings total withdrawals to €23,000.
The final difference remains +€3,000. The owner can still inspect the fund's history and performance.

Remove closed funds from **Update values** and the current combined performance figures. Preserve their values in reports for dates before closure.
Allow the owner to reopen a fund and resume updates.

## Use pensions in reports

For each fund, use its latest snapshot on or before the report date. Show the snapshot date.
For example, a January value applies in February and March if the next snapshot is in April.
Before a fund's first snapshot, leave it out of the total. A first snapshot in June leaves January through May unchanged.

When the owner includes pensions in **Reports**, include their values in asset history and show a separate pension category in asset allocation.
Always exclude pensions from investment returns, realized and unrealized profit or loss, and the contribution planner.

## Use multiple devices

Support entry, editing, and history on desktop and Android from the first release.
Include funds and snapshots in backups, restores, and synchronization.
Keep the **Overview** and **Reports** choices on each device. Changing either choice on desktop leaves the phone's choices unchanged.

## Outside the first release

- Retirement projections, tax deductions, and pension tax calculations
- Automatic provider integrations
- Individual contribution transactions and breakdowns by personal payments, employer payments, or TFR
- Transfers between pension funds. Moving existing savings between funds does not count as a new contribution.
