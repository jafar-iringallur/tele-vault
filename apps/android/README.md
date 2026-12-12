# TeleVault for Android

A Capacitor shell around the same web app (`apps/web`), plus one small native plugin
(`CameraBackupPlugin.java`) that lists the camera folder. Everything else, including encryption and
uploading, is the web code.

## Build a debug APK

Needs JDK 21 and the Android SDK (platform 37, build-tools 37).

```bash
pnpm --filter android apk        # builds the web app, syncs it, runs Gradle
# APK: apps/android/android/app/build/outputs/apk/debug/app-debug.apk
```

For a debug build that talks to a plain-http dev server (an emulator reaching your machine), set
`TV_DEV=1` before `cap sync`. Release builds never allow cleartext traffic.

## First run

The app asks for the address of your TeleVault (the Worker you deployed). It is stored on the
device; change it under Settings, Security.

## Camera backup

Settings, Camera backup. Pick photos and/or videos, Wi-Fi only, and whether to include photos
already on the phone, then tap Back up now. Files go to a top-level "Camera backup" folder, are
encrypted on the phone, and are never uploaded twice (a local list plus the vault's own duplicate
check). Automatic backup when a new photo is taken is the next phase.

## Installing and releasing

**Install (users):** open the TeleVault web app on your Android phone, go to Settings → "Download for Android", or use the always-latest link
`https://github.com/jafar-iringallur/tele-vault/releases/latest/download/TeleVault.apk`.
Open the file and allow "Install unknown apps" for your browser when asked. On first launch enter your Worker URL.
Updates: download the newer APK and install over the old one (same signing key, data is kept).

**Release (maintainer):** push a tag, e.g. `git tag v1.0.1 && git push origin v1.0.1`. The "Android release" workflow builds a signed APK and attaches it to the release; the link above then serves it. One-time setup, repository secrets:

| Secret                      | Value                                            |
| --------------------------- | ------------------------------------------------ |
| `ANDROID_KEYSTORE_B64`      | `base64 -i release.jks`                          |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password (key password is the same) |
| `ANDROID_KEY_ALIAS`         | `televault`                                      |

Keep the keystore backed up: losing it means users must uninstall before installing a newer build.

## Share to TeleVault

Select photos in Gallery (or any app) → Share → TeleVault → choose a folder → Save.

## Transfers and sending copies

- While files upload, a "Uploading N files…" notification keeps the app running in the background. If you force-close the app, unfinished uploads stop.
- In a file's menu, "Send a copy…" (and "Send" in selection mode) decrypts the original file and opens Android's share sheet, so you can send it to WhatsApp, email and so on.

## App lock and folder lock

- Settings → App lock asks for your fingerprint, face or phone screen lock before TeleVault opens (also hides it from screenshots and recents).
- A folder's ⋮ menu has "Lock folder": it then shows no preview, and opening it needs your master password.
