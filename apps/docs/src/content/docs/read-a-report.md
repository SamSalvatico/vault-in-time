---
title: Read a report
description: Check the portfolio value, its source records, and any missing inputs.
---

## Android

1. Open **Overview** and choose a valuation date. For the [fictional transaction](../record-a-transaction/), choose 2 November 2026.
2. Read the total tracked assets, exposure chart, and historical values. Tap an exposure to open its holdings in **Portfolio details**.
3. Check the missing-value count. Select **Update values** to add a balance or price for this valuation.

## Desktop

1. After a broker import, select **Check value on** the date shown. You can also open **Overview** and set **Valuation date**.
2. Compare the quantities, quotes and their dates under **Investments** with the broker file. Under **Cash**, compare each balance and snapshot date with your statement.
3. If you see **Known subtotal**, check the missing inputs. Select **Add balance** or **Add price** next to the affected account or instrument. Save the observation and return to the same valuation date. Use **Open Cash snapshots** or **Open Price history** to edit a saved record.

For example, on 2 November 2026, 5 ETF units at 110 EUR give 550 EUR. A bond with 1,000 EUR nominal at 98% gives 980 EUR. With a recorded cash balance of 230 EUR, total tracked assets are **1,760 EUR**.

### Compare dates

1. Open **Reports**. Set **From date** and **To date**, and choose the accounts and asset types to include.
2. Select **Update reports**. For the [fictional transaction](../record-a-transaction/), set the start date to 1 November 2026 and the end date to 2 November 2026.
3. Read **Ending value**. Under **Asset history**, open **View source data** to see quantities, prices, balances, and source dates.

For the fictional transaction, 5 units at the last quote of 110 EUR give an investment value of 550 EUR. With 230 EUR cash, total tracked assets are **780 EUR**.

Vault In Time uses the latest available price or cash snapshot on or before the valuation date. A missing input can make the total incomplete. An explicit zero tells the app that the balance is known.

## Update a valuation

Open **Update values** from **Overview** on Android or desktop. The list shows missing values first. It also shows the earlier balances and prices that the valuation uses.

Use the date on your statement or quote. On desktop, you can review and save several balances or prices together. On Android, save one item and continue from the list. Use **Edit existing record** to correct an observation for the same date.

Use **Skip** to leave an item for this visit. A skipped missing input still counts as missing. **Saved this visit** shows the dates of the new observations that the valuation uses.

## Track pension funds

1. Open **Records** and select **Pension funds**. On Android, open the record type selector first.
2. Select **Add pension fund** and enter a name. You can also enter the provider and notes.
3. Select **Add snapshot**. Use the date on your statement. Enter total contributions through that date and the fund value in EUR. Include personal payments, employer payments and TFR. Enter total withdrawals if applicable.
4. For later statements, use **Update values** on **Overview**. Check the previous totals and enter the new fund value. Recording a snapshot leaves cash balances unchanged.

Open the fund to compare contributions and value on the chart. Edit or delete a snapshot below it. Each fund can have one snapshot per date. If a correction reduces cumulative amounts between statements, check the change before you confirm it.

The difference equals fund value plus withdrawals minus contributions. With EUR 20,000 contributed, EUR 5,000 withdrawn and EUR 18,000 remaining, the difference is EUR 3,000 (15%). The combined percentage uses total contributions across open funds. Zero contributions have no percentage. These figures are separate from investment returns, profit or loss, and contribution planning.

**Overview** and **Reports** each have an **Include pension funds** switch. On Android, find the Reports section below the pension summary on Overview. Both switches start off and stay on this device. When enabled, only the remaining value counts. Each valuation uses the latest snapshot on or before that date. Earlier dates stay unchanged.

Select **Close fund** and enter only the additional final withdrawal. If you already recorded it, enter zero. This saves a zero balance and removes the fund from updates and combined figures. A zero value alone leaves the fund open. Use **Reopen fund** to resume updates or remove the closing snapshot. Reopening retains the snapshot until you change it.

Backups and sync include the funds and their history. Update both devices before syncing pension records.
