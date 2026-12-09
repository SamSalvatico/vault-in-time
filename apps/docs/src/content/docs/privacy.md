---
title: Privacy Policy
description: How Vault In Time handles financial records, Google Drive sync, and other personal data.
---

Last updated December 9, 2026.

Samuele Salvatico, based in Italy, operates Vault In Time and is the data controller for the personal data described here. For privacy requests, email [vaultintime@gmail.com](mailto:vaultintime@gmail.com).

This policy covers the Vault In Time website and User Guide, the app you run locally in a desktop browser, and Vault In Time releases for macOS, Windows, Ubuntu, and Android.

## Financial records on your device

The app stores records you enter or import in a database on your device. These can include bank and broker account labels, cash balances, investments, transactions, income, prices, tax residence and settings, statement references, and notes. The app uses these records to track your finances, show reports, and make backups. You can use local tracking without signing in to Google.

| Platform | Local storage and access |
| --- | --- |
| Locally run browser app | The browser connects to the server on your device. The default configuration encrypts the database and uses the operating system to protect its key. The browser uses essential cookies and local storage to manage your app session. |
| macOS | The installer stores records on your Mac in an encrypted database. macOS Keychain protects the database key. The app opens in your browser and uses the same local session controls. |
| Windows | The installer stores records in an encrypted database in your Windows user profile. Windows Data Protection protects the database key. The app opens in your browser and uses the same local session controls. |
| Ubuntu | The installer stores records in an encrypted database in your Linux user profile. The desktop Secret Service keyring protects the database key. The app opens in your browser and uses the same local session controls. |
| Android | The app stores records in a private, encrypted database. Android secure storage protects the database key. App unlock uses Android's device verification. Vault In Time receives the verification result. |

Financial JSON exports contain readable financial records. The app saves or shares the export with the location or app you choose. A replacement restore can retain a recovery copy on the device. Keep copies you want to retain in a private location.

## Optional Google Drive sync

On a build that supports sync, you can connect your Google account to exchange an encrypted **synchronized dataset** between your devices. The app requests Google's per-file Drive permission (`drive.file`). The app uses this permission to find, create, read, and manage its sync files and folders in your Drive, including moving archived history to Trash when you request it. Your other Drive files remain outside this permission.

The app reads the Google account email to identify the connected account in the app. It keeps a Google Drive account identifier locally to associate the synchronized dataset with the correct account. The desktop app retains a Google refresh token in protected device storage. Android uses Google's sign-in services to manage the session. The app uses access tokens to make requests to Google Drive.

The app encrypts financial records and changes on your device before sending them to Google Drive. Google processes the connection and Drive file metadata, such as file names, IDs, and timestamps, as well as the encrypted files. Your devices use the **Sync code** to unlock the dataset. On builds that support it, you can separately choose to share your EODHD API key with your own connected devices in encrypted form.

Vault In Time uses Google user data to provide and secure the sync feature. The app exchanges sync data directly with your Google Drive. We do not sell Google user data, use it for advertising, or share it with EODHD. Vault In Time's use of Google API data follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including its Limited Use requirements. Google's processing is described in the [Google Privacy Policy](https://policies.google.com/privacy).

## Optional market prices

When you ask the app to fetch prices, it sends EOD Historical Data (EODHD) your EODHD API key, the selected listing's ticker and exchange, and the requested date for historical prices. EODHD also receives normal connection information, such as your IP address. These requests omit your balances, holdings, and transaction amounts. Your device retains the price results and fetch history. See the [EODHD Privacy Policy](https://eodhd.com/financial-apis/privacy-policy).

## Website and communications

GitHub Pages hosts the public website and User Guide. GitHub may process technical information such as your IP address, browser details, and the pages you request. If you post an issue or comment on GitHub, other people can see material posted publicly. See the [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

When you contact us, we receive your email address and the message and attachments you send. We use Gmail to receive, store, and reply to those messages. We use the information to respond, investigate problems, and handle privacy requests. Please leave financial exports, API keys, app PINs, and Sync codes out of support messages and public posts.

## Legal bases and recipients

We process personal data as necessary to provide app features you request, such as Google Drive sync and price lookups. We use our legitimate interests in supporting and securing Vault In Time to handle ordinary support requests and investigate problems. We also process data when we must comply with a legal obligation. Granting access in the Google consent screen authorizes the app to use the stated Drive permission. You can revoke that access at any time.

The services described above receive only the information involved in the activities you choose. Their processing may take place outside the European Economic Area. Their privacy policies explain their processing locations and transfer safeguards. You can contact us for details about safeguards that apply to transfers we make. We may also disclose information we hold when we are legally required to do so.

## How long data stays and how to remove it

- **On your device.** Records, settings and recovery copies stay in your local app data until you remove them or the app replaces them. Removing a desktop installer can leave its data directory in place. To remove local records, first close the desktop app and then remove its data directory. On Android, clear the app's storage or uninstall it. Remove any copies you exported or shared separately.
- **In Google Drive.** Sign out of Drive sync on each connected device to stop syncing. You can also remove Vault In Time from [your Google Account connections](https://myaccount.google.com/connections). These actions leave your local records and existing Drive files in place. To remove the Drive copy, open My Drive and move the active **Financial Life** sync folder and any archived sync folders you want removed to Trash. Google normally deletes files from Trash after 30 days. You can also delete individual items from Trash sooner. [Google Drive deletion help](https://support.google.com/drive/answer/14933051)
- **EODHD API key.** You can clear a saved local key in the app. If you shared it through sync, remove the shared key separately. You can revoke it with EODHD.
- **Private support correspondence.** We delete correspondence within 12 months after the request closes, unless we need to keep it longer for a legal obligation or dispute. GitHub manages public posts under its own policies.

## Your privacy rights

Where applicable, you can request access, correction, erasure, restriction, or a portable copy of your personal data. You can object to processing based on legitimate interests and withdraw consent where consent is the legal basis. Email [vaultintime@gmail.com](mailto:vaultintime@gmail.com) to exercise these rights. You can also complain to your local data protection authority. In Italy, this is the [Garante per la protezione dei dati personali](https://www.garanteprivacy.it/diritti/come-agire-per-tutelare-i-tuoi-dati-personali/reclamo).

## Changes to this policy

We post updates on this page and revise the date above. If we plan to use Google user data in a new way, we will explain the change and ask for your consent before the new use.
