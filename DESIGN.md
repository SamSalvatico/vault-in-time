---
name: "Vault In Time"
description: "Signal across the web app, Android companion, and User Guide"
colors:
  primary: "#f4d53f"
  primary-hover: "#e5c62c"
  graphite: "#20232b"
  action-ink: "#303743"
  ink: "#20232b"
  muted: "#596171"
  canvas: "#f1f2f4"
  surface: "#fff"
  surface-subtle: "#f1f2f4"
  border: "#e1e4ea"
  control-border: "#aab1bf"
  border-hover: "#646e80"
  hover: "#f5f6f8"
  active: "#e7e9ee"
  selected: "#fff8d5"
  focus: "#7655c8"
  success: "#24623e"
  error: "#9f3026"
  error-background: "#fff0ed"
  invalid-background: "#fff6f4"
  warning: "#8a3b14"
  warning-background: "#fff0e6"
  dark-canvas: "#16181e"
  dark-surface: "#252831"
  dark-surface-variant: "#353944"
  dark-ink: "#f1f2f4"
  dark-muted: "#c0c5d0"
  dark-outline: "#8992a3"
  dark-error: "#ffb4ab"
  dark-error-background: "#652b25"
  dark-error-ink: "#ffdad6"
  navigation-hover: "#353944"
  navigation-menu-hover: "#464c5a"
  navigation-text: "#d9dce5"
  navigation-muted: "#adb2c0"
  navigation-note: "#cdd1da"
  trade-buy-ink: "#356147"
  trade-buy-surface: "#edf3ef"
  trade-sell-ink: "#635183"
  trade-sell-surface: "#f1edf8"
  backdrop: "#00000066"
  dark-elevated: "#30343f"
  dark-warning: "#ffb78c"
  dark-warning-background: "#552a13"
  dark-success: "#83d6a5"
  native-outline: "#7a8496"
  editor-surface: "#f5f5f7"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "1.8rem"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "1.2rem"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "0.83rem"
    fontWeight: 600
    lineHeight: 1.5
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "0.88rem"
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "0.78rem"
    fontWeight: 400
    lineHeight: 1.5
  figure:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Segoe UI\", sans-serif"
    fontSize: "1.35rem"
    fontWeight: 600
    lineHeight: 1.5
rounded:
  input: "10px"
  control: "10px"
  panel: "16px"
  navigation: "12px"
  badge: "6px"
spacing:
  "1": "0.25rem"
  "2": "0.5rem"
  "3": "0.75rem"
  "4": "1rem"
  "5": "1.5rem"
  "6": "2rem"
  "7": "3rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.control}"
    padding: "0.5rem 0.8rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.graphite}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.5rem 0.8rem"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.input}"
    padding: "0.55rem 0.6rem"
  navigation-selected:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.navigation}"
  working-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
  record-heading:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    padding: "1rem 1.5rem"
  table-heading:
    backgroundColor: "{colors.surface-subtle}"
    textColor: "{colors.muted}"
    typography: "{typography.caption}"
---

# Design System: Vault In Time

<!-- impeccable:design-map -->
Name: Vault In Time
Colors: primary: primary #f4d53f; neutral: graphite #20232b; semantic: success #24623e; primary: primary-hover #e5c62c; neutral: action-ink #303743; neutral: ink #20232b; neutral: muted #596171 (+33 more in the sidecar)
Fonts: Desktop and Android use Bricolage Grotesque for headings, Commissioner for UI text, and Spline Sans Mono for dates and figures.
Spacing: 1 0.25rem, 2 0.5rem, 3 0.75rem, 4 1rem, 5 1.5rem, 6 2rem, 7 3rem
Radius: input 10px, control 10px, panel 16px, navigation 12px, badge 6px
North Star: "Signal"

The [Vault In Time brand kit](docs/brand/vault-in-time/README.md) records the coin, vector lettering, and platform exports.
Use Vault In Time in full UI labels, VIT in compact headers, and `vault-in-time` in new technical paths.
The custom lettering stays in the wordmark. Keep financial figures tabular. See the [desktop type roles](apps/web/src/desktop-type.css) and the [Android type roles](apps/mobile/src/theme.ts).
Rules:
- The Meaning Rule. Brand yellow identifies primary actions, selection, and key financial figures.
- The Figure Rule. Keep exact financial values readable and selectable.
Don't:
- Don't use brand yellow to imply warning, success, completeness, or recent observations.
- Don't add an arbitrary stale-data threshold.
- Don't hide financial context when reducing visible table columns.
- Don't remove allocation, unrealized profit/loss, or observation dates from native Overview.
- Don't treat a static phone preview as evidence of native keyboard behavior.
Do:
- Do preserve visible keyboard focus and semantic labels.
- Do show observation dates separately from valuation completeness.
- Do retain CSV IDs in accessible record details.
- Do use shared field, checkbox, action, and feedback patterns.
- Do use graphite text controls on light native surfaces.
- Do keep Save below the scrolling native form and respect keyboard avoidance and safe areas.
Map: apps/web/src/styles.css
Map: apps/web/src/desktop-type.css
Map: apps/web/src/App.tsx
Map: apps/web/src/Entry.tsx
Map: apps/mobile/src/theme.ts
Map: .impeccable/signal-contract.md
Full: .impeccable/design-full.md (read a section when you need its detail)

## Apply Signal

Edit the canonical [Signal tokens](packages/design/tokens.json), then run `node scripts/generate-signal-css.mjs`. The test suite checks the generated CSS against the tokens. Web CSS, Android’s Paper theme, and the User Guide’s Starlight theme map those tokens to platform controls.

Use [DataTable](apps/web/src/DataTable.tsx) for web records, reports, comparisons, previews, and reference tables. Use [RecordSection](apps/web/src/RecordSection.tsx) for saved records with an Add or Edit form. [TableControls](apps/web/src/TableControls.tsx) provides the shared search, filter, sort, and count controls.

Use neutral section and column headers. Keep amounts right-aligned with tabular figures. Use labelled cards for standalone records on narrow screens and contained, keyboard-accessible scrolling for comparisons. Show distinct loading, empty, no-match, and error states.

## Notifications and Google Drive sync

Show routine confirmations for five seconds. Let the user dismiss them early. Place them at the bottom right on desktop and above Android navigation. Keep the workspace in place. Keep warnings that require action in the affected view with a way to resolve them.

Show “Syncing…” during manual and automatic exchanges. The desktop sidebar and Android activity indicator open Sync. Disable “Sync now” during the exchange. Keep the text visible when motion is reduced.

Confirm a successful manual exchange or incoming data. An automatic check that finds no changes ends quietly. If changes remain pending or need review, show the current status without a success message.
