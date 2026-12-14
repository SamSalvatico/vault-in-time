---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["src/Entry.tsx","src/Overview.tsx","src/Reports.tsx","src/Settings.tsx"]
---

# Desktop redesign

Mode: Operate

Status: Approved on 2026-12-12 and implemented in the desktop browser app.

## Release scope

- Apply the redesign across the desktop browser app in one release. Cover setup, Overview, Reports, Records, Settings, their related screens, and the PIN screens. The macOS launcher opens this same browser app.
- A dataset owner should be able to set up a portfolio, explain its value on a date, and find or correct a source record. Give each screen one clear place to start. Use the existing financial calculations, write workflows, data formats, and app access rules.
- A shell-and-Records pilot would deliver the main navigation change sooner. The approved full release gives the owner a consistent experience from setup through reporting, record entry, and settings. Reuse shared components and existing workflows across the full release.

## Navigation

- Use Overview, Reports, Records, and Settings in the wide sidebar and narrow browser Menu. Pair each visible label with the same leading outline icon in both layouts. The icon follows the label color. Mark the parent destination as selected when a related view is open. Keep the wide wordmark and the compact VIT mark.
- Show Welcome as the setup state of Overview. The sidebar has four destinations during setup.
- Use an outlined square padlock button with the translated accessible name “Lock vault”. On desktop, align it to the right below a divider in the sidebar footer. Keep it near the bottom of the viewport as the workspace scrolls. In the narrow header, place the same button beside Menu.
- Keep the lock button available by keyboard in the unlocked shell. Disable it during a pending write. Hide financial navigation while the vault is locked.
- Give Bond calendar, Planning, and Monthly Review direct links from Reports. Keep their existing workflows and compatible entry URLs. Group CSV import with backup and restore in Settings. Place Sync under Settings.
- Use in-app navigation for the new sections. A shortcut to a specific record type opens that section directly. Selecting Records from another destination opens Transactions. Keep the existing reports and instrument-detail URL and browser history behavior.

## Screens and workflows

| Surface | Reading order and action |
| --- | --- |
| Welcome | Lead with the setup choices. Offer the sample portfolio, setup with the owner's data, backup restore, and connection to an existing dataset. Continue the existing one-account setup and distinguish sample records clearly. |
| Overview | Put the valuation date and tracked financial assets first, with investment and cash values next. Show holdings and cash by account with their observation dates and links to the relevant ledgers. Keep the prefilled add action beside a missing balance or quote. Return from that editor to the same valuation date and selected context. Show clear states for incomplete values and dates before history. |
| Reports | Lead with date and account filters, then the cash, investment, and total comparisons. Keep the existing report sections, chart periods, breakdowns, and instrument details. Give Bond calendar, Planning, and Monthly Review a visible place beside the main analysis. Use the same hierarchy for their primary controls and results. |
| Records | Open on Transactions by default. Show a labelled section selector for Transactions, Cash snapshots, Prices, Investment income, Accounts, and Instruments. Give each section its own list, relevant filters, empty state, and Add action. Put the section action before its rows. |
| Prices | Open on saved observations. Offer Add price, Fetch quotes, and Review cached quotes in Prices. Keep the requested date and instrument context during review. Show the quote and quotation unit. Review incoming quotes before applying selected observations. Keep the EODHD key and fetch settings in Settings and listing details in Instruments. |
| Settings | Group app unlock, data, Sync, pricing, and preferences around their tasks. Put CSV import, backup, and restore together under Data. Use the standard Settings panel for App language and list the supported languages in its dropdown. Keep explicit review for imports, PIN confirmation where required, and existing sync error, conflict, and recovery states. |
| PIN and references | Apply the same type and spacing roles to PIN setup, unlock, recovery, confirmation, and changes. Keep the focused form and access rules. Use the reading hierarchy on the Instrument guide and Shared tax rules. |

A transaction records an investment trade in an account. A cash snapshot records an account balance on a date. A price observation records an instrument quote on a date and applies across accounts. Keep these record types in their own views. Preserve row details, exact values, search, filters, sorting, same-day ordering, reviewed paste, and the existing Add, Edit, and Delete flows where each applies. Keep the existing draft recovery and protect pending writes when switching sections, moving between destinations, or locking the app.

## Direction contract

**Thesis** — Make it easy to follow a portfolio value back to the records behind it and correct the right record.

**Own-world** — Keep Signal's graphite navigation, light working surfaces, yellow primary actions and selection, existing shapes, and flexible table width. Use Bricolage Grotesque for headings, Commissioner for UI text, and Spline Sans Mono for dates, financial figures, and numeric inputs. Bundle the fonts and their licenses locally.

**Story** — Choose the valuation date, find the affected account or instrument, correct its specific record, and return to the valuation with the same context.

**First viewport** — At desktop width, place the four destinations in the sidebar. Start Records with the section selector and its Add action above the active ledger. Keep the ledger beside its editor where space allows. At narrow widths, show Menu in the header, wrap all six section labels, and use labelled cards and stacked editors.

**Form** — Use the approved four-destination shell and separate record views. Keep focus visible and use existing forms and feedback patterns. `seed: none (pinned)`

**Finish** — unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Verification

- Use a separate test dataset. Check the first-run and populated states, an incomplete valuation, the missing-record return path, manual and reviewed price entry, and the routes to the reporting and data tools.
- Review the browser at 1440 × 900 and 390 × 844. Check an intermediate width near the sidebar and editor breakpoints. Confirm keyboard focus, readable values, wrapping with long translated labels, and no page-level horizontal overflow.
- At 1440 × 900 and 390 × 844, check the selected destination, leading icons, lock button position, and keyboard navigation. Lock and unlock the vault and confirm the selected destination returns. Check that a pending write disables the lock button in both layouts.

The finish review approved the 1440 × 900, 1100 × 900, and 390 × 844 captures. The narrow Records and Reports captures show the first saved instrument and first comparison value. The Italian Records selector keeps all six labels visible.
