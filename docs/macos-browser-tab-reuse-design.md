# Reuse the Vault In Time browser tab on macOS

## Goal

When someone returns to Vault In Time from the Dock, bring their existing browser tab to the front. Keep the current page and any in-progress edits intact. If the tab is closed, open Vault normally.

## Approach

The macOS launcher will use Safari or Chrome automation to select a Vault tab in the default browser. This keeps Vault in a regular browser tab and requires the user's permission. The current system URL-opening API remains the fallback. A browser-installed web app can reuse its own app window and requires a separate installation. [Apple Automation permissions](https://support.apple.com/en-us/guide/mac-help/mchl108e1718/mac) · [Chrome Launch Handler API](https://developer.chrome.com/docs/web-platform/launch-handler)

## Behavior

- Add **Reuse browser tab** to the Vault In Time menu. Start with the option off. Request macOS Automation permission only when the user turns it on for a supported default browser.
- After the local server is ready, use the same open behavior on launch, Dock reopen, and **Open Vault**. When the option is on and the browser has permission, look for a Vault tab at the current server's scheme, host, and port. At `127.0.0.1`, also check that the tab displays Vault In Time because other local apps can use the same address.
- If several tabs match, prefer the frontmost matching browser window. Use its selected tab if it matches. Otherwise, select its first matching tab. Bring that window forward and keep its current page intact.
- If there is no match, the browser does not support tab reuse, or automation is denied or fails, open the current URL through macOS. A normal open does not prompt for Automation permission.
- After quitting and restarting, reuse a matching tab if the server still uses its address. If the address changes, leave the old tab in place and open the new address. The existing PIN and session rules still apply.
- Keep **Set up app PIN** and **Reset app PIN** on their current launch paths. Do not write browser tab URLs to the app log.

## Verification

- Test in packaged builds with Safari and Chrome. Open Vault, navigate away from its start page, and click the Dock icon several times. Confirm that the browser selects the existing tab without reloading it.
- Close the Vault tab and verify that the next click opens one new tab. Also check the option off, denied permission, and an unsupported default browser.
- Restart with the same address, then restart with the previous port occupied. Check tab selection and PIN behavior in both cases. Verify that PIN setup and recovery still open their intended pages.
