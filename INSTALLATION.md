# Installation

MyMoneyTracker is an Expo React Native app. This workspace has not installed it on a phone.

The personal install path is:

1. Develop on Windows in Cursor.
2. Store the source on GitHub.
3. Let Codemagic compile an unsigned IPA.
4. Sign that IPA on this PC with AltServer, AltStore, and a free Apple Account.
5. Install and run the app on the iPhone.

Windows cannot produce the iOS binary. Do not treat `npm run web` as a phone install.

## Windows development

```powershell
npm install
npm test
npm run web
```

`npm run web` opens the Expo web target in a browser. That is useful for a smoke check.

## GitHub

This folder is the source of truth for the app. Codemagic builds from the GitHub repository. Do not commit Apple ID passwords, certificates, provisioning profiles, or backup passwords.

## Codemagic unsigned IPA

`codemagic.yaml` defines the `Unsigned iOS IPA` workflow.

On a Mac builder it:

1. Runs `npm ci`, `npm test`, and `npm run typecheck`.
2. Generates the native project with `npx expo prebuild --platform ios`.
3. Archives a Release build with `CODE_SIGNING_ALLOWED=NO`.
4. Packages `build/ios/ipa/MyMoneyTracker-unsigned.ipa`.

Connect the GitHub repository in Codemagic and start that workflow. Download the unsigned IPA from the build artifacts. This machine has not run that Codemagic build.

The IPA is unsigned on purpose. Codemagic does not receive the Apple Account.

## AltServer and AltStore on Windows

Use AltStore Classic. A free Apple Account is enough.

1. Install iTunes from the Microsoft Store.
2. Download AltServer for Windows from [altstore.io](https://altstore.io), extract `AltInstaller.zip`, and run `Setup.exe`.
3. Start AltServer as administrator and allow it on private networks.
4. Connect the unlocked iPhone, trust the computer, open iTunes, sign in with the Apple Account, and enable Wi-Fi sync.
5. From the AltServer tray icon, choose Install AltStore and enter the Apple Account. The password is sent to Apple for signing. Do not put it in this repository.
6. On the iPhone, trust the Apple Account under Settings → General → VPN & Device Management, or the equivalent profile screen.
7. On iOS 16 or later, enable Developer Mode under Settings → Privacy & Security.

## Install MyMoneyTracker

1. Copy `MyMoneyTracker-unsigned.ipa` to the iPhone, for example with Files.
2. Open AltStore → My Apps → + and choose the IPA.
3. Keep AltStore open until signing and install finish.
4. Launch MyMoneyTracker from the Home Screen.

A free Apple Account signature lasts 7 days. Leave AltServer running on the same Wi-Fi so AltStore can refresh. You can also open AltStore → My Apps → Refresh All. AltStore itself counts toward the free-account limit of three sideloaded apps.

If the signature expires, the on-device ledger stays on the phone. Refresh or reinstall, then open the app again.

## What this install path does not use

- A paid Apple Developer Program membership.
- App Store or TestFlight distribution.
- Codemagic code signing.
- Push notification entitlements. Monthly review reminders are local notifications.

## Currency and privacy

The personal edition is INR. Capture accepts pasted text or a message a Shortcut hands over. The app does not read the SMS inbox. Setup for that automation is in `AUTOMATION.md`.
