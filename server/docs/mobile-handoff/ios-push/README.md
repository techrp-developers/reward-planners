# iOS remote push and rich images: handoff for the mobile team

Status: **native iOS push setup is not in version control.** The files here are a handoff only;
nothing was changed in the mobile repository. All of it must be built and tested on macOS with Xcode,
on a physical iPhone. The Simulator cannot receive APNs pushes from FCM.

> **Correction (2026-12-11).** An earlier version of this README said an iPhone never receives a
> token. The local database disproves that for the **shipped** iOS build:
> - `user_push_tokens` has real `platform='ios'` tokens on `reward-planners-2324d`, registered between 2026-11-01 and 2026-12-05;
> - Firebase accepted 135 iOS sends, and 4 failed as `registration-token-not-registered`.
>
> RNFirebase does not configure the default app by itself, so that build was produced with native
> Firebase setup that is **not committed**. Likely sources are the build Mac's working copy, ignored files, or another
> branch or remote. The table below describes the repository only.
>
> First step: find the machine or branch the App Store/TestFlight build came from. Commit its iOS
> native changes, without the APNs key. Then apply only what is still missing from the steps below. The
> Notification Service Extension (rich images) is still not proven to exist in any build.

## What the audit found (mobile repo, branch `sahil-test-`, HEAD 4fecd94, read-only)

| Item | Found |
|---|---|
| Xcode targets | One (the app). No Notification Service Extension in any branch or in history |
| `RewardsPlanners.entitlements` / `aps-environment` | Missing |
| `GoogleService-Info.plist` | Missing |
| `UIBackgroundModes` → `remote-notification` | Missing from Info.plist |
| `FirebaseApp.configure()` in AppDelegate.swift | Missing |
| Firebase / Notifee pods in Podfile.lock | Missing. JS packages are in package.json, but `pod install` was not re-run |
| Bundle id / team / iOS min | `com.mpstech.rewardsplanners` / `W2JCTWQZLY` / 15.1 |

The earlier audit said an extension existed. That claim was not backed by either repository.

**Consequence for a build made from this repository as committed:** the iPhone gets no token. No
`platform='ios'` row is written, and the server returns `skipped: missing_fcm_token` without writing a
`notification_push_attempts` row. The inbox still works. The shipped build behaves differently (see the correction above).

## The server side is already done (no change needed)

`app/common/utils/notificationPayload.js` sends:
- `apns.payload.aps.mutable-content = 1` and `apns.fcmOptions.imageUrl` when a notification has an image;
- `aps.sound = default`;
- data keys `module`, `type`, `reference_type`, `reference_id`, `screen`/`target_screen`, `notification_id`, `media_type`, `image_url`, `android_channel_id`, plus `destination_type`, `target_route`, `target_params` and `deep_link` when the producer sets them.

`app/common/tests/richNotifications.test.js` covers this payload.

## Steps (on macOS)

1. **Firebase console:** add an iOS app with bundle id `com.mpstech.rewardsplanners`. Download
   `GoogleService-Info.plist` into `ios/RewardsPlanners/`, add it to the app target, and do not commit secrets beyond what Firebase requires.
2. **Firebase console, Cloud Messaging:** upload an APNs Auth Key (.p8), with its Key ID and Team ID `W2JCTWQZLY`.
3. **Xcode, app target, Signing & Capabilities:**
   - add **Push Notifications**. This creates `RewardsPlanners.entitlements` with `aps-environment`; see the sample file here.
   - add **Background Modes → Remote notifications**. This adds `UIBackgroundModes: [remote-notification]`.
4. Apply `AppDelegate.swift.diff` to add `FirebaseApp.configure()`.
5. **Xcode, File → New → Target → Notification Service Extension:**
   - name it `RewardsPlannersNotificationService`;
   - bundle id `com.mpstech.rewardsplanners.NotificationService`;
   - same team; deployment target 15.1.

   Replace the generated files with `NotificationService/NotificationService.swift` and
   `NotificationService/Info.plist`. Make sure the extension is embedded in the app ("Embed Foundation Extensions").
6. Apply `Podfile.diff`, then run `cd ios && pod install`. Confirm that `Podfile.lock` now lists
   `RNFBApp`, `RNFBMessaging`, `RNNotifee` and `FirebaseMessaging`.
7. Provisioning profiles:
   - one for the app (with Push);
   - one for the extension (no special capability).
8. Build to a real device. In the app, the existing `PushNotificationManager` asks for permission and
   registers the token. Check that `user_push_tokens` has a row with `platform='ios'`.

## Verification (needs explicit authorization before any real push)

Follow `../../notification-device-qa.md`, the iOS section. Use a test account only.
