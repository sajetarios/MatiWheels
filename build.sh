#!/bin/bash
set -euo pipefail
umask 077
TEMP_KEY_DIR=""
D=""
trap 'if [ -n "${D:-}" ]; then rm -rf -- "$D"; fi; if [ -n "$TEMP_KEY_DIR" ]; then rm -rf -- "$TEMP_KEY_DIR"; fi' EXIT
cd "$(dirname "$0")"
SDK=${SDK:-/tmp/sdk}
B="$SDK/android-15"
A="$SDK/android-35/android.jar"
if [ -z "${KEY:-}" ]; then
 TEMP_KEY_DIR=$(mktemp -d)
 KEY="$TEMP_KEY_DIR/test.jks"
 export MW_SIGN_PASSWORD="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
fi
: "${MW_SIGN_PASSWORD:?Set MW_SIGN_PASSWORD privately for the supplied test keystore}"
if [ ! -f "$KEY" ]; then
keytool -genkeypair -alias test -keyalg RSA -keysize 2048 -validity 3650 -keystore "$KEY" -storepass:env MW_SIGN_PASSWORD -keypass:env MW_SIGN_PASSWORD -dname 'CN=MatiWheels Test'
fi
mkdir -p out
for role in Passenger Driver;do
sourcefile=Main.java
alternate=driver/Main.java
if [ "$role" = Driver ];then sourcefile=driver/Main.java;alternate=Main.java;fi
D=$(mktemp -d)
pkg=ph.matiwheels.pilot.${role,,}
# Keep the installed launcher identity, with the other dashboard private.
for source in "$alternate" PilotAccess.java RideActions.java; do
  sed -E 's/\b(Main|PilotAccess|RideActions)\b/Other\1/g' "$source" > "$D/Other${source##*/}"
done
perms='<uses-permission android:name="android.permission.FOREGROUND_SERVICE"/><uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION"/><uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>'
service='<service android:name="ph.matiwheels.LiveService" android:exported="false" android:foregroundServiceType="location" android:stopWithTask="true"/>'
cat > "$D/AndroidManifest.xml" <<MAN
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="$pkg" android:versionCode="14" android:versionName="0.14-pilot">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
<queries><intent><action android:name="android.intent.action.TTS_SERVICE"/></intent></queries>
<uses-permission android:name="android.permission.INTERNET"/>
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/><uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/><uses-feature android:name="android.hardware.location" android:required="false"/>
$perms
<application android:theme="@android:style/Theme.Material.NoActionBar" android:allowBackup="false" android:usesCleartextTraffic="false" android:label="MatiWheels" android:icon="@drawable/icon">
$service
<activity android:name="ph.matiwheels.OtherMain" android:exported="false" android:windowSoftInputMode="adjustResize"/>
<activity android:name="ph.matiwheels.Main" android:exported="true" android:windowSoftInputMode="adjustResize"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>
</application></manifest>
MAN
"$B/aapt2" compile --dir res -o "$D/res.zip"
"$B/aapt2" link -A assets -I "$A" --manifest "$D/AndroidManifest.xml" -o "$D/base.apk" "$D/res.zip"
java -jar "$SDK/ecj.jar" -1.8 -proc:none -nowarn -bootclasspath "$A:$B/core-lambda-stubs.jar" -d "$D/classes" "$sourcefile" "$D"/Other*.java driver/Modes.java LiveService.java PilotAccess.java RideActions.java
"$B/d8" --min-api 26 --lib "$A" --output "$D" "$D"/classes/ph/matiwheels/*.class
(cd "$D";zip -q base.apk classes.dex)
"$B/zipalign" -f 4 "$D/base.apk" "$D/aligned.apk"
F="out/MatiWheels-$role-v0.14.apk"
if [[ -n ${MW_UNSIGNED_DIR:-} ]]; then
  cp "$D/aligned.apk" "$MW_UNSIGNED_DIR/MatiWheels-$role-unsigned.apk"
fi
"$B/apksigner" sign --ks "$KEY" --ks-pass env:MW_SIGN_PASSWORD --out "$F" "$D/aligned.apk"
"$B/apksigner" verify --verbose "$F"
"$B/aapt" dump badging "$F"|grep -E 'package:|launchable-activity'
rm -rf -- "$D"; D=""
done
