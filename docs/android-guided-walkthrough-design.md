# Android Getting started walkthroughs

## Goal

Help users record and verify a portfolio value while learning the controls they will use again. The current guide takes users through a separate sequence of screens. The walkthroughs teach the same tasks on the normal mobile screens. [Current Android onboarding design](android-onboarding-design.md)

## Approach

Use the normal screens and editors with walkthrough support. Highlight the controls for each step and disable all unrelated controls so the user stays on the guide path. Keep a visible **Exit walkthrough** action available throughout. During the walkthrough, the editors put entries in the guide draft, and the final choice determines whether the app saves those entries in the portfolio.

We also considered highlighting the normal navigation and opening dedicated guide forms for data entry. That would reuse more of the current guide. Using the normal editors gives users the same labels and field layout they will see when they enter records on their own.

## Start and replay

- Show **Getting started** on Overview when the portfolio has no cash balance snapshots or investment transactions, or when there is an unfinished guide draft. Accounts and instruments can already exist. Keep **Restore a backup** and **Connect another device** available from empty Overview.
- On the **No portfolio records yet** screen, show **App language** directly below the heading. This gives users a choice after biometric unlock, including when a guide draft exists. Use the same device preference as Settings and the app unlock screen.
- Offer **Getting started** in Settings at any time. Both entry points open the same guide picker for **Record a cash balance** and **Record an investment purchase**. An existing portfolio can use the same guides and the same final choice.
- Start the overlay only after the user selects a guide. Highlight the next action. Dim and disable unrelated controls, including navigation that would take the user away from the guide. Block activation by touch, keyboard, and TalkBack. Allow the fields, choices, and scrolling necessary to complete the step. Advance when the required action succeeds.
- Keep **Exit walkthrough** visible and easy to reach at every step, including while editing and at the final preview. Treat Android Back as an exit request when it would leave the guide. Let it close the keyboard or an open field picker first. Announce each step and keep the required controls and exit available to TalkBack. Keep instructions and the exit control readable at large text sizes and clear of the keyboard.
- Use a neutral walkthrough header. Align the instruction with the page content and place **Exit walkthrough** beside it, or below it when space is limited. Keep Exit outside the scrolling instructions and use yellow for the highlighted next action.

## Guide steps

### Record a cash balance

1. Open **Records → Accounts**. Choose an eligible existing account or use **Add account** to create a cash-tracked bank or broker account in the draft.
2. Open **Cash → Add cash snapshot**. Carry the account forward. Ask the user for the end-of-day balance and the date it applies to.
3. Open **Overview** and show the draft balance, its account, and the valuation date. Show an entered zero as a recorded balance.

### Record an investment purchase

1. Open **Records → Accounts**. Choose or add a broker account. For a new broker account, ask whether the user also wants to track cash there.
2. Use **Instruments** to choose or add the instrument. For a new instrument, ask for its name, asset type, applicable exposure, and quotation convention. Use the existing details when the user chooses an instrument already in the portfolio.
3. Open **Transactions → Add transaction**. Set the action to **Buy** and carry forward the broker account and instrument. Ask for the trade date, quantity or nominal amount, and price. Use the instrument's quotation convention to label and validate these fields. Offer fees and the actual settlement total when needed. The guide records cash separately. Broker cash adjustments, tax, and automatic pricing use their normal entry points.
4. Open **Overview** and show the draft investment value, its account, and the valuation date. Use the standard valuation rules. If the broker account tracks cash and both the draft and the portfolio lack a usable balance at that date, explain that cash is missing. Let the user add a cash balance as an optional step or finish with the investment value.

## Preview and final choice

Label the result **Preview**. Show the value from this run's entries, with the account, valuation date, and source dates. For an existing portfolio, show the value from this run separately from the live portfolio total. If the user adds a later cash balance in the purchase guide, use the later date for the preview and show each record's source date.

- **Keep records** validates and saves the draft in one transaction, then opens the normal Overview at the preview date. The new records become available to sync and backups.
- **Delete walkthrough records** clears only the guide draft and returns to the normal Overview. Any account or instrument chosen from the portfolio remains available.
- If a cash balance already exists for the selected account and date, ask the user to choose another date. They can exit the guide to edit the existing balance in Records. Use the normal duplicate checks for purchases. Recheck both before Keep in case the dataset changed during the guide.
- If a saved record or price changes the preview before Keep, show the revised preview for confirmation. If the new state invalidates an entry, keep the draft and return the user to the affected step. Retain the other entries.
- If sync prevents financial edits, show the reason and allow the user to exit. Preserve any draft the user chooses to save.

## Leave and resume

- If the user asks to exit after entering data, show **Save progress and exit**, **Delete draft and exit**, and **Continue guide**. Save progress preserves completed steps and any unfinished values in the current editor. If the user exits before entering data, close the walkthrough directly.
- Keep one unfinished guide draft on the device. Both guide pickers offer **Resume** for that guide. If the user selects a different guide, prompt them to resume the existing one or delete its draft before starting the new one.
- Restore the current step if its editor is still open after app unlock. If the process closes, **Getting started** resumes from the latest saved step or explicit **Save progress and exit**. Completing a step saves it as draft progress. A draft from the previous guide resumes at the first incomplete step of the matching walkthrough, with its saved values available for review. A restore or device connection that replaces the dataset continues to offer a way to return to the guide or delete its draft before replacement.

## Data rules

The draft is stored locally under the app's existing data protection. It may reference existing accounts and instruments. New accounts, instruments, balances, purchases, and price observations stay in the draft until Keep. Normal records, backup, and sync use the live financial dataset. A failed or repeated Keep must leave the dataset and draft consistent.

Reuse the current draft and preview rules where possible. The implementation can choose how to identify highlighted controls, position the instruction panel, and share editor code. Each guided action should call the same navigation or validation logic the user will encounter outside the walkthrough.

## Acceptance checks

- Overview and Settings open the same picker. Either guide can start from Settings with existing records. No overlay appears until the user picks a guide.
- After biometric unlock into empty Overview, choose **English** or **Italiano** and verify that the screen updates and the preference survives reopening. Check that the selector leaves Overview after the first balance or purchase is kept, including a zero balance.
- A first cash balance and a first purchase each produce a preview with the correct account, amount, and date. Verify zero cash, both quotation conventions, and a purchase in a cash-tracked broker account with and without a usable balance.
- Keep makes the complete set of entries visible once in normal Overview and Records. Before Keep, sync and backup contain only the live dataset. Delete leaves existing records intact. Check a cash balance date conflict and a matching purchase.
- Check the three exit choices, interruption and resume, switching guides with an unfinished draft, a draft from the previous guide, and dataset replacement with a draft open.
- On Android, complete both walkthroughs with small screens, large text, the keyboard, and TalkBack. Verify that unrelated controls cannot be activated and that every required action and **Exit walkthrough** remain usable.
