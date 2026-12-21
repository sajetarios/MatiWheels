#!/usr/bin/env bash
# Disposable GitHub-hosted Linux runner only. No deployment secrets or live data.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
umask 077
work=$(mktemp -d)
export SDK="$work/sdk" ANDROID_AVD_HOME="$work/avd"
mkdir -p "$SDK" "$ANDROID_AVD_HOME"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
image="system-images;android-30;default;x86_64"
sdkmanager 'build-tools;35.0.0' 'platforms;android-35' 'build-tools;35.0.1' emulator "$image" >/dev/null
# Also compile the unified Firebase build. The legacy emulator build alone
# does not include the messaging service. No production keys on this runner.
curl --retry 3 --max-time 150 -fsSL https://services.gradle.org/distributions/gradle-8.11.1-bin.zip -o "$work/gradle.zip"
echo "f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6  $work/gradle.zip" | sha256sum -c -
unzip -q "$work/gradle.zip" -d "$work"
export JAVA_HOME="${JAVA_HOME_21_X64:?JDK 21 required}"
"$JAVA_HOME/bin/javac" -d "$work" android/src/main/java/ph/matiwheels/UpdatePolicy.java tests/UpdatePolicyTest.java
"$JAVA_HOME/bin/java" -cp "$work" ph.matiwheels.UpdatePolicyTest
"$JAVA_HOME/bin/javac" -d "$work" android/src/main/java/ph/matiwheels/WebAuthnCodec.java tests/WebAuthnCodecTest.java
"$JAVA_HOME/bin/java" -cp "$work" ph.matiwheels.WebAuthnCodecTest
gradle="$work/gradle-8.11.1/bin/gradle"
export MW_GOOGLE_SERVICES_JSON="$work/google-services.json"
cat > "$MW_GOOGLE_SERVICES_JSON" <<'JSON'
{"project_info":{"project_id":"wrong-project","project_number":"1022967108508"},"client":[{"client_info":{"mobilesdk_app_id":"1:1022967108508:android:33f228f5f7feb95db3ee59","android_client_info":{"package_name":"ph.matiwheels.pilot.passenger"}},"api_key":[{"current_key":"FAKE_CLIENT_KEY"}]}]}
JSON
sed -i "s/FAKE_CLIENT_KEY/AIza$(printf %035d 0)/" "$MW_GOOGLE_SERVICES_JSON"
if "$gradle" -p android --no-daemon help >"$work/invalid-config.log" 2>&1; then
    echo 'Wrong Firebase project accepted' >&2
    exit 1
fi
grep -F 'Firebase client configuration does not match' "$work/invalid-config.log" || { tail -40 "$work/invalid-config.log"; exit 1; }
sed -i 's/wrong-project/matiwheels-5740b/' "$MW_GOOGLE_SERVICES_JSON"
MW_DEVICE_TEST=true "$gradle" -p android --no-daemon assembleDebug
for main in Main OtherMain; do
    grep -F 'END=BuildConfig.PILOT_API' "android/build/generated/unified/$main.java"
done
for access in PilotAccess OtherPilotAccess; do
    grep -F "__Host-mw_device_test=" "android/build/generated/unified/$access.java"
    grep -F "BuildConfig.ACCESS_ORIGIN" "android/build/generated/unified/$access.java"
done
unset MW_GOOGLE_SERVICES_JSON
MW_CAPTURE_DISPLAY=1 python tests/alert-browser.py
ln -s "$ANDROID_HOME/platforms/android-35" "$SDK/android-35"
ln -s "$ANDROID_HOME/build-tools/35.0.1" "$SDK/android-15"
echo 'Fetching pinned Eclipse ECJ 3.39.0 from Maven Central for the Android emulator test'
# Retry transient responses such as 429 at a calmer interval. curl honors a
# server Retry-After header; the outer deadline also bounds long server delays.
timeout 180 curl -fsSL --connect-timeout 15 --max-time 45 \
  --retry 6 --retry-delay 15 --retry-max-time 120 \
  https://repo.maven.apache.org/maven2/org/eclipse/jdt/ecj/3.39.0/ecj-3.39.0.jar -o "$SDK/ecj.jar"
echo "01f5a92ac19bb2b3bf85e295a68f2c73c264369109158b566ce9b490af982948  $SDK/ecj.jar" | sha256sum -c -
# Compile clean release inputs separately from the instrumented test builds.
# Only unsigned packages leave this runner. The signing key stays private.
export MW_UNSIGNED_DIR="$PWD/out/unsigned"
mkdir -p "$MW_UNSIGNED_DIR"
export MW_BUILD_CHECK_PASS="$(openssl rand -hex 24)"
keytool -genkeypair -alias buildcheck -keyalg RSA -keysize 2048 -validity 2 \
  -keystore "$work/buildcheck.p12" -storepass:env MW_BUILD_CHECK_PASS \
  -dname 'CN=Disposable build verification'
MW_SIGN_PASSWORD="$MW_BUILD_CHECK_PASS" KEY="$work/buildcheck.p12" \
  MW_PILOT_ACCESS=app MW_ORIGIN=https://matiwheels-pilot.pages.dev bash build-central.sh
unset MW_UNSIGNED_DIR MW_BUILD_CHECK_PASS
rm -rf out/central
echo no | avdmanager create avd -n MatiCross -k "$image" >/dev/null
if [[ ! -w /dev/kvm ]]; then sudo chown "$USER" /dev/kvm; fi
adb start-server
emulator -avd MatiCross -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -no-metrics >"$work/emulator.log" 2>&1 &
emu=$!
cleanup() {
  kill "$emu" 2>/dev/null || true
  if [[ -n ${srv:-} ]]; then kill -- -"$srv" 2>/dev/null || true; fi
  # Let the emulator finish writing its AVD before removing this job's workspace.
  for attempt in {1..30}; do
    kill -0 "$emu" 2>/dev/null || break
    sleep 1
  done
  if kill -0 "$emu" 2>/dev/null; then kill -KILL "$emu" 2>/dev/null || true; fi
  wait "$emu" 2>/dev/null || true
  rm -rf -- "$work"
}
trap cleanup EXIT
cp -r tests web cloud wrangler.jsonc build.sh *.java driver assets res out "$work/"
ln -s "$PWD/node_modules" "$work/node_modules"
cd "$work"
for key in MW_PEPPER MW_ADMIN_KEY MW_MEDIA; do
  value=$(openssl rand -hex 32)
  echo "::add-mask::$value"
  printf '%s=%s\n' "$key" "$value" >>.dev.vars
done
set -a
source .dev.vars
set +a
node_modules/.bin/wrangler d1 migrations apply DB --local
setsid node_modules/.bin/wrangler pages dev out/pages --port 8765 --ip 127.0.0.1 >server.log 2>&1 &
srv=$!
timeout 180 adb wait-for-device
for i in {1..120}; do
  if [[ $(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r') == 1 ]] &&
    adb shell service check input | grep -q ': found' &&
    adb shell pm path android | grep -q '^package:' &&
    curl -fsS http://127.0.0.1:8765/join/ >/dev/null; then
    python -u tests/cross.py
    exit 0
  fi
  sleep 2
done
echo 'Emulator or isolated Pages runtime failed to start' >&2
exit 1
