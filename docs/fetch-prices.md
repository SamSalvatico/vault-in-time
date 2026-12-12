# Fetch prices from EODHD

Vault In Time retrieves daily EUR closing prices for the listings you configure. Your EODHD subscription determines which listings and dates are available. See [Enter records](records.md#record-trades-prices-and-cash) to enter prices manually.

## Configure EODHD

1. Open **Settings → Automatic pricing**.
2. Enter your EODHD API key and select **Save and use local key**.
3. Open **Records → Instruments**, or select **Configure instruments** while reviewing quotes.
4. Edit the instrument and expand **EODHD provider**. Set the ticker and exchange.
5. Confirm that the instrument's quotation convention matches the listing.

**Market** is an optional description. The ticker and exchange identify the listing. Vault In Time checks the listing currency and uses the quote units from EODHD.

If you previously set a key in the desktop environment, enter it in Settings once. On Android and macOS, you can also select **Share local key** after connecting to an encrypted Drive dataset. A connected device with its own local key can select **Use shared key**. Use **Remove shared key** to remove it on other devices when they next sync. Use **Clear local API key** to remove a key saved on this device. Revoke a key in EODHD to stop it working immediately.

## Review and save prices

1. Open **Records → Prices** and select **Fetch quotes**.
2. Select a date and the instruments to check.
3. Select **Fetch prices**.
4. Review the quotes and source dates.
5. Confirm any replacement of an existing price.
6. Select **Save selected prices**.

EODHD must have a closing price for the exact date. Weekends, holidays, and closes that EODHD has yet to publish can return no price. You can save successful rows when other rows fail.

Vault In Time can reuse a lookup for instruments that share a listing. An uncached lookup can use one listing request and one historical price request.

## Review cached prices

**Minimum price-date gap (days)** gives the minimum gap between the last successful fetch date and another requested date. The default is seven days. After a successful 20 November fetch, the gap blocks dates from 14 to 26 November. Enter **0** to disable the minimum on this device.

Open **Records → Prices** and select **Review cached quotes** to inspect saved fetch results. You can retry failed requests. Changing the listing or quotation convention clears its confirmation and retained result.
