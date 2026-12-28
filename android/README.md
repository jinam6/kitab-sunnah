# Android wrapper for «كتب السنة»

This folder builds a sideloadable APK around the web app that sits in the parent
directory (this repo root, which is also the GitHub Pages site).

The APK contains no separate UI: `MainActivity` starts a tiny HTTP server on
`127.0.0.1` and serves `assets/www` (a copy of the repo root) so that `fetch()`,
ES modules and the service worker behave exactly as they do on a real origin.
`file:///android_asset` cannot do this.

## Toolchain (verified versions)

| piece | version | where it came from |
| --- | --- | --- |
| JDK | Temurin 17.0.21.1+2 (portable tarball, no root) | `https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse` |
| build-tools | 34 (zip unpacks to `android-14/`) | `https://dl.google.com/android/repository/build-tools_r34-linux.zip` |
| android.jar | platform 34 | `https://dl.google.com/android/repository/platform-34-ext7_r03.zip` |

Expected layout (this is what `ANDROID_SDK` points at):

```
/workspace/android-sdk/
  jdk/bin/{java,javac,keytool}
  build-tools/{aapt2,d8,zipalign,apksigner}
  platform/android.jar
```

If the box was rebuilt those are gone; download and unpack the three archives
above into that layout (about 500 MB, needs no root).

## Build

```sh
sh android/build_apk.sh
```

The script compiles the resources with `aapt2`, links the manifest with the
whole web app as assets, compiles the Java with `javac` (`-encoding UTF-8` —
the sources contain Arabic string literals), dexes with `d8`, zipaligns, creates
the committed `android/debug.keystore` (it only generates a key if that file is
missing), and signs with `apksigner`
(v2 + v3; v1 is off, which is fine for minSdk 24).

Output: `android/kitab-sunnah.apk` (~136 MB, 33 entries, ~155 MB uncompressed).

Verify what you built:

```sh
BT=/workspace/android-sdk/build-tools
$BT/aapt2 dump badging android/kitab-sunnah.apk | grep -E 'package|uses-permission|application-label'
$BT/apksigner verify --verbose android/kitab-sunnah.apk
unzip -l android/kitab-sunnah.apk | grep -E 'classes.dex|assets/www/index.html'
```

## Things that will bite you

- **The manifest must declare `android.permission.INTERNET`.** Binding even a
  loopback `ServerSocket` throws `SecurityException` without it. That was the
  v1.0 crash: the app opened on a screen saying the internal server failed.
- Bump `android:versionCode` for every APK you hand out, otherwise Android
  refuses to install it over the previous copy.
- `usesCleartextTraffic="true"` is required (targetSdk 34) because the WebView
  talks plain HTTP to 127.0.0.1.
- `largeHeap="true"` is set: the 60 MB database and the 63 MB voice model are
  both decompressed inside the WebView.
- **`debug.keystore` is committed in this folder and must be reused.** It is the
  key that signed the APK already on the user's phone (cert SHA-256
  `76:50:4C:EA:65:95:E6:A4:94:66:82:85:E8:6F:97:8B:4F:91:51:95:59:61:5A:3F:DE:22:45:43:DB:88:1C:2A`).
  `build_apk.sh` signs with it whenever it is present. If a different key signs
  a new APK, Android refuses to install it over the copy already on the phone
  ("app not installed") with no explanation, and the fix is to restore this
  file, not to ask the user to reinstall. A debug key is not a secret.
- Never commit the APK, `build/` or `res/`; `.gitignore` here covers them.
- The wrapper is **not** device-tested in this environment (no emulator, no
  adb). Structural checks pass; the first real run happens on a phone.
