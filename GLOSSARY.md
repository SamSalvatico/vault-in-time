# Personal Financial Assets

The financial assets tracked by one person across banks, brokers, and pension providers, including historical values and the profit or loss on investment holdings.

## Language

**Instrument**:
A particular investment, such as an ETF, bond, stock, certificate, or fund, whose identity is independent of the accounts holding it.
_Avoid_: Holding, asset name

**Market**:
An optional descriptive label for an instrument's market, independent of the listing used to obtain its prices.
_Avoid_: Exchange code

**Pricing listing**:
The listing, identified by its ticker and exchange, used to obtain an instrument's market prices.
_Avoid_: Market

**Asset type**:
An instrument's broad form, such as ETF, fund, stock, bond, certificate, ETC, or ETN.
_Avoid_: Exposure, tax category

**Exposure**:
The economic focus of an instrument, such as equity, government bonds, corporate bonds, diversified bonds, money market, or commodities. Diversified bonds combine bond segments, and mixed exposure spans different asset classes.
_Avoid_: Asset type, tax category

**Tax residence**:
A country in which the dataset owner is treated as a resident for tax purposes.
_Avoid_: Instrument domicile, listing country

**Default tax rules**:
The shared rules for estimating disposal tax for an asset type in the dataset owner's tax residence.

**Manual tax rate**:
An effective percentage entered for an instrument when the dataset owner chooses to set tax manually.

**Qualifying public-debt share**:
The percentage of a fund's assets attributable to public debt that qualifies for reduced tax treatment for the applicable period.

**Account**:
A bank or broker account in which cash or investment holdings are tracked. Separate accounts at the same institution remain distinct.

**Monthly review**:
A review of financial records for one calendar month, with separate account progress and an overall month status.

**Statement evidence**:
Manually recorded comparison values from a bank or broker statement, identified by its balance date and reference, with optional notes.
_Avoid_: Statement file, corrected financial record

**Statement balance date**:
The date whose end-of-day cash and investment quantities a statement describes, independent of when the statement was issued.
_Avoid_: Statement issue date

**Statement comparison**:
A comparison of statement cash or investment quantities with the corresponding tracked amounts for the same account and date.
_Avoid_: Market-value reconciliation, receipt confirmation

**Review exception**:
An inspected issue explicitly accepted with a reason during a monthly review, such as missing evidence or an unresolved difference.
_Avoid_: Resolved issue, confirmed receipt

**Completion evidence**:
The retained compared values, source references and dates, check decisions, exception reasons, and completion time of a monthly review.
_Avoid_: Current report, financial record lock

**Financial backup**:
A portable copy of one Vault In Time instance's retained financial records, review evidence, user settings, and import and price-fetch history.
_Avoid_: Report export, statement file

**Recovery copy**:
The retained local financial backup of the dataset before the most recent successful replacement restore.
_Avoid_: Backup archive, merged dataset

**Financial dataset**:
The financial records, retained evidence, settings, and operational history managed together for one person. Copies on different devices can represent the same financial dataset.

**Sample portfolio**:
A set of fictional cash and investment records for exploring portfolio reports. It is separate from the dataset owner's financial records.

**Guided walkthrough**:
An optional sequence of steps that shows the **Dataset owner** which controls to use to record and review a portfolio value on mobile.

**Guide draft**:
The records added during guided setup while the **Dataset owner** decides whether to keep them. The draft stays outside the **Financial dataset** until the owner chooses to keep it.

**First portfolio value**:
The first amount the **Dataset owner** can verify from their own financial records. The amount has a valuation date and identifies which assets it includes.

**Dataset owner**:
The person who controls access to a financial dataset.
_Avoid_: Account, Google account

**Synchronized dataset**:
The financial records, retained evidence, portable settings, and operational history shared across a person's connected Vault In Time devices.
_Avoid_: Financial backup, report export, sync file

**Automatic sync**:
A device setting that exchanges the synchronized dataset when the device has saved changes to share. It also checks for changes when the user opens or returns to Vault In Time and the last successful sync is more than 30 minutes old.

**App language**:
A device preference for the language of Vault In Time's interface and the display format of financial values.

**Google account**:
The Google identity used to authorize access to the synchronized dataset in Google Drive. It is separate from a tracked bank or broker account.

**App unlock**:
The user's verification to access Vault In Time on a particular device. It is separate from Google sign-in for synchronization.
_Avoid_: Biometric login, Google sign-in

**Connection file**:
A legacy portable description of a synchronized dataset and the Google sign-in configuration needed to connect a device. It contains no financial records or recovery secret.

**Device approval**:
A legacy process that allows a new device to unlock the **Synchronized dataset** after the **Dataset owner** confirms the **Device approval code** on both devices.

