#!/usr/bin/env bash
# Builds a signed Lost Corridors APK without Gradle or the Google SDK manager.
# Needs: node/npm, a JDK, and Ubuntu/Debian packages:
#   sudo apt-get install android-sdk-platform-23 aapt dalvik-exchange zipalign apksigner
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
ANDROID_JAR="${ANDROID_JAR:-/usr/lib/android-sdk/platforms/android-23/android.jar}"
OUT="$ROOT/build"
APK="$ROOT/release/LostCorridors.apk"
KEYSTORE="${KEYSTORE:-$ROOT/android/debug.keystore}"

rm -rf "$OUT"; mkdir -p "$OUT/classes" "$OUT/assets" "$ROOT/release"

echo "==> Bundling game (three.js + game code)"
( cd "$ROOT/web" && npm install --no-audit --no-fund --silent && npx esbuild src/main.js --bundle --minify --format=iife --target=es2019 --loader:.ogg=binary --outfile="$OUT/assets/game.js" --log-level=warning )
cp "$ROOT/web/index.html" "$OUT/assets/index.html"

echo "==> Compiling Java"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR" -d "$OUT/classes" \
  $(find "$ROOT/android/src" -name '*.java')

echo "==> Dexing"
dalvik-exchange --dex --min-sdk-version=21 --output="$OUT/classes.dex" "$OUT/classes"

echo "==> Packaging"
aapt package -f -M "$ROOT/android/AndroidManifest.xml" -S "$ROOT/android/res" -A "$OUT/assets" \
  -I "$ANDROID_JAR" -F "$OUT/app.unsigned.apk"
( cd "$OUT" && aapt add app.unsigned.apk classes.dex )
zipalign -f -p 4 "$OUT/app.unsigned.apk" "$OUT/app.aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  echo "==> Creating signing key $KEYSTORE"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass android -keypass android -alias lostcorridors \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Lost Corridors, O=Sand, C=US"
fi
echo "==> Signing"
apksigner sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android --ks-key-alias lostcorridors \
  --out "$APK" "$OUT/app.aligned.apk"
apksigner verify --verbose "$APK" | head -4
ls -lh "$APK"
