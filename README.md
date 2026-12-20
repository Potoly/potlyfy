# Potlyfy

**English** · [Português (BR)](README.pt-BR.md)

[![Release](https://img.shields.io/github/v/release/Potoly/potlyfy?style=flat-square&label=release&color=18181b)](https://github.com/Potoly/potlyfy/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Android%207.0%2B-18181b?style=flat-square)](#compatibility)
[![License](https://img.shields.io/github/license/Potoly/potlyfy?style=flat-square&color=18181b)](LICENSE)

Android music player featuring a One UI 9 + Liquid Glass visual language, offline playback, native HTTP/2 YouTube Music streaming, and integrated YouTube Music & Spotify downloads.

<p>
  <a href="https://github.com/Potoly/potlyfy/releases/latest">
    <img src="https://img.shields.io/badge/Download-APK%20(Releases)-0f172a?style=for-the-badge&logo=android&logoColor=white" alt="Download APK" />
  </a>
</p>

---

## Download (by Architecture)

Choose the APK matching your device's CPU architecture on the [Releases](https://github.com/Potoly/potlyfy/releases/latest) page:

| Architecture | File | Recommended For |
| :--- | :--- | :--- |
| **`arm64-v8a` (64-bit)** | `Potlyfy-v1.9.0-arm64.apk` | Most modern Android phones (Galaxy S23/S24/S24 Ultra, recent A-series, etc.) |
| **`armeabi-v7a` (32-bit)** | `Potlyfy-v1.9.0-32bit.apk` | Older 32-bit Android devices (e.g. Galaxy J7) |

Once installed, Potlyfy can check for new releases automatically and update in-app via **Settings → Check for updates on GitHub** (ABI detection matches your architecture automatically).

---

## Features

- **One UI 9 + Liquid Glass UI**: Custom native Kotlin views for ambient frosted backgrounds (`OneUiAmbientBgView`), glass distortion (`OneUiGlassDistortionView`), fluid wave progress bar (`OneUiWaveBarView`), and swipe locking (`OneUiSwipeLockView`).
- **Native YouTube Music streaming**: Direct HTTP/2 InnerTube client (`YtmInnerTubeClient.kt`) and stream worker (`YtmStreamWorker.kt`).
- **Offline library & integrated downloads**: Background download service (`PotlyfyDownloadService.kt`) supporting YouTube Music and Spotify track resolution (`SpotifyResolver.kt`).
- **Library management**: Album and artist views, cover picker with deduplication, duplicate track detection, pill fast-scroller, and persistent local storage via AsyncStorage.
- **Multi-language & Dark Frosted UI**: Defaults to English with instant in-app switching to Português (Brasil) under **Settings → Language**, designed around a Dark Frosted ambient lighting aesthetic.
- **In-app GitHub updater**: Automatically selects the correct APK (`arm64` or `32bit`) from `Potoly/potlyfy` Releases.

## Screenshots

> Real device screenshots can be placed in `docs/screenshots/` and embedded here when capturing from a connected Android device.

## Installation

1. Download the APK matching your device architecture from [Releases](https://github.com/Potoly/potlyfy/releases/latest).
2. Open the downloaded `.apk` file on your Android device.
3. Allow installation from unknown sources when prompted and confirm.

## Building from Source

### Prerequisites

- **Node.js** 20+ and **npm**
- **JDK** 17
- **Android SDK** (API 35 / build-tools; `minSdkVersion 24`, `targetSdkVersion 35`, `compileSdkVersion 37` configured in `app.json`)
- **Android NDK** (for React Native / Hermes native compilation)

### Build Steps

```bash
# 1. Install dependencies
npm install

# 2. Run in development (Expo dev client)
npx expo run:android

# 3. Build release APKs (arm64-v8a, armeabi-v7a, universal)
cd android
./gradlew assembleRelease
```

On Windows PowerShell:

```powershell
cd android
.\gradlew.bat assembleRelease
```

ABI splits (`arm64-v8a`, `armeabi-v7a`, and `universal`) are enabled in `android/app/build.gradle`. Generated APKs are output under `android/app/build/outputs/apk/release/`.

## Technologies

- **Framework**: React Native `0.88.1`, Expo `~58.0`, TypeScript `~6.0`
- **Native Android**: Kotlin, custom Views, Foreground Service (`FOREGROUND_SERVICE_MEDIA_PLAYBACK`)
- **Audio & UI**: `expo-audio`, `expo-blur`, `expo-linear-gradient`, `react-native-svg`, `lucide-react-native`
- **Storage**: `@react-native-async-storage/async-storage`, `expo-file-system`

## Compatibility

- **OS**: Android 7.0+ (`minSdkVersion 24`, `targetSdkVersion 35`)
- **Architectures**: `arm64-v8a` (64-bit), `armeabi-v7a` (32-bit)
- **Permissions**: Internet, Wake Lock, Foreground Service (media playback), Read Media Audio / External Storage

## License

Licensed under the [MIT License](LICENSE) © 2026 Potoly. Built with [Expo](https://expo.dev) and [React Native](https://reactnative.dev) (MIT).
