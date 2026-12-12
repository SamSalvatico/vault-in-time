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

## Overview

**Creative North Star: "Signal"**

Signal gives financial records a clear hierarchy through graphite navigation, yellow primary actions, and neutral working panels. Defined corners and compact controls support repeated entry and comparison.

The same visual language serves the responsive web application, native Android companion, and User Guide. Platform controls preserve familiar interaction. Financial figures, source dates, and recovery actions remain more prominent than decoration.

**Key Characteristics:**

- Graphite navigation, neutral headers, and yellow primary actions.
- Defined panels with compact, labelled controls.
- Locally bundled fonts for headings, UI text, and tabular financial figures on desktop and Android.
- Visible observation dates, financial context, and keyboard focus.

This reference replaces The Calm Ledger visual rules. The frontmatter records implemented roles. The canonical values live in [tokens.json](../packages/design/tokens.json). Web and the User Guide use CSS properties generated from that file. Android maps the same tokens to React Native Paper and keeps platform type sizes.

Sources: `apps/web/src/styles.css`, `apps/web/src/App.tsx`, `apps/web/src/Entry.tsx`, `apps/mobile/src/theme.ts`, and native components and screens.
The [Signal direction contract](signal-contract.md) records the approved direction.

## Colors

Graphite and Signal Yellow establish contrast. Cool neutral surfaces separate records from navigation.

### Primary

- **Signal Yellow** (`primary`): selected navigation, primary Add and Save actions, and the tracked-assets figure on Android.
- **Pressed Yellow** (`primary-hover`): web primary action hover and active states.

### Neutral

- **Graphite** (`graphite`, `ink`): navigation, strong text, and the Android valuation surface.
- **Action Graphite** (`action-ink`): web links and light native primary text controls. Yellow text lacks contrast on white surfaces.
- **Cool Canvas** (`canvas`, `surface-subtle`): the page background and quiet grouping surfaces.
- **White Surface** (`surface`): working panels, fields, and native record cards.
- **Muted Slate** (`muted`): supporting text. Borders, hover, active, and selected roles identify control and record states.

### Semantic states

Error red, rust warning, and success green keep their financial and interaction meanings. Brand yellow does not replace these roles.
Native incomplete valuation uses the error container with an explicit alert. Dark native surfaces use the `dark-*` tokens; the tracked-assets figure stays yellow on graphite.
Native `primaryContainer` and `secondaryContainer` use Signal Yellow. Native `primary` uses Action Graphite in light mode and Signal Yellow in dark mode.

**The Meaning Rule.** Brand yellow identifies primary actions, selection, and key financial figures. It never proves that a valuation is complete, current, or successful.

## Typography

**Desktop typography** uses Bricolage Grotesque for headings, Commissioner for UI text, and Spline Sans Mono for dates, financial figures, and numeric inputs. The app serves the fonts and licenses locally. The shared Signal tokens supply sizes, spacing, and fallback families.

**Android typography** uses React Native Paper's type roles. The app bundles Bricolage Grotesque at 600 and 700 for headlines and large titles, and Commissioner for body copy, labels, and controls. Spline Sans Mono supports financial figures, observation dates, and numeric inputs. The three faces are available offline.

Use the headline and title roles for page and section headings. Labels use label weight; field values keep regular weight.
Small and caption roles support table headings, dates, and secondary details. Web paragraphs have a maximum measure of 76ch; task introductions use 65ch.
Financial figures use tabular numerals. Numeric table cells and their headings align to the right.
The wide web rail uses the Minted Moment coin and a 176 px vector wordmark. The compact header uses the reduced coin and VIT. See the [brand kit](../docs/brand/vault-in-time/README.md).
Native tracked assets use Spline Sans Mono at 22 sp and weight 600. Breakdown values use the 14 sp figure role.

**The Figure Rule.** Keep exact financial values readable and selectable. Do not replace unknown values with zero.

## Layout

### Web

Use a graphite navigation rail and flexible main area. The desktop rail is 224px; between 851px and 1100px it is 200px.
Main content keeps its 1800px cap. The desktop sidebar and narrow Menu offer Overview, Reports, Records, and Settings. Reports links to Bond calendar, Planning, and Monthly review. Settings contains Sync and links to CSV import beside backup and restore.

Use a white records panel with a neutral heading and a yellow primary Add action. The side editor highlights the selected row and is 330px wide when the viewport exceeds 1100px. At 1100px and below, the editor stacks above the records. Keep transaction editor actions available while fields scroll.
Compact transaction rows combine instrument, date, and account context. More columns reveals separate fields. More actions keeps delete, ordering, and identifiers available.

At 850px and below, a labelled Menu controls primary navigation. Wrap the six Records section buttons. Use labelled cards for standalone records. Explicit sort controls preserve sorting. Comparison tables retain columns and use a named scroll region that accepts keyboard focus when content overflows.

### Native Android

Use labelled Overview, Records, and Settings destinations in the compact tab bar and in the navigation rail at 840px and above. Keep the Drive sync shortcut where available.
In Records, wrap the record type selector to keep all five labels visible. Prices opens newest-first history with an instrument filter and separate Add price and Fetch quotes actions. Follow the [Android Records surface brief](../apps/mobile/.impeccable/surfaces/src-screens-records-tsx.md) for editor and Back behavior.
Respect safe areas and platform text scaling.
Pages use 20px padding and 16px gaps. Native record cards use 16px internal padding; the valuation surface uses 22px.
The editor uses a scrolling form and a separate Save footer. Android uses explicit height-based keyboard avoidance to keep the footer above the keyboard.
The native app has dark and light themes. The graphite valuation surface keeps its yellow total in both.

