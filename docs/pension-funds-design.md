# Pension fund tracking

## Record a fund value

Use **Pension funds** to manage named funds and inspect each fund's history.
Use **Update values** to record pension snapshots alongside cash balances and instrument prices.
Show the previous contributions and fund value beside the new inputs.
For a new snapshot, copy contributions and withdrawals from the most recent snapshot before the chosen date.
Leave the new fund value blank so the owner enters a fresh value.

Each snapshot has two required amounts for the same date and one optional amount.

- **Total pension contributions** include all personal payments, employer payments, and TFR paid into the fund to date.
- **Fund value** is the value of the owner's savings on that date.
- **Total pension withdrawals** is optional. It starts at zero and represents all withdrawals through that date.

Default the date to today. Allow the owner to enter earlier dates and correct existing snapshots.
Keep earlier snapshots when the owner adds a new date. Leave bank and broker cash balances unchanged.

Accept zero for each amount and reject negative amounts. If cumulative contributions or withdrawals decrease, warn the owner and allow an explicit correction.
A drop in fund value alone requires no correction.

The owner can copy these amounts from a statement without entering individual payments.
The snapshot gives no payment dates or source accounts, so it cannot establish a cash transfer or a money-weighted return.

## Show pension values

Show each fund's value and the combined pension value separately from cash and investments.
Give **Overview** and **Reports** independent **Include pension funds** switches.
Both start off. Remember each choice separately. When the owner opts in, add the combined pension value once.

For example, an owner has €50,000 in cash and investments and two pension funds worth €18,000 and €5,500.
The pension subtotal is €23,500. Total assets are €50,000 by default and €73,500 with pensions included.

## Read pension performance

Show the pension difference in EUR and as a percentage of total pension contributions.
If contributions are zero, show only the difference in EUR.
Keep this measure separate from annualized returns.

| Contributions | Fund value | Withdrawals | Difference | Difference (%) |
| ---: | ---: | ---: | ---: | ---: |
| €20,000 | €23,500 | €0 | +€3,500 | +17.50% |
| €20,000 | €18,000 | €5,000 | +€3,000 | +15.00% |

In the second example, add €5,000 in withdrawals to the €18,000 fund value, then subtract €20,000 in contributions.
Only the €18,000 still in the fund counts towards total assets when the owner includes pensions.

## Review a fund's history

Plot fund value and total contributions as two lines on the fund's detail page.
Below the chart, list all snapshots with their dates, amounts, differences, and edit controls.

The owner can close a fund with a final zero-value snapshot and retain its history.
The first release excludes dedicated transfers between funds. Moving existing savings between funds does not count as a new contribution.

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
