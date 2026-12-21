#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set Android SDK root}" "${KEY:?Use the approved PKCS12 file}" "${MW_SIGN_PASSWORD:?Use a protected secret}" "${MW_SIGN_ALIAS:?Use the approved release alias}"
expected=7bf4e47be0ddb56856b6c011993fa957e2d8ebc599369255692c6538bcb32603
actual=$(keytool -exportcert -keystore "$KEY" -alias "$MW_SIGN_ALIAS" -storepass:env MW_SIGN_PASSWORD |sha256sum|cut -d' ' -f1)
test "$actual" = "$expected" || { echo 'MatiWheels release identity mismatch.' >&2; exit 1; }
node cloud/build.js --official
rm -rf out/android-assets
mkdir -p out/android-assets
cp -r out/official/{mati,maplibre-5.24.2,vector-map.js} out/android-assets/
gradle -p android --no-daemon assembleRelease
apk=android/build/outputs/apk/release/MatiWheels-release.apk
signer=$("$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --print-certs "$apk")
grep -Fq "Signer #1 certificate SHA-256 digest: $expected" <<<"$signer"
unzip -p "$apk" 'classes*.dex' 'assets/*' > android/build/verified-content
grep -aFq 'https://app.matiwheels.com/api/app' android/build/verified-content
if grep -aEq 'pages[.]dev|/api/pilot|private-pilot[.]invalid' android/build/verified-content; then
  echo 'Refusing non-production Android content' >&2
  exit 1
fi
rm android/build/verified-content
cp "$apk" "out/MatiWheels-v$(node -p "require('./release.json').version").apk"