## Elevation & Depth

Working panels use shape, surface color, spacing, and borders to establish depth. Do not add ambient shadows to ordinary working panels.
Floating web pickers and chart tooltips retain their existing shadows. Native dialogs use platform overlay behavior and theme surfaces.
The sidecar records exact shadows, breakpoints, focus treatment, and motion.
Use the short web control transition and editor arrival only when reduced motion is not requested.

## Shapes

Use defined panel corners (16px) and compact field and control corners (10px) on web. Native panels use 16dp corners; native fields, buttons, and selectors target 10dp corners.
Web navigation uses 12px corners; compact trade labels use 6px corners.
Record headings share the working panel’s upper corners. Native cards and selector dialogs share the panel shape.
Use spacing and group headings inside forms. Avoid nested cards for ordinary field groups.

## Components

### Buttons

Primary Add and Save actions use yellow with graphite text. Row actions share compact spacing and a visible focus state. Destructive actions use error ink and require confirmation.
Secondary actions use neutral surfaces or outlined native controls. Light native text controls use graphite for readable contrast.
Keep visible focus on web controls. Disabled controls retain their label. Native actions provide at least 48px content height where implemented.

### Inputs and selection

Keep visible, associated labels and regular-weight values. Use shared error and help patterns. Connect web help with `aria-describedby` when it guides input.
Native account and instrument selectors open searchable lists in a native modal with a separate accessibility boundary and keyboard avoidance.
Each selection shows its full label; empty results provide a clear next step. Android amount fields use the numeric keyboard.
Native date fields retain typed entry and add a calendar button. The button opens the Android date picker without opening the keyboard.
Confirm applies the selected date. Cancel preserves the current value. Optional account tracking dates also offer Clear.
Keep calendar dates in local YYYY-MM-DD form.
Use Buy and Sell segments for transaction action. Preserve Redemption when an existing record uses it.
Optional native details contain fees, settlement, reference, note, and the transaction cash adjustment. Closing details preserves values.

### Navigation

Use labelled destinations. Selected web navigation uses yellow with graphite text. Compact native navigation uses graphite with a yellow selected indicator and label.
The narrow web Menu keeps white text on graphite. Hover uses `navigation-menu-hover`; active uses graphite. Both states retain the lighter navigation border.
Keep the parent destination selected within its sections. Keep Sync reachable from compact native screens and the expanded drawer.

### Records and editors

Keep selected-record context visible during web editing. Preserve filtering, sorting, explicit same-day ordering, and More columns.
Save and Cancel return focus to the record action. Save and add another keeps the editor available for repeated entry.
Record details expose selectable CSV IDs. Reference, note, and technical fields remain available without crowding the main comparison.
Web editable dates support direct typing, a native calendar button, and Alt+Down. Retain visible format guidance and existing parsers.

### Native Overview

Lead with tracked financial assets, investment value, and cash. A date disclosure changes the valuation date.
Keep the summary compact. Follow it with an economic exposure donut and labelled EUR values and percentages.
Use distinct category hues, including orange cash, blue equity, and green government bonds. Narrow gaps separate adjacent slices.
Keep category colors consistent across the donut, labels, history, and detail indicators. Use brighter category colors on dark surfaces.
Tapping a slice or its label opens Portfolio details filtered to that exposure. Full holdings and cash lists stay in Portfolio details.
Holding cards retain account, quantity, price date, remaining cost, average cost, saved quote, and unrealized profit/loss. Cash retains snapshot dates.
Show total assets, investments, and cash over time. Default to 3M, with 1M, 3M, 6M, 1Y, and All controls.
History inspection reveals exact dated amounts without changing the valuation date. Keep total unrealized profit/loss below the chart.
Explain that saved observations are not live prices. Incomplete values retain known subtotals and a compact Review missing data action.
Suppress unavailable allocation percentages and leave gaps in unknown history. Keep record and price repair actions in Portfolio details.

### Disclosures and feedback

Keep keyboard-accessible web disclosures and native expanded-state announcements. Optional EODHD configuration retains its saved listing summary and quotation confirmation.

| State | Presentation | Recovery |
| --- | --- | --- |
| Empty | Neutral surface with a concrete next action | Add data or change filters. |
| Unavailable | Neutral text and the reason | Explain configuration or connection needs. |
| Loading | Named status and busy controls | Preserve input and draft values. |
| Success | Green status for a completed write | Keep the result clear. |
| Warning | Distinct rust warning with explicit text | Explain incomplete values or required review. |
| Error | Red alert or native error container | Preserve input and offer correction or retry. |

A complete valuation confirms that required observations exist. It does not claim that observations are recent.
Automatic pricing retains source dates and explicit replacement selection. Cash snapshots remain independent of transaction cash adjustments.

## Do's and Don'ts

### Do:

- Do preserve visible keyboard focus and semantic labels.
- Do show observation dates separately from valuation completeness.
- Do retain CSV IDs in accessible record details.
- Do use shared field, checkbox, action, and feedback patterns.
- Do use graphite text controls on light native surfaces.
- Do keep Save below the scrolling native form and respect keyboard avoidance and safe areas.

### Don't:

- Don't use brand yellow to imply warning, success, completeness, or recent observations.
- Don't add an arbitrary stale-data threshold.
- Don't hide financial context when reducing visible table columns.
- Don't remove allocation, unrealized profit/loss, or observation dates from native Overview.
- Don't treat a static phone preview as evidence of native keyboard behavior.
