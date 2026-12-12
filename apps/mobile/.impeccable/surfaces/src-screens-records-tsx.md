---
version: 1
slug: "src-screens-records-tsx"
primary_target: "src/screens/Records.tsx"
related_targets: ["src/screens/Prices.tsx","src/theme.ts","App.tsx"]
---

# Android Records and Prices

Mode: Operate

Direction approved on 2026-12-12.

## Direction

- Pilot the Signal refresh in Android Records. Use the shared Signal tokens and native controls. Review desktop navigation in a later phase.
- Show Overview, Records, and Settings in the phone navigation bar and the Android tablet rail. Under Records, show Accounts, Instruments, Cash, Transactions, and Prices in a labelled selector. Wrap the selector when the labels need more room.
- Open Prices on saved price history. Put Add price and Fetch quotes above the history. Use the date and applicable quotation unit for each price observation. Keep saved observations distinct from fetched quotes awaiting review.
- Keep manual entry, cached quote review, and explicit saving of reviewed quotes. If the dataset has no instruments, direct the user to Instruments. From a missing-price shortcut in Overview, use the valuation's instrument and date and return to that valuation.
- Validate on Android at narrow widths, with increased text size, and in light and dark themes. Check screen-reader names and selection state, keyboard insets, Android Back, offline history, and the guided walkthrough.

## Price history and workflow

- Start with all saved observations, newest first. Offer a filter by instrument.
- Editing a saved observation keeps its instrument and date. Fetching and reviewing quotes keeps the review tied to the requested date.
- Ask before discarding an unfinished manual entry or quote review. Pricing Settings preserves work in memory and returns to the same task.

## Typography

- Use Bricolage Grotesque for displays, headlines, and large titles. Use Commissioner for body copy, labels, and controls.
- Use Spline Sans Mono for financial figures, observation dates, and numeric inputs. Keep values selectable and preserve system text scaling.
- Bundle the fonts with the Android build so they are available at launch and offline.
