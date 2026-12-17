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
