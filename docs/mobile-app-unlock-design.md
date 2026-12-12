# Mobile app unlock

Status: accepted design; implemented on `codex/mobile-app-unlock`. Automated and emulator evidence is recorded below. Physical Pixel 8 Pro verification remains required.

## Purpose

Prevent someone using an unlocked phone from opening Financial Life and viewing financial records without verification. Protect access through the app and hide sensitive previews. Separate database encryption is outside this version's scope.

## Current application

The current mobile target is Android, using React Native and Expo. App unlock now gates access to local SQLite records. Google sign-in authorizes Drive synchronization; it is not required for local access. SecureStore holds the device-local unlock preference separately from synchronization recovery keys and provider credentials.

Relevant code: [application startup](../apps/mobile/App.tsx), [sync runtime](../apps/mobile/src/sync/runtime.ts), and [mobile storage](../apps/mobile/src/storage.ts).

## Agreed behavior

- Use strong biometrics with the phone's existing screen-lock credential as fallback. The operating system controls the credential format and verification.
- Do not create a separate four- or six-character app PIN.
- Keep app unlock independent of Google sign-in. Preserve offline access, including before connecting Drive and after disconnecting it.
- Enable app unlock by default. Allow the user to disable it after successful verification.
- Require verification on each app launch when app unlock is enabled.
- Require verification after at least 30 seconds in the background when app unlock is enabled.
- Hide financial content immediately when the app leaves the foreground. Hide sensitive app-switcher previews.
- Keep records hidden when verification fails or is cancelled. Do not silently bypass an enabled lock.
- When app unlock is enabled and no screen-lock credential exists, keep records hidden and direct the user to Android settings to configure one.
- Block screenshots and screen recordings while app unlock is enabled.
- Allow screenshots and screen recordings when app unlock is disabled. Continue to hide sensitive app-switcher previews.
- Preserve open edits and external activity results during background intervals while the app process remains alive. Require verification before resuming after at least 30 seconds away.
- Trust the phone's current enrolled strong biometrics, including ones added later. Anyone who knows the screen-lock credential can also unlock the app.

## Feasibility and implementation constraints

The agreed authentication flow is feasible with the current Expo Android stack. [Expo LocalAuthentication](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/) supports Android Class 3 biometrics with the device credential fallback. Set `biometricsSecurityLevel` to `strong` and leave device fallback enabled. Do not reject phones merely because biometric hardware or enrollment is absent; the screen-lock credential can still be available.

