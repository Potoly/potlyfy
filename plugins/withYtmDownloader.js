const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withGradleProperties,
  withMainApplication,
  withDangerousMod,
} = require('@expo/config-plugins');

const YOUTUBEDL_VERSION = '0.18.1';

function withYtmDownloader(config) {
  // 1. AndroidManifest: extractNativeLibs=true for yt-dlp/python/ffmpeg extraction on Android 10-15
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:extractNativeLibs'] = 'true';
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });

  // 1b. gradle.properties: enable legacy packaging for yt-dlp/ffmpeg & target arm64-v8a
  config = withGradleProperties(config, (cfg) => {
    const overrides = {
      'expo.useLegacyPackaging': 'true',
      'reactNativeArchitectures': 'arm64-v8a',
      'android.enableMinifyInReleaseBuilds': 'false',
    };
    for (const [key, value] of Object.entries(overrides)) {
      const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });

  // 2. app/build.gradle: add youtubedl-android library + ffmpeg + useLegacyPackaging + arm64-v8a
  config = withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    if (!contents.includes('com.google.android.gms:play-services-auth')) {
      contents = contents.replace('dependencies {', 'dependencies {\n    implementation("com.google.android.gms:play-services-auth:22.0.0")');
    }
    if (!contents.includes('io.github.junkfood02.youtubedl-android:library')) {
      const depsAnchor = 'dependencies {';
      const idx = contents.indexOf(depsAnchor);
      if (idx !== -1) {
        const insert = `\n    implementation("io.github.junkfood02.youtubedl-android:library:${YOUTUBEDL_VERSION}")\n    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:${YOUTUBEDL_VERSION}")\n`;
        contents = contents.slice(0, idx + depsAnchor.length) + insert + contents.slice(idx + depsAnchor.length);
      }
    }

    if (!contents.includes('useLegacyPackaging')) {
      const androidAnchor = 'android {';
      const idx = contents.indexOf(androidAnchor);
      if (idx !== -1) {
        const packagingBlock = `\n    packagingOptions {\n        jniLibs {\n            useLegacyPackaging = true\n        }\n    }\n`;
        contents = contents.slice(0, idx + androidAnchor.length) + packagingBlock + contents.slice(idx + androidAnchor.length);
      }
    }

    if (!contents.includes('buildStagingDirectory')) {
      const androidAnchor = 'android {';
      const idx = contents.indexOf(androidAnchor);
      if (idx !== -1) {
        const stagingBlock = `\n    externalNativeBuild {\n        cmake {\n            buildStagingDirectory = file("C:/Users/roger/.c")\n        }\n    }\n`;
        contents = contents.slice(0, idx + androidAnchor.length) + stagingBlock + contents.slice(idx + androidAnchor.length);
      }
    }

    if (!contents.includes('abiFilters "arm64-v8a"')) {
      const defaultConfigAnchor = 'defaultConfig {';
      const idx = contents.indexOf(defaultConfigAnchor);
      if (idx !== -1) {
        const ndkBlock = `\n        ndk {\n            abiFilters "arm64-v8a"\n        }\n`;
        contents = contents.slice(0, idx + defaultConfigAnchor.length) + ndkBlock + contents.slice(idx + defaultConfigAnchor.length);
      }
    }

    cfg.modResults.contents = contents;
    return cfg;
  });

  // 3. Copy Kotlin native module files into android/app/src/main/java/com/yonsko/ytmmusic
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      const srcDir = path.join(projectRoot, 'plugins', 'native');
      const destDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'oneuimusic',
        'app'
      );
      fs.mkdirSync(destDir, { recursive: true });
      for (const file of fs.readdirSync(srcDir).filter(name => name.endsWith(".kt"))) {
        fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
      }
      return cfg;
    },
  ]);

  // 4. Register YtmDownloaderPackage in MainApplication.kt
  config = withMainApplication(config, (cfg) => {
    let contents = cfg.modResults.contents;
    if (!contents.includes('YtmDownloaderPackage()')) {
      if (contents.includes('PackageList(this).packages.apply {')) {
        contents = contents.replace(
          'PackageList(this).packages.apply {',
          'PackageList(this).packages.apply {\n              add(YtmDownloaderPackage())'
        );
      } else if (contents.includes('PackageList(this).packages')) {
        contents = contents.replace(
          'PackageList(this).packages',
          'PackageList(this).packages.apply { add(YtmDownloaderPackage()) }'
        );
      }
    }
    cfg.modResults.contents = contents;
    return cfg;
  });

  return config;
}

module.exports = withYtmDownloader;
