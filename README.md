# Hue Health App

Hue puts your weight journal and six Health Connect readings on one screen. Tap **Weight** to log your first weigh-in. A fresh installation starts with an empty journal.

[![Download APK](docs/images/download-apk.svg)](https://github.com/derekhuether/hue-health-app-public/releases/latest/download/Hue.apk)

![Hue on a phone showing seven health tiles with sample readings](docs/images/design-preview.png)

## Install on Android

Download **Hue.apk** from [Releases](https://github.com/derekhuether/hue-health-app-public/releases). On a Samsung Galaxy, open **My Files → Downloads**, tap the APK, and choose **Install**. If Android asks, allow that file manager to install the app.

The weight journal works on Android 8.0 and newer. The Health Connect tiles require Android 14 or newer. Open **Connect Health Connect** in Hue and grant access to the categories you want to see.

## Track your readings

Tap a tile to see its chart and history. Choose **1 Day**, **7 Days**, **4 Weeks**, or **1 Year** and slide along the chart to inspect a reading. In the weight journal, tap a history entry to edit it. Weekly and daily groups expand to show individual weigh-ins.

Steps and active calories use daily totals. Sleep adds all sessions ending on the same local day, including naps. Heart rate, body temperature, and oxygen saturation show the latest available readings. Hue checks for updates every ten seconds while the overview is visible. In **Manage**, set targets for weight, steps, active calories, and sleep. The dotted lines on the charts show those targets.

## Build and test

Install JDK 17, Node.js, Python 3, and Android SDK Platform 35 with Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK directory, then run these commands from the repository root.

```sh
node --test tests/garmin.test.cjs
./gradlew :app:assembleDebug
python3 tools/verify_apk.py app/build/outputs/apk/debug/app-debug.apk
```

Use `:app:assembleRelease` to build an unsigned release. Sign it with your Android signing key outside the repository, run the same APK check on the signed file, and distribute it as **Hue.apk**. The **Android review** workflow can also install a release asset on a fresh Android emulator and verify the empty journal. Run it with the release tag and the SHA-256 of the signed APK.

[Privacy](PRIVACY.md) · [Report a security issue](SECURITY.md) · [Apache License 2.0](LICENSE)
