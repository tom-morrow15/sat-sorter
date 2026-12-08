# Sat Sorter for Android

The website, the PWA, and the Umbrel image are unchanged. Android is a Capacitor shell around the same Vite build (`dist/`). The WebView loads it from `https://localhost`, which is a secure context, so Web Crypto, IndexedDB, and local storage work the same way they do in the browser.

App id: `com.satsorter.app`. Display name: `Sat Sorter`. Both are set in `capacitor.config.ts`.

## What the app can do

- Paste an nsec, a 12-word seed, or hex. Generate a new key at sign-up. Connect a `bunker://` remote signer.
- Sign in with Amber (NIP-55) when that app is installed. The secret stays in Amber. When Amber asks, allow signing plus NIP-44 and NIP-04 encrypt and decrypt, or every budget save will ask again.
- Browser extensions (NIP-07) do not exist inside the WebView. The sign-in screen says so and hides the extension button.
- The Android back button closes an open dialog, then goes back through the app, then leaves.
- The system bars are inset so content sits clear of the status bar and the gesture bar.
- QR and receipt scanning request the camera permission. The manifest declares `CAMERA`, and the feature is optional so a device without a camera can still install.
- Key backup and budget JSON export open the Android share sheet (Save to Files, Drive, and so on). The website still uses a normal download. File pickers for keys, JSON, CSV, and images use the system picker. `display: none` inputs are restyled only inside the app, because Android will not open a picker for an input that is `display: none`.
- The app shell is inside the APK, so it starts offline. Nostr sync needs a network. The service worker is not registered in the app.
- There is no Umbrel `/maple` proxy in the APK. Cloud Maple and any AI address the phone can reach still work. If a server only answers satsorter.com, Budget Buddy shows an error and the budget itself keeps working.

## Build a debug APK

Requirements: Node 22, JDK 21, Android SDK (compileSdk 35). The debug build signs itself with the Android debug keystore. No release key is required.

```bash
npm ci
npm run android:build
```

That runs `vite build` (the same web output the site deploys), `npx cap sync android`, then `./gradlew assembleDebug`.

The APK is:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

It includes native libraries for `arm64-v8a` (what Zapstore requires), `armeabi-v7a`, `x86`, and `x86_64`. Capacitor itself ships no native code, so `android/app/src/main/jniLibs` holds a tiny unused `libsat_sorter_arch.so` per ABI. The app never loads it. It exists so the package is explicitly installable on those ABIs, including arm64 phones and an x86_64 emulator. `aapt dump badging` lists them on the `native-code` line.

`versionName` is `package.json` `"version"`. `versionCode` is `major * 10000 + minor * 100 + patch`, so `1.1.0` is versionCode `10100`. Set `SAT_SORTER_VERSION_CODE` only when a rebuild must ship a higher code without changing the version. Zapstore rejects an equal or lower code.

GitHub Actions (`.github/workflows/android.yml`) builds this debug APK on pull requests and on `v*` tags and uploads it as the `sat-sorter-debug-apk` artifact.

## Sideload the test APK

The debug APK is for testing. It is not the Zapstore listing. Android will warn that it is from an unknown developer.

On the phone:

1. Copy `app-debug.apk` onto the phone (USB, email, or any file share).
2. Open the file. If Android blocks it, allow installs from that app (Files or Chrome) under Settings, Apps, Special app access, Install unknown apps.
3. Install. The icon is the existing orange bolt.

From a computer with USB debugging on:

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

Uninstalling the debug build later does not remove a release build, because they are signed by different certificates. Do not install the debug build over a future Zapstore install, or the other way around, without uninstalling first. Android refuses the update when the certificate changes.

## Release keystore

The developer creates this on a machine they control. This repo does not contain a keystore, an nsec, or a password. Lose the keystore and you cannot publish an update to the same Zapstore app. Keep at least two offline copies (an encrypted disk and a second place that is not the same disk). Do not email it, do not put it in GitHub, and do not paste it into CI unless you later choose to.

```bash
keytool -genkeypair -v \
  -keystore sat-sorter-release.jks \
  -storetype PKCS12 \
  -alias sat-sorter \
  -keyalg RSA -keysize 4096 -validity 36500 \
  -dname "CN=Sat Sorter, O=Sat Sorter"
```

`36500` days is about 100 years, so the certificate does not expire out from under updates. Use a long passphrase and store it with the keystore. `keytool` asks for the passphrase twice (store and key). You can use the same passphrase for both.

Either export the variables or copy `android/keystore.properties.example` to `android/keystore.properties` (that file is gitignored):

```bash
export SAT_SORTER_KEYSTORE=/absolute/path/to/sat-sorter-release.jks
export SAT_SORTER_KEYSTORE_PASSWORD='your store passphrase'
export SAT_SORTER_KEY_ALIAS=sat-sorter
export SAT_SORTER_KEY_PASSWORD='your key passphrase'
npm run android:release
```

`storeFile` in `keystore.properties` is relative to the `android/` directory, or an absolute path.

The release config signs with APK Signature Scheme v1, v2, and v3. v3 is what makes a later key rotation possible: a rotation lineage proves the new key was authorized by this one. Do not rotate until you have read the current `apksigner` rotation docs and you still have this key. There is no lineage file in the repo yet, because there is nothing to rotate.

Without a keystore, `assembleRelease` writes an unsigned APK that phones will not install. Check a signed file with:

```bash
apksigner verify --verbose android/app/build/outputs/apk/release/app-release.apk
```

You want v1, v2, and v3 all listed as true, and `arm64-v8a` inside the APK.

## Zapstore

`zapstore.yaml` in the repo root is the draft catalog file. It points at this GitHub repository and does not point at a local APK, so the committed file stays free of build paths. `supported_nips` lists `07`, `44`, `46`, and `55` (Amber).

The developer publishes it with their own Nostr key and the release keystore above. From a current `zsp`:

1. Bump `package.json` version if this is a new release. `versionCode` has to be higher than the last one Zapstore accepted.
2. Build the signed release APK with the commands above.
3. Create a GitHub release on `tom-morrow15/sat-sorter` and attach that signed APK. The catalog reads release assets from the repository when `release_source` is not set.
4. In the project directory, run `zsp`. The wizard asks where the APK comes from (the GitHub releases), then asks for the release keystore once and signs a claim that ties the APK certificate to your pubkey. It will not ask you to commit a secret.
5. Run `zsp check` if something looks wrong. Run `zsp publish` to publish the release described in `zapstore.yaml`. `publish` does not take an APK path. It reads `zapstore.yaml`.

The phone checks the APK certificate again before it installs. A debug-signed APK will not match the claim.

## Icons

Launcher and splash images under `android/app/src/main/res` were generated from `public/icons/icon-512.png`. To regenerate them, build a 1024 icon and a 2732 splash (dark `#171412`) into an `assets/` folder as `icon-only.png`, `icon-foreground.png`, `icon-background.png`, and `splash.png`, then run:

```bash
npx @capacitor/assets generate --android --assetPath assets
```

Pass `--android` only. Without that flag the tool also rewrites the website manifest.