**Device approval code**:
A short code that the **Dataset owner** compares on both devices to identify the request for **Device approval**.

**Sync code**:
The private, reusable value that unlocks an encrypted **Synchronized dataset**. The **Dataset owner** uses it with their **Google account** to connect another device.
_Avoid_: Recovery secret, Sync PIN, device approval code

**Nominal amount**:
The face amount of an investment used as its holding quantity when prices are quoted as a percentage of that amount.

**Tracked financial assets**:
The combined value of investment holdings and cash balances, plus **Pension fund** values only when the **Dataset owner** opts in. This scope excludes property, debts, and physical valuables.
_Avoid_: Net worth, heritage

**Pension fund**:
A named retirement savings plan in which the **Dataset owner** tracks their own balance and contribution history.

**Closed pension fund**:
A **Pension fund** that the **Dataset owner** has marked as closed after recording a final balance of zero. Its history includes the final withdrawal.

**Total pension contributions**:
The cumulative amount paid into one **Pension fund** through a given date. It includes personal payments, employer payments, and any severance pay (TFR) paid into the fund.
_Avoid_: Personal contributions

**Total pension withdrawals**:
The cumulative amount withdrawn from one **Pension fund** through a given date.

**Pension fund snapshot**:
The value of the owner's savings in one **Pension fund**, **Total pension contributions**, and **Total pension withdrawals** as of the same date.

**Pension difference**:
The fund value plus **Total pension withdrawals** minus **Total pension contributions**. The percentage expresses this difference as a share of **Total pension contributions** when that amount is positive.
_Avoid_: Annualized return, money-weighted return

**Combined pension difference**:
The sum of the **Pension differences** for funds open on a given date. The percentage uses the sum of **Total pension contributions** for those same funds as its denominator.

**Holding**:
An amount of a particular investment owned in a particular broker account.

**Broker portfolio snapshot**:
A broker report of the **Holdings** in one **Account** on a particular date.

**Opening position**:
The recorded quantity of an **Instrument** already held in an **Account** when tracking starts, with its remaining cost when known.

**Investment transaction**:
A dated purchase, sale, or redemption of an **Instrument** in a broker **Account**.

**Transaction reference**:
An optional user-supplied identifier for one investment transaction within an account, such as a broker execution reference. Distinct transactions may have identical financial details.

**Import format**:
A reusable description of how the fields and values in a broker export correspond to Vault In Time records.

**Import notes**:
Optional instructions for obtaining the broker CSV used by an **Import format**.

**Unit purchase price**:
The purchase price for one unit of an investment, before the separately recorded transaction fee.

**Purchase cost**:
The total amount paid for an investment purchase, including its transaction fee. For a per-unit quote, this is quantity multiplied by unit purchase price, plus the fee.

**Actual settlement total**:
The total amount actually paid for a purchase or received for a disposal, including the effect of the separately recorded fee. This can differ from an amount calculated from the quote alone.

**Trade value before fees**:
The value calculated from the transaction quote and its quantity or nominal amount, before transaction fees.

**Redemption**:
A disposal that closes all or part of a holding when an investment is repaid, for example at maturity.

**Expected bond payment**:
A scheduled coupon or principal repayment for a bond, with an estimated gross amount when known.
It is distinct from a recorded income receipt or redemption.
_Avoid_: Investment income payment, actual redemption

**Bond payment schedule**:
A bond's manually defined coupon and final principal repayment dates and gross payment amounts where known, shared across accounts.
_Avoid_: Income ledger, redemption history

**Quantity reference date**:
The date used to estimate an account's holding quantity for an expected bond payment.
It is distinct from the payment date and actual receipt date.
_Avoid_: Settlement date, receipt date

**Receipt confirmation**:
The account-specific receipt state of an expected bond payment, with actual-record links for partly or fully received payments.
_Avoid_: Forecast amount, automatic payment match

**Combined bond settlement**:
One recorded redemption settlement covering principal and coupon income without an entered breakdown.
It can confirm multiple expected payment components; its actual total is counted once.
_Avoid_: Separate coupon receipt, separate principal receipt

**Weighted-average cost**:
The remaining purchase cost of a holding divided by its remaining quantity, calculated separately for each instrument in each broker account. A partial sale removes purchase cost at this average; a new purchase adds its quantity and total purchase cost.
_Avoid_: Unit purchase price

**Quotation convention**:
The way an investment price is expressed: money per unit or a percentage of its nominal amount.

**Price observation**:
A recorded market price for an investment on a particular date, separate from the price recorded in an investment transaction. The latest recorded price is not necessarily a current market price.
A price observation applies to the instrument across all accounts.

**EODHD API key**:
A private credential issued by EODHD that authorizes Vault In Time to fetch market prices under the dataset owner's EODHD subscription.