The [Expo 58.0.3 native implementation](https://github.com/expo/expo/blob/expo-local-authentication%4058.0.3/packages/expo-local-authentication/android/src/main/java/expo/modules/localauthentication/LocalAuthenticationModule.kt) supports credential fallback when biometric hardware or enrollment is unavailable. Cancellation and biometric lockout can return failures to the app. Keep the app locked and expose an explicit Unlock action. Do not repeatedly open the prompt after cancellation. Verify fallback and lockout on the target phone before considering the implementation complete.

Use separate state for hidden content and required verification. Keep pending edits behind the privacy cover; block interaction and accessibility access to covered content. Allow only one authentication request at a time. Its own native credential activity must not create another unlock request.

Apply the 30-second rule to Google sign-in, document pickers, and sharing activities. Preserve their results behind the privacy cover. A completed unlock must not immediately trigger another prompt because the native credential activity itself took more than 30 seconds.

Android's `FLAG_SECURE` blocks capture and blanks recent-app previews. A JavaScript background cover alone does not guarantee snapshot protection. To allow capture while app unlock is disabled, Android 13 and later support narrower preview protection through [`Activity.setRecentsScreenshotEnabled(false)`](https://developer.android.com/reference/android/app/Activity#setRecentsScreenshotEnabled(boolean)). Supporting this combination on older Android versions requires a separate compatibility assessment.

## Verification required during implementation

- Confirm unlock on cold start with strong biometrics and with the device credential.
- Confirm credential-only access without enrolled biometrics; block access when no screen lock exists.
- Confirm failure, cancellation, lockout, and retry never expose records or cause prompt loops.
- Check returns before 30 seconds, at 30 seconds, and after 30 seconds, including process restart.
- Check Google sign-in, file selection, sharing, and an authentication prompt lasting more than 30 seconds.
- Confirm unsaved edits survive a background interval and remain hidden until verification succeeds.
- Confirm capture blocking, app-switcher privacy, and covered-content accessibility behavior on the target phone.
- Confirm enabling and disabling app unlock requires the expected verification and respects the selected privacy policy.

## Implementation and verification evidence

The controller is in `apps/mobile/src/app-unlock.ts`. The native adapter uses Expo LocalAuthentication for verification and the app's Android privacy module to set or clear `FLAG_SECURE`. The module only changes the window flag. Expo ScreenCapture also registers screenshot detection on Android 14 and later, which requires an extra manifest permission. The `AppUnlock` boundary delays the first financial-screen mount and retains that screen tree during later locks.

Shared search dialogs hide their native window while covered. Their open state and search query remain in React state and return after unlock. This prevents Android from restoring a financial search window above the privacy cover after cancelled verification.

The native configuration plugin protects recent-app previews. It also observes Activity, React Native modal, and native dialog windows. It combines their focus state and applies the Activity's capture policy to all app windows. This avoids treating an app dialog as a system interruption. Android's [WindowInspector](https://developer.android.com/reference/android/view/inspector/WindowInspector) provides the attached window views. The supported privacy combination remains Android 13 or later.

Policy changes remain covered until capture and preference operations finish. Failed changes restore the prior policy. If restoration fails, Retry repairs that policy before accepting stored preferences.

Enabling also requires verification. This prevents reporting protection saved when the phone has no screen lock. Native focus loss is rechecked after 50 ms to ignore brief window handoffs. Background coverage is immediate; capture and recent-app protection remain active during focus handoffs.

Automated checks pass: 39 feature tests, root and mobile type checking, Android JavaScript export, Kotlin compilation, and the release APK build. The tests cover the controller, native adapter contracts, generated Kotlin configuration, React lifecycle, and retained child state. These tests do not establish native biometric or privacy behavior. React lifecycle tests use the matching React test renderer as one development dependency.

The final standalone `pnpm test` run on 2026-12-02 passed all 422 tests, with 0 failures and 0 skipped tests, in 81,477 ms. This run used the final source outside the sandbox, without concurrent native compilation or an emulator. Sandbox listener checks had failed with `listen EPERM`.

Earlier runs during concurrent native compilation timed out in three existing desktop tests:

- “launcher readiness reports the owned server's actual listening address”
- “losing the launcher pipe closes SQLite and preserves financial state across restart”
- “an occupied port exits without reporting readiness or stopping the other listener”

All three passed unchanged in the final 422-test run. Their timeouts were not changed. One fresh-context review ran; material findings were fixed with failing regression tests first. No minor findings were deferred.

Android prebuild passed twice, and `:app:compileReleaseKotlin` passed. `pnpm mobile:apk` passed. Later fixes used incremental `:app:assembleRelease` with the same release signing and public Google client configuration. The final APK was installed for the native search-dialog regression checks below. Generated Android files remain ignored build artifacts.

The APK used for these checks had SHA-256 `df4ab093cab7774552b5d569070f4696c2a8f091ab6ef09e56769aec56459d4b`. See [Build and install](android-offline.md#build-and-install) for the current Vault In Time APK.

Device checks used a temporary, read-only `Medium_Phone` emulator with Android API 36 on 2026-12-02. No financial record was saved. No backup was sent to a sharing destination.

| Check | Observed result |
| --- | --- |
| Cold start and process restart | Enabled unlock required the device credential. Saved opt-out opened without a prompt. |
| Credential-only authentication | Passed without enrolled biometrics or Google sign-in. |
| Offline access | Passed with airplane mode enabled and Wi-Fi disabled. |
| Native prompt open over 31 seconds | Completed without another prompt, including while restoring an unsaved account draft. |
| Background timeout | A 29.11-second return retained the native date dialog without authentication. A 30.22-second return required authentication. Exact 30,000 ms is also covered by controller tests. |
| Cancel and explicit retry | Cancellation kept financial and date-dialog accessibility content hidden. Retry restored the open dialog. No repeated prompt followed cancellation. |
| Missing screen lock | Cold start blocked access. Setup instructions appeared. Android logged successful launch of `SECURITY_SETTINGS`. |
| Settings | Disable and enable required fresh verification. Saved opt-out survived process restart. |
| Screenshots | Enabled capture was black. Disabled capture showed the app normally. Native date-dialog windows also had `FLAG_SECURE`. |
| Screen recording | Enabled recording contained black app content (luminance 16). After verified opt-out, recording showed app content (luminance 202.862). Both samples lasted two seconds. |
| Recent-app privacy while disabled | The settled preview showed only the app's privacy cover, with no records. |
| Notification shade and native dialogs | Shade dismissal and date-dialog opening resumed without a stuck cover. |
| Android sharing | After over 31 seconds away, return required verification. The sharing result message remained available after unlock. |
| Document picker | Cancellation after over 31 seconds returned to required verification. |
| Unsaved account draft | The draft stayed hidden while locked and retained its entered name after offline verification. The test draft was discarded. |
| Existing native search dialog and keyboard | After over 31 seconds away and cancelled verification, neither the query nor search controls appeared in the accessibility hierarchy. Retry restored the same query after authentication. |

Remaining target checks: physical strong biometrics, biometric lockout and fallback, newly enrolled biometrics, successful Google sign-in and Drive authorization, selection of a valid backup file, and full TalkBack traversal. No physical Pixel 8 Pro or test Google account was connected. Native capture and dialog behavior must also be confirmed on that physical target. Older Android versions require the compatibility assessment described above.
