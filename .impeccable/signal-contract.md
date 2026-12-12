# Signal direction contract

Mode: Operate. Code-led implementation of the direction and studies approved by the user on 2026-11-30.

Preserved visual references: [Signal board](reference/signal-board.webp) and [Signal reference image](reference/signal-hero.webp).
The [Vault In Time brand kit](../docs/brand/vault-in-time/README.md) records the rebrand. [DESIGN.md](../DESIGN.md) and its [full reference](design-full.md) describe the current implementation.

## THESIS

Make financial records easy to find, compare, and correct. Keep financial facts and existing capabilities while replacing the previous visual system.

## OWN-WORLD

Graphite navigation, yellow primary actions, neutral data headings, white working surfaces, and rounded geometry form Signal. Use the approved palette and tabular figures. Desktop and Android bundle Bricolage Grotesque, Commissioner, and Spline Sans Mono. Panels use approximately 16px web or 16dp native corners. Controls use approximately 10px or 10dp corners. Warning and error states stay distinct from brand yellow.

See the [approved Android type roles](../apps/mobile/.impeccable/surfaces/src-screens-records-tsx.md#typography).

## STORY

On desktop, find a transaction through search, filters, or sorting. Open its side editor while keeping the table context. Save or cancel and return to the record. Keep paste entry, deletion, same-day ordering, and additional record details available.

On native mobile, inspect tracked assets, investment and cash values, holdings, source dates, and cash by account. Open Records to add or correct a transaction. Search for an instrument or account, expand optional details as needed, and save with the keyboard open.

## FIRST VIEWPORT

Desktop navigation shows Overview, Reports, Records, and Settings beside the full wordmark. Compact headers show the reduced coin and VIT beside Menu. Records has six sections and opens on Transactions. Reports lead with date filters and endpoint comparisons. Yellow marks the ending value outside the chart. The [desktop brief](../apps/web/.impeccable/surfaces/src-app-tsx.md) records the approved workflows.

Native Overview leads with the valuation-date control, tracked financial assets, and the investment/cash breakdown. Holdings and cash by account follow. Keep the Sync shortcut where available. The native transaction editor keeps its primary Save action outside the scrolling fields and above the keyboard.

The [approved Android Records pilot](../apps/mobile/.impeccable/surfaces/src-screens-records-tsx.md) defines the next Signal rollout. It moves Prices into Records and specifies the three main navigation destinations.

## FORM

Use standard semantic web controls and React Native Paper controls with native modal selection. Keep keyboard focus visible, respect safe areas, support dark mode and text scaling, and use restrained motion with reduced-motion support on web. Financial calculations and stored values remain unchanged. Preserve independent cash snapshots, valuation completeness, observation dates, and the distinction between wealth change and investment return.

The [rollout brief](../docs/platform-design-system.md) records the table and editor rules and their application across the web app, Android companion, and User Guide.
