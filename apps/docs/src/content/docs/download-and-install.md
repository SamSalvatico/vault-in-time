---
title: Download and install
description: Check installer availability and find installation and update steps.
---

| Platform | Public installer |
| --- | --- |
| macOS, Apple Silicon | Pending signing, notarization, and installation checks |
| Android, ARM64 | Pending signing and update checks |
| Windows 11, x64 | Pending installer tests |
| Ubuntu 24.04 LTS, x64 | Pending installer tests |

Vault In Time supports local tracking and financial backup. Release builds include optional Google Drive sync. Access in pilot builds can depend on the pilot's Google project settings.

## Android

Existing pilot participants can request the APK from their pilot contact.

1. Save the APK on your phone and open it in **Files**.
2. Allow installation from that source if Android asks.
3. Select **Install** or **Update**, then open **Vault In Time**.

The release with package `app.vaultintime.companion` installs alongside a pilot that uses the previous package. [Export a backup from the pilot](../backup-and-restore/#android), restore it in the new app, and verify your records before removing the pilot.

If the pilot uses Google Drive sync, save its Sync code separately so you can recover its encrypted dataset. When moving to a new Google Cloud project, use the restored records to set up a fresh synchronized dataset.

For later updates to the same package, export a backup and install the new APK over the existing app. Uninstalling removes the app's local records.

### Usage notes

Vault In Time for Android is a free, open-source preview for personal financial tracking. To the extent permitted by law, the app is provided “as is,” without warranties. Your statutory rights and any liability that the law requires the publisher to accept still apply.

Reports and estimates are for information only. Check important figures against your original records. You are responsible for your investment and tax decisions. See the [Terms of Service](../terms/#availability-and-liability).

## Desktop

Existing macOS pilot participants can request the ZIP from their pilot contact. Open the ZIP, move **Vault In Time.app** to **Applications**, and open the app. It starts the local server and opens your browser.

To return to the same tab from the Dock, turn on **Reuse browser tab** in the **Vault In Time** menu and allow macOS Automation access. This works when Safari or Chrome is your default browser. If the tab is closed or tab reuse is unavailable, the app opens Vault normally.

Before a macOS update, [download a backup](../backup-and-restore/#desktop). Quit Vault In Time, replace the app in **Applications**, and open it again. The app keeps its records in your user directory.

## Google Drive sync

Open **Sync** on desktop or **Google Drive sync** in Android **Settings**. Sign in to Google. If the app finds no dataset, choose **Set up sync** on the device whose records you want to share.

On a connected device, choose **Show Sync code** and verify your identity. On another device, sign in to the same Google account and enter the code. If that device has local records, check the incoming records before you confirm replacement. The app keeps a local recovery copy.

If a Sync code is compromised, open **Sync** on the desktop, choose **Rotate Sync code**, and confirm your PIN. The app uploads the current dataset with a new key. Use **Show Sync code** to get the new code. On each other device, choose **Reconnect with a new Sync code** and review the incoming records.

The previous encrypted history stays in an archived Drive folder. Reconnect your other devices and check their local changes before you choose **Move archived history to Trash** on the desktop. An exchange that was already sending data can finish in the old folder. A copy someone already downloaded can still be opened with the old code.

Next, [set up app access and try fictional data](../get-started/).
