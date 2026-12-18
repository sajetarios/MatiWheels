#!/bin/bash
set -eu
cd "$(dirname "$0")"
SDK=${SDK:-/tmp/sdk}
B="$SDK/android-15"
A="$SDK/android-35/android.jar"
KEY=${KEY:-/tmp/mati-debug.jks}
if [ ! -f "$KEY" ]; then
keytool -genkeypair -alias test -keyalg RSA -keysize 2048 -validity 3650 -keystore "$KEY" -storepass android -keypass android -dname 'CN=MatiWheels Test'
fi
mkdir -p out
for role in Passenger Driver;do
sourcefile=Main.java
if [ "$role" = Driver ];then sourcefile=driver/Main.java;fi
D=$(mktemp -d)
pkg=ph.matiwheels.pilot.${role,,}
perms=''
service=''
if [ "$role" = Driver ];then
perms='<uses-permission android:name="android.permission.FOREGROUND_SERVICE"/><uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION"/><uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>'
service='<service android:name="ph.matiwheels.LiveService" android:exported="false" android:foregroundServiceType="location" android:stopWithTask="true"/>'
fi
cat > "$D/AndroidManifest.xml" <<MAN
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="$pkg" android:versionCode="13" android:versionName="0.13-pilot">
<uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/>
<uses-permission android:name="android.permission.INTERNET"/>
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION"/><uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION"/><uses-feature android:name="android.hardware.location" android:required="false"/>
$perms
<application android:theme="@android:style/Theme.Material.NoActionBar" android:allowBackup="false" android:usesCleartextTraffic="false" android:label="MatiWheels Pilot $role" android:icon="@drawable/icon">
$service
<activity android:name="ph.matiwheels.Main" android:exported="true" android:windowSoftInputMode="adjustResize"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity>
</application></manifest>
MAN
"$B/aapt2" compile --dir res -o "$D/res.zip"
"$B/aapt2" link -A assets -I "$A" --manifest "$D/AndroidManifest.xml" -o "$D/base.apk" "$D/res.zip"
java -jar "$SDK/ecj.jar" -1.8 -proc:none -nowarn -bootclasspath "$A:$B/core-lambda-stubs.jar" -d "$D/classes" "$sourcefile" LiveService.java
"$B/d8" --min-api 26 --lib "$A" --output "$D" "$D"/classes/ph/matiwheels/*.class
(cd "$D";zip -q base.apk classes.dex)
"$B/zipalign" -f 4 "$D/base.apk" "$D/aligned.apk"
F="out/MatiWheels-$role-v0.13.apk"
"$B/apksigner" sign --ks "$KEY" --ks-pass pass:android --out "$F" "$D/aligned.apk"
"$B/apksigner" verify --verbose "$F" |head -5
"$B/aapt" dump badging "$F"|grep -E 'package:|launchable-activity'
done
