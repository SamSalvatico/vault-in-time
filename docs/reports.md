# Read reports and plan a contribution

## Choose a report period

Follow the [desktop report steps](https://samsalvatico.github.io/vault-in-time/docs/read-a-report/#desktop) to select dates and filters and apply them.

The default period is the last 12 months. Select **Last 6 months** or another shortcut to apply its dates and the selected report settings immediately. **All recorded history** starts at the first matching record. It ends today or on the last recorded date if that date is later.

In web Reports, hold the left mouse button and drag across **Asset history** to select dates. Release the button to apply the dates and your selected account, asset type, and cash settings.
Select **Restore previous period** to return to the previously applied dates and keep the currently applied filters.

## Read the results

| Section | What it shows |
| --- | --- |
| Asset history | Starting value, ending value, wealth change, and end-of-day values for investments, cash, and total assets. Gaps show where required values are missing. |
| Allocation and concentration | Values by exposure at the end of the period. |
| Unrealized profit/loss | Recorded value minus remaining purchase cost for holdings on the To date, before sale fees and taxes. |
| Investment return | Gain in EUR, purchase payments, disposal proceeds, and dividends and coupons for each instrument. Open **Cash-flow audit** to see source records. |
| Realized profit/loss | Proceeds from sales and redemptions in the period, less the purchase cost allocated to them. |

Asset history opens by default. Table filters control which rows you see. Use the report settings to change the data that the totals and charts use.

### Check the valuation

Vault In Time uses the latest available price or cash snapshot on or before each report date. In **Asset history**, open **View source data** to see quantities, costs, balances, and source dates.

A missing price or cash snapshot makes the combined valuation incomplete. Vault In Time shows a known subtotal where possible. An explicit zero is a known value. Missing cash does not prevent profit or loss calculations for fully priced investments.

If a broker never holds cash, turn off **This account holds cash** in **Accounts**. The report still includes the investments in that account.

Allocation percentages require a complete valuation, a positive total, and no negative balances. If these conditions fail, the report shows values in EUR. Cash has its own category. Historical allocations use the current instrument classifications.

### Interpret wealth change and return

Wealth change includes new savings. Vault In Time omits the percentage when the starting value is zero.

Investment return uses the closing value before **From date** and the closing value on **To date**. It includes trades and separately recorded net dividends and coupons within both dates. Broker cash and cash adjustments are outside this calculation. Missing boundary prices can make the gain unavailable.

Realized profit/loss uses weighted-average purchase cost and the recorded settlement amounts. Separate income payments stay outside this calculation. Vault In Time does not annualize the cost-based percentage.

## Inspect an instrument

Select an instrument in **Investment return** to see its holdings, purchases, sales, redemptions, dividends, and coupons. The page opens with the applied report period and account. **Last 6 months** and **All history** keep the same account selection.

**Gain before sale fees** uses the saved quote. **Recorded gain** uses the broker settlement, or the quote less the disposal fee when the settlement is blank. Both deduct the allocated purchase cost. Each percentage uses that same cost and is unavailable when the cost is zero. A recorded settlement may already include fees, taxes, and income.

**Estimated gain after tax** deducts the disposal fee, allocated purchase cost, and estimated tax from the proceeds before withholding. The tax estimate uses the rules and inputs effective on each sale or redemption date. Instrument Details shows the input it needs when the estimate is unavailable. [Estimate tax on a sale or redemption](records.md#estimate-tax-on-a-sale-or-redemption)

## Plan a contribution

1. Open Planning by adding `?view=planning` to the app address.
2. Select the accounts to include.
3. Enter target percentages for the exposure categories.
4. Check that the targets total exactly 100%. Use up to two decimal places.
5. Select **Save targets and accounts**.
6. Enter a valuation date up to today.
7. Enter the contribution in EUR after you reserve fees.
8. Select **Update plan**.

The plan compares invested holdings with your targets and suggests a budget for each exposure. It excludes cash balances. Missing prices prevent the calculation. Use a zero contribution to review your current allocation.

Vault In Time saves the target percentages and account selection. It keeps the date and contribution amount only for the current plan. Enter any trades you make in **Transactions**.
