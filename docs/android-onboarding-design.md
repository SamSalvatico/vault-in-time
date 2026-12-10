# Android onboarding design

## Goal

Help people who manage their own savings and investments reach their first portfolio value in Vault In Time. They should see one amount from their own records and be able to identify the account, the valuation date, and what the amount includes.

The current Android Overview already links to guided entry, a sample portfolio, backup restore, and device connection. Guided entry starts with an account and uses the full editors. On the investment route, the new instrument editor shows tax and pricing settings before the user can see a value. The new guide starts with the record the user has on hand and asks for the details that record needs. [Current Overview](../apps/mobile/src/screens/Overview.tsx) · [Current editors](../apps/mobile/src/screens/Editor.tsx)

## Approaches

| Approach | What the user does | Trade-off |
| --- | --- | --- |
| **Get started card on Overview** | Opens the relevant entry form and returns to the next action. | Users can explore the app and resume the guide. The card needs to reflect progress when they return. |
| Separate setup wizard | Completes the account, record, and preview in one sequence. | The sequence is easy to follow. Leaving it to explore the app or find a record takes the user out of the setup screen. |
| Spotlight tour | Taps highlighted controls with a short explanation at each stop. | The tour can teach navigation. Each stop adds a tap before users can see a value from their records. |

Use the **Get started** card and give a short explanation when users enter a field that needs one. Let each route determine how many actions it needs.

## Start from Overview

Show **Get started** on Android Overview for a dataset with no cash balance snapshots or investment transactions. An existing account or instrument can help someone start. If the selected date predates existing records, show the existing help for that date. Users can move to another tab at any time.

The card opens **Start with my data**. Before any entry, show the keep-or-delete choice in plain language. The empty Overview also offers **Try sample portfolio**, **Restore a backup**, and **Connect another device**. These options open the existing sample, restore, and sync flows.

> **Start with my data**
>
> Add one cash balance or investment purchase to see its value. At the end, choose whether to keep the records you add or delete them.
>
> **Record a cash balance** · **Record an investment purchase**

## Entry routes

### Record a cash balance

1. Select an existing cash-tracked account or add a bank or broker account. The account form asks for its name, institution, and kind.
2. Enter the balance and the date it applies to. Explain that this is the balance at the end of that day. Carry the selected account into the form.
3. Show the recorded amount in the Overview preview. For example, show EUR 500 in cash for the selected bank account and date.

### Record an investment purchase

1. Select or add a broker account. When adding one, let the user indicate whether they want to track cash in it.
2. Select or add the instrument within the purchase form. For a new instrument, ask for its name, asset type, applicable exposure, and quotation convention. Use the existing instrument data for a selected instrument. Carry the account and instrument into the purchase form.
3. Enter the purchase date, quantity or nominal amount, and price. Label the price according to the quotation convention. Give users access to the fee or settlement total when it applies to their purchase.
4. Show the first investment value in the Overview preview. Use the existing rule that records the purchase quote for that date when there is no price observation for the instrument and date.

Use the existing editor components and validation for both routes. Step copy can tell the user where to find the required values, such as a bank statement or a trade confirmation. Keep tax, automatic pricing, and other advanced settings in the normal editors. Treat a current holding without a known purchase as a separate workflow. People who only have a current statement can record cash, open an existing portfolio, or try the sample. [Existing record rules](records.md) · [Alpha research](alpha-ux-research.md#feature-priorities)

## Preview and final choice

Label the result **Preview**. Show the selected account, valuation date, amounts, and the dates of the records used. Use the standard valuation rules. A cash balance entry of EUR 0 is an observed amount. A missing broker cash balance is a missing input. [Valuation rules](reports.md#check-the-valuation)

Set the preview date from the first balance or purchase. If the user adds a cash balance dated after the purchase, move the preview to the later date and keep the individual dates visible. Use this same preview date when returning to Overview after Keep. If a date falls outside the account's tracked dates, ask the user to correct the date or select an account that covers it.

If the guide has a valid investment amount for a cash-tracked broker account with no cash balance, show the investment amount and **Cash balance missing**. Offer **Add cash balance** as an optional action. The user can choose **Keep records** or **Delete guide records** from that preview.

> **Preview**
>
> EUR 500 in investments · [Broker account]
>
> Valuation date [date] · Cash balance missing
>
> **Add cash balance**
>
> **Keep records** · **Delete guide records**

| User choice | Result |
| --- | --- |
| **Keep records** | Save the guide records and return to normal Overview at the preview date. The saved records appear in the portfolio and become eligible for sync and export. |
| **Delete guide records** | Delete that draft and return to normal Overview. The user can start again from the card when eligible. |
| Leave the guide | Preserve completed steps locally. Overview offers **Continue setup** after navigation, app lock, or relaunch, including if normal entry adds portfolio records while the draft is open. Users can also delete a draft before reaching the preview. |

## Data behavior

- Keep one device-local draft under the existing app unlock and local data protection. Draft entries stay within the guide, including its preview, until the user chooses **Keep records**. Drive sync, backups, and normal records use the financial dataset.
- The draft may reference existing accounts and instruments. Retain the source records when deleting the draft. Draft data includes any account, instrument, cash snapshot, purchase, or related price created during guided setup.
- On **Keep records**, validate against the current dataset and use the normal financial write rules. Save the whole guide and clear the draft in one transaction. If a change or error blocks the save, retain the draft and explain what the user can do. Take users to the affected step if they need to select a different account or instrument. Preserve valid entries and ask for a new quantity and price if the quotation convention changes. If changed source data affects the preview, update it before the user confirms Keep.
- Keep the sample portfolio separate. Leave backup and device connection available. If either flow would replace the financial dataset while a draft is open, offer **Return to guide** or **Delete guide records and continue** before replacement. The user can keep the records from the guide, then return to the replacement flow. The replacement still uses its own review and confirmation. A guide draft belongs to the dataset for which the user started it.

## Validation

Compare the current and proposed Android flows using the same fictional bank balance and trade confirmation. Record unassisted completion, time to the first value users can explain, and where users hesitate or leave. Ask users to identify the account, amount, and date. Set a time target after measuring the current flow.

On an Android device or emulator, check these cases:

- The cash route shows the amount and its date, including an explicit zero balance.
- A purchase creates the expected value. Per-unit and percentage quotations both use the correct calculation. A missing cash balance leaves Keep and Delete available.
- Reopening the app resumes a draft. Android Back, app unlock, enlarged text, the keyboard, and TalkBack let the user leave and continue the guide.
- A backup or sync before Keep sees the live dataset. Delete clears only the draft and its related records. Keep adds the complete records once, including after a retry. A failed Keep leaves the draft available.
- A replacement restore or device connection with an open draft offers a way back to the guide and a way to delete the draft. The user reviews the replacement separately.
- The sample, backup, and device connection entry points remain visible on empty Overview. Selecting a date before existing history shows date guidance.
