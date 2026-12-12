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
