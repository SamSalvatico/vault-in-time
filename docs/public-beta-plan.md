# Vault In Time public beta plan

## Agreed direction

Vault In Time will stay free and open source after the pilot. The software uses the [MIT license](../LICENSE).

Start with self-directed investors in Italy who track EUR cash and investments across a bank and a broker. Recruit Directa users first. Include people who hold ETFs and Italian government bonds and already compare records in a spreadsheet or across statements.

Help users keep a verifiable monthly view of their [tracked financial assets](../GLOSSARY.md#language). Records stay on their device. Google Drive sync is optional. Open the free public beta once the invited pilot passes the install, valuation, and recovery checks. There is no fixed launch date.

Desktop leads for broker import and detailed review. Android focuses on checking portfolio values and adding quick updates. Start the pilot on Apple Silicon Macs and Android. Add Windows and Ubuntu when candidate installers and pilot users are available. Each platform enters the public beta after its own install and recovery checks. Publish the initial user journey in Italian and English.

Directa and reusable CSV mappings are the pilot baseline. Prototype EUR ETF and share purchases and sales from the Trade Republic transaction CSV first. Use pilot demand and sample quality to choose between DEGIRO and Fineco next. Keep the core workflow independent of price providers. EODHD may be offered as an optional integration after its terms and coverage checks pass.

The project owner confirmed successful Google Drive sync in production. Include it as an optional workflow on the builds that support it. Use the existing result and record a short sync smoke check on the release artifacts.

## Release sequence

1. **Prepare the pilot.** Improve the path from Welcome to a verified portfolio value and from Overview to Monthly review. Prepare the Apple Silicon and Android builds, the fictional records, and the Italian and English instructions for the pilot tasks.
2. **Run the pilot.** Observe first use, then use a second export or statement to test an update. Resolve valuation, data recovery, and workflow defects. Prototype Trade Republic alongside the pilot using synthetic fixtures. Validate it with a current export before listing it as supported.
3. **Open the public beta.** Publish the verified platform builds, the bilingual guide, the browser sample, and the list of supported broker formats. Include Drive instructions for builds that offer sync. Add verified platforms and broker formats in subsequent releases as needed.

**Open decision.** The proposed public beta minimum is the existing Directa preset and reusable CSV mappings. Confirm whether Trade Republic must also pass its checks before the beta opens.

## Feature plan

| Change | Priority | Proposed result |
| --- | --- | --- |
| Update first use | Before the pilot | Put **Import broker file**, manual setup, and the sample on Welcome. Reuse the Directa preset and the existing import review. Let the user add the broker account during import and return to the valuation with saved, skipped, and unresolved records visible. |
| Update the monthly workflow | Before the pilot | Start from Overview. Guide users through the existing batch update for balances and prices, then help them compare the result with their statements in Monthly review. |
| Update the Overview and report | Before the pilot | Lead with the total, valuation date, cash and investment split, and incomplete or old observations. Show source dates and a direct way to correct a record. Put advanced report controls after the summary. |
| Add a sample that visitors can open in a browser | Before the public beta | Use fictional cash, an ETF, and a bond to show the report and one value correction. Keep the sample isolated from real financial records. Reuse the same figures for instructions and pilot tasks. |
| Update recovery | Before the public beta | Test local backup and restore, install and upgrade, and recovery after interruption. For Drive, check reconnecting a second device, preserving local changes, and resolving a conflict through the interface. |
| Remove setup friction | Before the pilot | Move EODHD setup out of Welcome and Get started. Present the controls to enter or import prices first. Remove duplicated and obsolete instructions when their replacements are ready. |
| Add broker coverage | Alongside the pilot | Preserve saved CSV mappings. Use public synthetic exports to prepare and test the Trade Republic preset. Confirm the exact export and supported rows with a pilot user before listing the format publicly. |
| Add an explanation of what changed | After validating monthly use | Show changes since the previous review using recorded trades, income, prices, and cash balances. Preserve unknown causes when the records cannot explain the difference. |
| Defer broader scope | After the public beta | Consider benchmark comparisons, annualized return in the report, and richer bond forecasts after users complete and repeat the core workflow. Budgeting, household net worth, live broker connections, and hosted tracking introduce separate workflows. |

The [broker import guide](../apps/docs/src/content/docs/import-broker-csv.md), [reports guide](reports.md), and [monthly review guide](reviews.md) describe the existing controls. The [alpha research](alpha-ux-research.md) records earlier findings and the fictional first-report fixture.

Use three comparisons in the pilot. Compare the number of steps to import an Italian broker file with Cedola. Compare how easily a visitor can try a sample with PluriFin. Compare how quickly a user can find the value and period with Wealthfolio. Test whether Vault In Time makes it easy to check that value against a source record. [Cedola](https://cedola.eu/) · [PluriFin](https://plurifin.app/finance) · [Wealthfolio dashboard](https://wealthfolio.app/docs/guide/dashboards/)

## Broker files and test fixtures

The Directa preset starts with a dated portfolio snapshot. A transaction export answers a different question. It supplies trades over a period, and holdings can still need an opening position and dated prices. Identify support by the exact file and records it supplies. [Broker import guide](../apps/docs/src/content/docs/import-broker-csv.md)

| Candidate | Public evidence | Proposed starting point |
| --- | --- | --- |
| Trade Republic | The broker announced a native transaction CSV. A public MIT-licensed project documents the observed format and publishes a synthetic fixture. [Broker announcement](https://www.youtube.com/watch?v=ruUmHL8JU5Q) · [Synthetic CSV](https://github.com/aritzmmartinez/libtraderepublic/blob/main/test/fixtures/transactions.csv) · [Schema notes](https://github.com/aritzmmartinez/libtraderepublic/blob/main/SCHEMA.md) | First candidate. Test EUR ETF and share purchases and sales. Check whether the file's transaction ID is stable across overlapping exports. Show separately which cash and corporate-action rows need review. |
| DEGIRO | DEGIRO Italy documents separate CSV downloads for transactions, account activity, and dated holdings. Public synthetic examples cover the first two. [DEGIRO export guide](https://www.degiro.it/helpdesk/tassazione/trattati-fiscali/che-tipo-di-report-posso-scaricare-e-dove-posso-trovarli) · [Synthetic transaction CSV](https://github.com/sciqnt/sq-degiro/blob/main/tests/fixtures/transactions.csv) · [Synthetic account CSV](https://github.com/nyg/libdegiro/blob/master/test/fixtures/Account-en.csv) | Test the transactions file first. Check the original quote currency, EUR settlement total, and order references. Validate the Italian export layout before advertising it. Treat the other two files as separate formats. |
| Fineco | The documented desktop securities operations report exports `Lista Titoli.xlsx`. LibreFolio documents a CSV conversion and identifies the columns and commission behavior it saw. [Fineco report walkthrough](https://librefolio.github.io/LibreFolio/it/user/transactions/import/fineco/) | Keep on the shortlist. Test a fictional file based on the documented layout, then confirm the current workbook and any CSV conversion with a customer. Check which columns already include commission and which date records the trade. |

Use the public examples to write small fictional fixtures with known results. Record the source, report name, language, currency, and expected records. Include a repeated import and a later export with overlapping dates. Check quantities, fees, recorded settlement totals, and date handling. Verify that distinct executions stay distinct. Show unsupported row types in the preview so users can see gaps. Confirm the quote convention separately before adding bonds to a preset. For example, the Trade Republic schema describes a bond quote of `0.99` as 99 percent of nominal. [Trade Republic schema notes](https://github.com/aritzmmartinez/libtraderepublic/blob/main/SCHEMA.md#columns-23-verified) · [Vault In Time transaction references](csv-imports.md#transactions-and-income)

Before calling a format supported, ask a pilot user to run it locally with a current export and compare a few records and resulting quantities with the broker. They can report the export language, header layout, row types, and discrepancies. Keep repository fixtures fictional. Keep the public support list specific to the formats, languages, and record types the pilot verified.

## Market data and ongoing costs

**Release requirement.** After installation, a user can import or enter their records, value their portfolio, complete a monthly update, and restore a backup with no subscription, provider API key, or external account. Test this path with network access disabled. Use broker snapshots, dated manual or CSV prices, and recorded transaction quotes where the existing valuation rules support them. Display their source and date. Carry older inputs forward only with visible warnings. [CSV and transaction price rules](csv-imports.md) · [Valuation rules](reports.md#check-the-valuation)

| Option | Proposed treatment |
| --- | --- |
| Broker files and manual or CSV prices | Default for the pilot and public beta. Test repeated updates with both an ETF quoted per unit and a bond quoted per 100 nominal. |
| EODHD with the user's own key | Keep the integration available to evaluate. Offer it in official builds as an optional advanced setting only after checking the provider terms for direct personal use, private backup, and same-owner sync. Test coverage on instruments used by the pilot. Make quotas, missing dates, and the manual fallback visible. |
| Project-funded market data | Consider only when a permitted license covers the intended delivery, caching, and redistribution. Compare instrument coverage and the cost of operating the service. Treat a provider outage as a missing price source and keep the core workflow available. |
| Google Drive | Offer optional sync through the user's Google account on supported builds. Verify sign-in and an exchange on the release artifact, and use the recovery checks for interrupted sync and conflicts. Keep local backups usable independently. |

EODHD lists 20 daily calls and one year of end-of-day history on its free plan. Vault In Time can use two requests for an uncached listing and quote. Check coverage for the exact listings, dates, and quotation conventions. Verify redistribution rights separately from API or delayed data access. Use fictional prices in the public sample. [EODHD plan coverage](https://eodhd.com/help/plans) · [EODHD personal use](https://eodhd.com/help/personal-use) · [Euronext market data licensing](https://www.euronext.com/en/data/real-time-data/pricing-specs-agreements/market-data-pricing-policies) · [Current fetch workflow](fetch-prices.md)

Track maintainer costs separately from the free product. Apple lists a USD 99 annual Developer Program fee. Google lists a USD 25 one-time Play Console registration fee. Record which release accounts are already in place, who owns them, and who handles renewals. Use the existing GitHub Pages pipeline for the guide and showcase. [Apple program enrollment](https://developer.apple.com/help/account/membership/program-enrollment/) · [Play Console registration](https://support.google.com/googleplay/android-developer/answer/6112435) · [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

## Documentation proposals

Use the existing [User Guide](../apps/docs/src/content/docs/index.md) as the public home for instructions. Keep the first-release journey complete in Italian and English. The app already supports both languages. The public guide currently starts in English.

| Public task | Documentation work |
| --- | --- |
| Get or update the app | Use one versioned download page for tested platform and architecture combinations, update steps, and known limitations. Link to it from the showcase and repository README. |
| Get the first report | Open the sample, start from a Directa file or manual records, and verify a dated value. Move optional provider configuration to its own page if it ships. |
| Update records each month | Explain where to get the supported broker files, what each contains, how to resolve repeated rows and quote differences, and how to add cash or prices. |
| Understand a number | Explain tracked scope, source dates, missing vs. zero amounts, and changes caused by cash flows. Show one ETF quote and one bond quote. Use the same fictional fixture in the app and guide. |
| Back up, restore, or sync | Explain how to store a readable financial backup privately and what replacement restores do. Give Drive sync and reconnect steps their own page and cover a lost Sync code. |
| Get help and understand data use | Link to troubleshooting, public issue reporting, and the private security contact. Use fictional records in support examples. Keep the privacy and terms pages aligned with features that ship and the services they contact. |

Keep source builds, OAuth setup, installer preparation, releases, and contributor instructions in the repository [documentation](README.md). Link in-app help from the task where a user needs it. Verify language, labels, download links, and page routes against each published artifact. Extend the existing [Pages artifact checks](../tests/pages-artifact.test.mjs) when new public routes are added.

## Pilot and release checks

1. Start with the Apple Silicon macOS and Android candidates. Run a clean install, upgrade, offline start, and backup restore for every platform advertised in the beta.
2. Observe five target users. Aim for at least four to reach and explain a correct first portfolio value within ten minutes of opening the app, without coaching. Record why a person stops or takes a wrong turn.
3. Give users a second statement or export for the next update. Verify that repeating an import preserves record counts and that statement differences are explained or visible. Check holdings, cash, and quote dates against the source records.
4. Hold the release for any unresolved data-loss or materially wrong valuation defect. Test recovery from an interrupted restore. On supported builds, confirm Drive sync on the production-signed release artifact and verify recovery on two devices.
5. Verify the public download, first-use, update, and recovery instructions in both languages on the supported builds. Review keyboard navigation and focus on desktop and large text and screen-reader operation on Android where Android is offered.

Use the five-person pilot to find workflow problems. Follow up with participants who agree to tell us whether they completed a later monthly update.
