# Android Settings pages

## Goal

Give every item in Android Settings the same way to open its controls or information. Let users see the current values for App language, App unlock, and Sample portfolio before opening those pages.

## Approaches

- Style the existing inline controls to match the list. This keeps changes one tap away, but some settings would still open a page while others would change directly from the list.
- Use a dedicated page for each item. This adds a tap for the three inline settings and gives every item the same interaction. It also gives each setting room for its control, explanation, and feedback. We chose this approach.

## Design

- Use the existing Settings row pattern with a leading icon and a chevron. Keep App language first, keep the current order of the six existing rows, and add App unlock and Sample portfolio at the end.
- Show the selected language on the App language row. Show the saved **On** or **Off** value on the App unlock and Sample portfolio rows. Localize the row titles, values, and controls for English and Italian.
- Open each dedicated page with the existing Settings header and Back behavior. The header Back button and Android system Back both return to the list.
- On the App language page, reuse the existing language selector and its save feedback. The unlock screen continues to offer the language selector directly.
- On the App unlock page, retain the existing switch, Android verification, explanations, and error feedback. If verification does not complete, the row shows the saved value.
- On the Sample portfolio page, use a switch labeled **Show sample portfolio in Overview**. When the setting is on, Overview offers the sample as a separate action. The switch saves the device preference and the page displays any save error.

## Verification

Check all three pages on Android. Verify both ways to return to Settings, the saved values on the rows, English and Italian, and the sample action in Overview. Check that cancelling Android verification keeps the saved App unlock value.
