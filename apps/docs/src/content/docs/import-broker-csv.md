---
title: Import a broker CSV
description: Preview and import instruments, opening positions, or transactions on desktop.
---

Use **Broker CSV** on desktop to import a broker file. If you already hold investments, a holdings file can give Vault In Time a starting point for tracking them.

## Set up the import

1. Select **Import broker file** on **Welcome**. For later imports, open **Settings → CSV import → Broker CSV**.
2. Open **Import notes** for Directa export instructions and any notes saved with your mappings. Choose your export under **CSV file**.
3. Under **Import format**, use **Directa portfolio** if Vault In Time detects it. You can also choose a saved format or select **Map a new format**. For a new format, check the header row and delimiter. Select **Read columns** if you change them. Choose the **Record type**, then map the columns.
4. For opening positions or transactions, choose the **Broker account**. Use **Add broker account** to create one and return to the same file. Keep **This account holds cash** selected if you track cash in that account.
5. For opening positions, use the date at the end of which the broker reported the holdings. Leave **Opening date** blank to use a mapped date column. If the file supplies prices from a different date, enter the **Price observation date**.

## Review and save

1. Select **Preview**, then open **Needs attention**. Match unfamiliar instruments to existing records or create them. Check the quotation convention. Correct CSV errors and select the corrected file, or exclude rows that you want to leave out.
2. For opening positions, compare the quantity and remaining cost with the broker statement. Review each price separately. Select the CSV quote and choose **Apply price choice** to include it. Replacing a saved price affects all accounts that hold the instrument.
3. Select **Save reviewed import**. Check the saved counts and open **Skipped rows and items to check** to see repeats, excluded rows, holding differences, or prices that need attention.
4. To reuse a new mapping, name it and select **Save import format**. Select **Check value on** the date shown to open **Overview** with that date and the import summary. [Check and correct the valuation](../read-a-report/#desktop).

When you save a format, you can add import notes. If you add notes, enter them in English. You can also add Italian notes. The app shows English if Italian notes are empty. Use **Saved import formats** to edit or clear notes later.

## Use opening positions

An opening position records the quantity and remaining cost for one instrument in one account at the end of the opening date. For example, if the statement shows 12 units at the end of 30 June, start with 12 units on 30 June. Import later trades from 1 July onward.

If the account already has an opening position or trades for that instrument, the preview compares the snapshot with the tracked holding and skips importing an opening position. Check differences in **Records → Opening positions** or **Records → Transactions**. Then [check the report](../read-a-report/).

You can still import a price observation for a tracked holding. The Directa import offers the value in **Prezzo**. It compares **Valore attuale** with the reported price and **Bid** to determine the quotation convention.

A matched instrument supplies the convention when the CSV cannot establish one. For a new instrument, choose the convention when you create it. If the CSV indicates a different convention from the selected instrument, verify the instrument in **Records → Instruments** before you import the row.

## Try a fictional Directa file

Save these lines as `demo-portfolio.csv` and import them in an empty test dataset.

```csv
Data estrazione : 2026/11/02 16:55:14;;;;;;;
Strumento;Ticker;Isin;Prezzo;Quantita;Valore di carico;Valore attuale;Divisa
Demo World ETF;DEMOETF;XX0000000001;110,00;5;500,00;550,00;EUR
Demo Bond;DEMOBOND;XX0000000002;;1000;970,00;;EUR
```

In the review, create the ETF with a per-unit quotation and the bond with a percentage quotation. Apply the ETF price. After saving, use **Check value on 02/11/2026**. Add the bond quote of 98% and the cash balance of 230 EUR on that date. Check for **1,760 EUR** in total. Import the file again to confirm the same positions and price are skipped.
