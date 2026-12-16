---
title: Import a broker CSV
description: Preview and import instruments, opening positions, or transactions on desktop.
---

Use **Broker CSV** on desktop to import a broker file. If you already hold investments, a holdings file can give Vault In Time a starting point for tracking them.

## Set up the import

1. For a holdings or transactions file, create the destination account in **Records → Accounts** and set its kind to **Broker**.
2. Open **Settings** and select **CSV import** under **Backup and restore**. Select **Broker CSV**. Open **Import notes** for download instructions, then upload the file under **CSV file**.
3. Under **Import format**, use **Directa portfolio** if Vault In Time detects that format. You can also choose a saved format or select **Map a new format**. For a new format, check the header row and delimiter. Select **Read columns** if you change them. Choose the **Record type**, then map the columns.
4. For opening positions or transactions, choose the **Broker account**. For opening positions, use the date at the end of which the broker reported the holdings. To use the dates in a mapped date column, leave **Opening date** blank. A date entered here applies to the whole file. If the file supplies prices from a different date, enter the **Price observation date**.

## Review and save

1. Select **Preview**, then open **Needs attention**. Match unfamiliar instruments to existing records or create them. Check each instrument’s quotation convention and resolve rows that need a decision.
2. For opening positions, verify the quantity and remaining cost against the broker statement. Review the price separately. Use **Add price** if the date has no saved price, or **Replace price** if the saved price differs. Select the CSV price and choose **Apply price choice** to include it in the import. Replacing a saved price affects all accounts that hold the instrument.
3. Select **Save reviewed import**. To reuse a new custom mapping, give it a name and select **Save import format**. Then use **View instruments**, **View opening positions**, or **View transactions** to check the saved records.

When you save a format, you can add import notes. If you add notes, enter them in English. You can also add Italian notes. The app shows English if Italian notes are empty. Use **Saved import formats** to edit or clear notes later.

## Use opening positions

An opening position records the quantity and remaining cost for one instrument in one account at the end of the opening date. For example, if the statement shows 12 units at the end of 30 June, start with 12 units on 30 June. Import later trades from 1 July onward.

If the account already has an opening position or trades for that instrument, the preview compares the snapshot with the tracked holding and skips importing an opening position. Check differences in **Records → Opening positions** or **Records → Transactions**. Then [check the report](../read-a-report/).

You can still import a price observation for a tracked holding. The Directa import offers the value in **Prezzo**. It compares **Valore attuale** with the reported price and **Bid** to determine the quotation convention.

A matched instrument supplies the convention when the CSV cannot establish one. For a new instrument, choose the convention when you create it. If the CSV indicates a different convention from the selected instrument, verify the instrument in **Records → Instruments** before you import the row.
