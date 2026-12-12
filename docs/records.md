# Enter and find records

Follow the [first-report tutorial](first-report.md) to try these tasks with fictional data.

## Add accounts and instruments

Follow the [account, instrument, and transaction steps](https://samsalvatico.github.io/vault-in-time/docs/record-a-transaction/). Give each account a unique name.

Set tracking dates to control when an account appears in reports. Leave a date blank to keep that boundary open.

Open **Instruments** to add or edit instruments. Create one instrument for each investment, even if you hold it in more than one account. Vault In Time checks ISINs without regard to letter case.

Set **Quotation convention** before you enter transactions or prices. For **Percentage of nominal**, enter the nominal amount in the quantity field.

**Asset type** is the form of the instrument, such as an ETF or a bond. **Exposure** describes what drives its value. Vault In Time shows the exposure options for the selected asset type. For examples, open the Instrument guide next to **Asset type** or in **Settings**. [Instrument guide](instrument-guide.md)

Set **Default broker** to select a broker automatically when you enter a new transaction for the instrument. You can change the account before you save the transaction.

## Record trades, prices, and cash

Follow the [transaction and cash snapshot steps](https://samsalvatico.github.io/vault-in-time/docs/record-a-transaction/). Open **Records → Prices** and select **Add price** to enter a quote.

- Enter dates as `DD/MM/YYYY`. Use a comma or a dot as the decimal separator. Omit thousands separators.
- Use Tab and Shift+Tab to move between fields. Search for accounts or instruments by name, ID, or ISIN where applicable. Use the arrow keys to highlight a match. Press Enter to select it.
- Select **Save and add another** to enter a series of records. The form keeps the applicable date, account, instrument, and action. Press Alt+N to start a new row.
- Press Escape to close an open search list or cancel an unsaved edit. Save your changes before you refresh the page.
- Use **Edit** or **Delete** to correct saved records. Use **Earlier** or **Later** to change the order of same-day trades for the same account and instrument. Vault In Time rejects a change if a later disposal would exceed the available quantity.

Purchase fees increase the weighted-average purchase cost. If you enter **Total paid** or **Total received**, Vault In Time uses that amount as the settlement total, including the fee.

A new transaction supplies the price for its date if no price exists. Vault In Time saves the transaction and the price together. Edit prices separately if you later change or delete a transaction.

Select **Adjust broker cash** in the transaction form to preview the cash change before you save. A sale for €100 with a €5 fee adds €95 to calculated broker cash. You can also enable the adjustment when you edit a saved trade.

Vault In Time starts with the latest cash snapshot and applies selected adjustments dated after it. A cash snapshot already includes activity on its date. Without a cash snapshot, the balance is unknown. Pasted and imported trades leave this option off.

## Estimate tax on a sale or redemption

Use desktop or Android to estimate tax for an ordinary taxable brokerage account.

Open **Shared tax rules** in **Settings** or in the instrument form to compare the rules by asset type.

1. Declare Italy as the dataset tax residence in **Settings**.
2. Select shared default tax rules or a manual rate in the instrument form. Enter the date the setting takes effect. Enter an earlier setting for any historical sales or redemptions that need it.
3. If you use default tax rules for a bond, enter its tax eligibility. Enter a qualifying public-debt share only if the ETF or fund qualifies for the Italian default fund rule. Enter `0` when the reported share is zero.
4. If you use a manual rate, enter a percentage from 0 to 100. You can save the instrument with the rate blank and fill it in later.
5. After you save a sale or redemption, open the saved transaction to see the estimate or the input it needs.

Enter the broker's actual cash settlement in **Total received**. Enter disposal proceeds before withholding and fees in the separate estimate field. For a redemption that includes a coupon, enter the principal proceeds in that field. If both amounts are blank, the app uses the saved quote where it can determine the proceeds.

For plain bonds, use the disposal amount for the security itself. Separate accrued interest and original issue discount when the broker provides a breakdown.

Shared rules apply from 1 July 2014 for ordinary shares, plain bonds with known tax eligibility, and eligible ETFs and funds. Use a manual rate for certificates, ETCs, and ETNs. The default fund rule excludes purchase and disposal fees from taxable gain. It applies the 26% rate to 48.08% of the gain attributable to qualifying public debt and to all of the remaining gain. Recorded gain still accounts for fees. [Italian Revenue Agency guidance](https://def.finanze.it/DocTribFrontend/getPrassiDetail.do?id=%7B6CFD0316-A7D4-459F-96CB-57C34CADF7F1%7D)

## Record dividends and coupons

1. Open **Investment income**.
2. Select **Add income**.
3. Enter the payment date, account, and instrument.
4. Choose **Dividend** or **Coupon** for **Payment type**.
5. Enter the net EUR amount. Use a dot as the decimal separator.
6. Select **Save income**.

You can enter a zero amount or record a receipt after you sell the instrument. A receipt leaves holdings and broker cash unchanged. Keep income already included in a trade settlement in that transaction.

## Check observation dates

**Accounts** shows the latest recorded cash snapshot for each account. **Instruments** shows the latest recorded price for each instrument. The **Stale** badge identifies observations older than the cutoff shown above each table. The cutoff is seven calendar days by default.

To change the cutoff, copy the root `.env.sample` to `.env`. Set `VITE_STALE_AFTER_DAYS` to a whole number of days. Restart development mode or run `pnpm build` for the production UI.

If the account has no snapshot, Vault In Time shows **No snapshot**. If the instrument has no price, Vault In Time shows **No price**. An account with cash tracking off shows **Not applicable**. Vault In Time shows the date without a **Stale** badge after a full sale or redemption. The same rule applies when an account reaches its tracking end date.

## Paste spreadsheet rows

1. Open **Records**, then choose **Transactions**, **Prices**, or **Cash snapshots**.
2. Select **Paste rows**.
3. Paste tab-separated rows.
4. Select **Preview rows**.
5. Correct errors or unresolved references.
6. Select **Review changes**.
7. Confirm any duplicate that you want to keep.
8. Select **Save batch**.

| View | Column order |
| --- | --- |
| Transactions | Date, account, instrument, action, quantity or nominal amount, quote, fee, actual total, note |
| Price history | Date, instrument, quote |
| Cash snapshots | Date, account, balance |

Use `buy`, `sell`, or `redemption`. The last three transaction columns are optional. A blank fee means zero. You can use `YYYY-MM-DD` dates in pasted rows.

Blank account and instrument cells can use the current form or the preceding resolved row. Check the resolved values in the preview. If a date already has a price or cash snapshot, edit that record in its own view.

If you change the source text, select **Preview rows** again. Vault In Time saves the batch only if all rows pass validation.

## Find saved records

Use search or open **Filters**. Values within one filter match any selected value. A row must match each active filter. Date and number ranges include their endpoints.

Dated record tables show the newest records first. Click a column heading to change the sort. Use **Restore default order** to return to the table’s default order. Missing values appear last.

**Reset filters** clears search and filters for the current table. It keeps the sort order. A page refresh restores the default table settings. If a filter hides a record after you save it, the save message tells you.

Clear search and filters before you reorder transactions. Restore the default sort order as well. In reports, table filters change visible rows. Use the report settings to change totals and charts.
