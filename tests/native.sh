#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
: "${SDK:?Use the SDK directory described in README.md}"
: "${JSON_JAR:?Path to org.json json-20240303.jar for the JVM test only}"
A="$SDK/android-35/android.jar"
D=$(mktemp -d)
trap 'rm -rf -- "$D"' EXIT
java -jar "$SDK/ecj.jar" -1.8 -proc:none -nowarn -bootclasspath "$A:$SDK/android-15/core-lambda-stubs.jar" -d "$D" Main.java driver/Modes.java LiveService.java PilotAccess.java RideActions.java tests/NativeChecks.java
java -cp "$D:$JSON_JAR:$A" ph.matiwheels.NativeChecks
