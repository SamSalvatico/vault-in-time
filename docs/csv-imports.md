# Import CSV files

Open **Settings → CSV import** to download a template and see the column guide for each record type. Each file can contain up to 300 data rows.

Import these record types in order.

1. Accounts
2. Instruments
3. Transactions
4. Investment income
5. Cash snapshots
6. Prices

Import the record types that you need. Accounts and instruments must exist before you import records that refer to them.

## Import a file

1. Select the **CSV type**.
2. Select **Download template**.
3. Fill in the template. Use dates in `YYYY-MM-DD` format.
4. Use a dot as the decimal separator. Omit thousands separators.
5. If the template has a currency column, enter `EUR` or leave the field blank.
6. Select the file under **CSV file**.
7. Select **Preview**.
8. Correct any errors. Choose **Keep** or **Skip** for each duplicate that needs a decision.
9. Select **Save import**.

Vault In Time skips identical records when it can identify them. If a row conflicts with an existing value, correct the source file or edit the record in Vault In Time. If your data changes after the preview, preview the file again. If the save response is lost, use **Retry save** to retry the same import.

## Transactions and income

Use a stable transaction reference for recurring imports. The reference is optional, case-sensitive, and unique per account. A record without a reference can need a duplicate decision. If you skip a duplicate, Vault In Time leaves its existing reference as it was.

A transaction can supply a missing price for its date. Add cash snapshots before you expect a complete report.

For income, use `dividend` or `coupon` for `payment_type`. Use a net EUR amount of zero or more. The note and currency are optional. Enter separate income payments here. Keep income already included in a trade settlement in that transaction.

## Instrument options

- Choose shared default tax rules or manual tax with the rate left blank for the instruments the import creates. The setting starts on the import date. On the instrument, enter an earlier setting to cover older disposals. Existing instruments keep their tax settings.
- `exposure` uses the values in the column guide for the selected asset type. Leave it blank to keep an existing value or use the default for a new instrument.
- `default_broker` uses an existing broker account name or ID. Leave it blank to keep an existing value or leave a new instrument without a default broker.
- `market` is an optional description. `eodhd_ticker` and `eodhd_exchange` identify the listing and must form a pair. Blank values preserve existing information. Confirm the quotation convention in Vault In Time before you fetch prices.

See [Fetch prices from EODHD](fetch-prices.md) and [Enter and find records](records.md).
