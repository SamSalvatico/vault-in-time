# Signal design system rollout

## Purpose

Use the same visual rules across Vault In Time. Make financial records easy to find, compare, and edit. Apply Signal to the web app, Android companion, and public User Guide. The macOS launcher opens the web app, so the web changes cover its financial screens.

## Shared design rules

- Use one source for Signal color, typography, spacing, shape, and state roles. Map those roles to web CSS, the Android theme, and the User Guide theme.
- Use a clear page title and a consistent hierarchy for section titles, supporting text, and actions. Share the rules for buttons, fields, status messages, disclosures, and focus states.
- Give data sections neutral headers. Use white working panels and a light neutral column-header surface. Use Signal yellow for the primary Add or Save action, current selection, and key financial figures. Use distinct error, warning, and success colors with visible labels.
- Reuse platform controls. Android keeps native navigation, record cards, system theme and text scaling, and platform keyboard behavior. The User Guide applies Signal to its article typography, navigation, links, tables, and callouts in light and dark themes.

## Web tables

All web tables use the same accessible table primitives and visual rules. Apply the primitives to records, reports, comparisons, previews, and reference tables. Each table defines the columns, actions, and controls that its task requires.

- **Record tables** use a neutral section header, a primary Add action where available, and shared search, filter, sort, result count, and row actions. Use visible Edit and Delete labels with enough accessible context to identify the record. Keep destructive confirmation and record identifiers.
- **Report and comparison tables** align quantitative columns for direct comparison. Enable row controls when supported. Keep report-wide scope, calculations, and totals separate from row filtering.
- **Preview and reference tables** use the same column headers, cell spacing, and alignment. Show validation, selection, and batch actions when the workflow calls for them.
- On narrow screens, keep side-by-side comparisons in a labelled, keyboard-accessible horizontal scroll region. Use labelled record cards when each row can stand on its own. Preserve all data, sorting, details, and actions in the narrow layout.
- Give loading, empty, no-match, and error states distinct messages. Keep financial values selectable and show the applicable units and dates. Preserve current per-table search and sort behavior, including the reset on reload.

## Record editors

Use the same Add and Edit layout on web record pages. Place the editor beside the table when both have room. Place it above the table when space is tight. Keep the selected row visible when practical, retain draft and repeated-entry behavior, and return focus to the originating action or the Add button. Preserve guided entry and existing confirmations.

## Rollout and verification

1. Establish the shared tokens and document their roles in [DESIGN.md](../DESIGN.md). Update the existing Signal references to match the implemented rules.
2. Use Accounts and Price history to verify the shared table, toolbar, and editor patterns. Apply the patterns to the rest of the web app. Review every destination against the shared page, control, and feedback rules.
3. Use shared roles in the Android theme and components. Review the Android screens in both themes and with larger text. Check the keyboard and focus behavior on an emulator or device.
4. Apply the User Guide theme to all guide pages. Check navigation, text, links, tables, and callouts at wide and narrow widths.
5. Add browser checks for shared table structure and styling, keyboard access, responsive layouts, and the primary UI states. Verify that long records, English and Italian labels, and large price histories remain usable. Run the existing workflow checks and verify the production builds.