**Shared EODHD API key**:
The **EODHD API key** the **Dataset owner** chooses to make available to devices connected to the same **Synchronized dataset**.

**Price-date spacing**:
The minimum calendar-day distance between a requested price date and an instrument's last successfully fetched price date. It is independent of the time elapsed since the fetch.
_Avoid_: Cooldown, request-rate limit

**Fetched quote**:
A market quote retrieved for an instrument and a particular price date, whether or not it has been saved as a price observation.

**Unrealized profit/loss**:
The difference between a remaining holding's value at its latest recorded price and its attributable purchase cost, before sale fees and taxes. Dividends and coupons are excluded from this measure.
_Avoid_: Net sale proceeds, total return

**Realized profit/loss**:
The difference between net disposal proceeds and the purchase cost allocated to the sold or redeemed quantity, using weighted-average cost.
Separate income payments are excluded, but embedded interest and tax effects remain; this measure is not a tax calculation.
_Avoid_: Unrealized profit/loss, total return, taxable gain

**Gain before sale fees**:
The difference between the quoted proceeds of a sale or redemption before disposal fees and its allocated purchase cost. The allocated purchase cost includes purchase fees.

**Net disposal proceeds**:
The signed settlement value of a sale or redemption after disposal fees, before deducting the allocated purchase cost.
_Avoid_: Realized profit/loss, gross proceeds

**Disposal proceeds before withholding**:
The amount from a sale or redemption before any tax withheld on the disposal is deducted.
_Avoid_: Actual settlement total

**Allocated purchase cost**:
The portion of a holding's remaining purchase cost attributable to the sold or redeemed quantity, using weighted-average cost.
_Avoid_: Sale value, net disposal proceeds

**Estimated disposal tax**:
An estimate of the tax attributable to a sale or redemption of an investment.
_Avoid_: Tax withheld, tax due

**Estimated gain after tax**:
The gain on a sale or redemption after transaction fees and estimated disposal tax.

**Realized profit/loss percentage**:
Realized profit/loss expressed as a percentage of the purchase cost allocated to the included disposals.
It is not annualized and is unavailable when allocated purchase cost is zero.
_Avoid_: Investment return, annualized return

**Money-weighted return**:
An investment return that accounts for the dates and amounts of money invested and received.
_Avoid_: Wealth change, realized profit/loss percentage

**Investment income payment**:
A recorded dividend or coupon receipt attributed to an instrument and the investment account that earned it, dated when received.
Its amount is the net EUR cash received.
_Avoid_: Sale proceeds, expected coupon payment

**Reporting period**:
The shared range of calendar dates for Reports, including both the From date and the To date.
Reports that show an end-of-period snapshot use the To date.

**Period investment gain**:
The EUR gain or loss from selected investments during a reporting period, after accounting for purchases, disposals, and income payments.
_Avoid_: Wealth change, annualized return

**Reporting currency**:
The currency in which combined asset values are expressed; EUR in this tracker.

**Cash balance snapshot**:
The recorded end-of-day cash balance of a bank or broker account on a particular date, including that day's transactions.
Investment transactions do not change this recorded balance automatically.

**Observed cash balance**:
An end-of-day cash amount reported by a bank or broker and recorded as statement evidence or a cash balance snapshot.
_Avoid_: Calculated cash balance

**Cash adjustment**:
An optional dated increase or decrease in broker cash linked to one investment transaction.
It affects calculated cash without changing recorded cash snapshots.
_Avoid_: Cash balance snapshot, external contribution

**Calculated cash balance**:
A broker cash estimate based on the latest cash balance snapshot and selected transaction-linked cash adjustments dated after that snapshot.
It can omit unchecked transactions and other unrecorded cash movements.
_Avoid_: Observed cash balance, reconciled balance

**Wealth change**:
The change in the value of tracked financial assets between dates, which may include both new savings and investment gains or losses.
_Avoid_: Investment return

**Allocation**:
The distribution of tracked financial assets across instruments, accounts, asset types, or exposures at a particular date.

**Target allocation**:
The user's desired percentage distribution of selected investment holdings across exposure categories.
_Avoid_: Current allocation, return forecast

**Contribution amount**:
The net EUR amount available to add to selected investment holdings after reserving fees, funded by new savings or existing cash.
It is an input to a contribution simulation.
_Avoid_: Wealth increase, external contribution

**Target shortfall**:
The positive difference between an exposure category's target EUR value after a contribution and its current investment value.
_Avoid_: Suggested purchase amount

**Allocation deviation**:
The signed difference between a current or projected allocation and its target, expressed in EUR or percentage points.
Positive values are above target; negative values are below target.
_Avoid_: Investment return, target shortfall

**Concentration**:
The extent to which tracked financial assets are held in a single instrument, account, asset type, or exposure.
