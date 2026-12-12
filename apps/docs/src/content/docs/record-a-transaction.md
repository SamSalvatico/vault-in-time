---
title: Record a transaction
description: Add an account and instrument, then record a fictional purchase.
---

Use the fictional names and amounts below to try a purchase. Keep the example separate from your own records.

## Android

1. Open **Records → Accounts** and select **Add account**. Enter `Demo broker` as the name and `Example Finance` as the institution. Select **Broker**, keep cash enabled, and save.
2. Open **Instruments** and select **Add instrument**. Enter `Demo World ETF`. Select **ETF**, **Equity**, and **EUR per unit**, then save.
3. Open **Transactions** and select **Add transaction**. Choose the demo account and instrument. Enter `2026-11-01`, select **Buy**, and enter a quantity of `5`, a quote of `100`, and a fee of `0`. Save the transaction.
4. Open **Prices** and set **Price date** to `2026-11-02`. Under **Manual price observation**, choose the demo instrument and enter `110` for the quote. Select **Save manual price**.
5. Open **Cash** and select **Add cash snapshot**. Choose the demo account and enter a balance of `230` for `2026-11-01`. Save the snapshot.

## Desktop

1. Open **Records → Accounts** and select **Add account** if the form is closed. Enter `Demo broker` for **Account name** and `Example Finance` for **Institution**. Set **Account kind** to **Broker**, leave **This account holds cash** selected, and select **Save account**.
2. Open **Instruments**. Enter `Demo World ETF` for **Instrument name**. Set **Asset type** to **ETF**, **Exposure** to **Equity**, and **Quotation convention** to **EUR per unit**. Select **Save instrument**.
3. Open **Transactions**. Set **Date** to `01/11/2026`. Select the demo account and instrument from the search results. Select **Buy**. Enter `5` for **Quantity or nominal amount**, `100` for **Quote**, and `0` for **Fee**. Select **Save transaction**.
4. Open **Prices** and select **Add price**. Set **Date** to `02/11/2026`, choose the demo instrument, and enter `110` for **Quote**. Select **Save price**.
5. Open **Cash snapshots**. Set **Date** to `01/11/2026`, choose the demo account, and enter `230` for **Balance**. Select **Save cash snapshot**.

Vault In Time uses the purchase quote as the price for 1 November if no price exists for that date. The cash snapshot gives the end-of-day cash balance after the purchase. [Check the result in your report](../read-a-report/).
