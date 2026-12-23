# Pension fund tracking

## Record a fund value

Use **Pension funds** to manage named funds and inspect each fund's history.
Use **Update values** to record pension snapshots alongside cash balances and instrument prices.
Show the previous contributions and fund value beside the new inputs.

Each snapshot has two required amounts for the same date and one optional amount.

- **Total pension contributions** include all personal payments, employer payments, and TFR paid into the fund to date.
- **Fund value** is the value of the owner's savings on that date.
- **Total pension withdrawals** is optional. It starts at zero and represents all withdrawals through that date.

Default the date to today. Allow the owner to enter earlier dates and correct existing snapshots.
Keep earlier snapshots when the owner adds a new date. Leave bank and broker cash balances unchanged.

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
Keep this measure separate from annualized returns.

| Contributions | Fund value | Withdrawals | Difference | Difference (%) |
| ---: | ---: | ---: | ---: | ---: |
| €20,000 | €23,500 | €0 | +€3,500 | +17.50% |
| €20,000 | €18,000 | €5,000 | +€3,000 | +15.00% |

In the second example, add €5,000 in withdrawals to the €18,000 fund value, then subtract €20,000 in contributions.
Only the €18,000 still in the fund counts towards total assets when the owner includes pensions.

## Use pensions in reports

For each fund, use its latest snapshot on or before the report date. Show the snapshot date.
For example, a January value applies in February and March if the next snapshot is in April.

When the owner includes pensions in **Reports**, include their values in asset history and show a separate pension category in asset allocation.
Always exclude pensions from investment returns, realized and unrealized profit or loss, and the contribution planner.
