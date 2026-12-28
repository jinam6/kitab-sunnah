#!/bin/sh
# Build a signed debug APK for the bundled web app, without Gradle.
# Run from anywhere:  sh android/build_apk.sh
# Toolchain: see android/README.md (ANDROID_SDK defaults to /workspace/android-sdk).
set -e
SRC=$(cd "$(dirname "$0")" && pwd)
WWW=$(cd "$SRC/.." && pwd)
SDK=${ANDROID_SDK:-/workspace/android-sdk}
BT=$SDK/build-tools
JAR=$SDK/platform/android.jar
JAVAC=$SDK/jdk/bin/javac
KEYTOOL=$SDK/jdk/bin/keytool
OUT=${OUT_DIR:-/tmp/kitab-apk-build}

rm -rf "$OUT"
mkdir -p "$OUT/res/compiled" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/assets/www"

# app icon, taken from the web app icons
for d in mipmap-hdpi mipmap-xhdpi mipmap-xxhdpi; do
  mkdir -p "$SRC/res/$d"
  cp "$WWW/icons/icon-192.png" "$SRC/res/$d/ic_launcher.png"
done

# the whole web build goes inside the APK (minus the wrapper itself and git)
cp -a "$WWW"/. "$OUT/assets/www"/
rm -rf "$OUT/assets/www/android" "$OUT/assets/www/.git" "$OUT/assets/www/.nojekyll"

echo "== aapt2 compile =="
"$BT/aapt2" compile --dir "$SRC/res" -o "$OUT/res/compiled/"

echo "== aapt2 link (assets + manifest) =="
"$BT/aapt2" link -o "$OUT/base.apk" \
  -I "$JAR" \
  --manifest "$SRC/AndroidManifest.xml" \
  -A "$OUT/assets" \
  --java "$OUT/gen" \
  --min-sdk-version 24 --target-sdk-version 34 \
  "$OUT"/res/compiled/*.flat

echo "== javac =="
find "$SRC/src" "$OUT/gen" -name '*.java' > "$OUT/sources.txt"
"$JAVAC" -nowarn -encoding UTF-8 -source 8 -target 8 -bootclasspath "$JAR" -classpath "$JAR" \
  -d "$OUT/classes" @"$OUT/sources.txt" 2>&1 | grep -v 'bootstrap class path' || true

echo "== d8 =="
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --lib "$JAR" --min-api 24 --output "$OUT/dex" @"$OUT/classes.txt"

echo "== add classes.dex =="
(cd "$OUT/dex" && zip -q "$OUT/base.apk" classes.dex)

echo "== zipalign =="
"$BT/zipalign" -f 4 "$OUT/base.apk" "$OUT/unsigned.apk"

echo "== debug keystore =="
if [ ! -f "$SRC/debug.keystore" ]; then
  "$KEYTOOL" -genkeypair -keystore "$SRC/debug.keystore" -storepass android -keypass android \
    -alias androiddebugkey -dname "CN=Android Debug,O=Android,C=US" -keyalg RSA -keysize 2048 -validity 10000
fi

echo "== sign =="
"$BT/apksigner" sign --ks "$SRC/debug.keystore" --ks-pass pass:android --key-pass pass:android \
  --v1-signing-enabled true --v2-signing-enabled true \
  --out "$SRC/kitab-sunnah.apk" "$OUT/unsigned.apk"

echo "== verify =="
"$BT/apksigner" verify --print-certs "$SRC/kitab-sunnah.apk" | head -3
"$BT/aapt2" dump badging "$SRC/kitab-sunnah.apk" | grep -E '^package|uses-permission'
ls -l "$SRC/kitab-sunnah.apk"
