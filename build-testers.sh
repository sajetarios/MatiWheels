#!/bin/bash
# Keep the original pilot and the private v0.16 app family separate.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cp -r Main.java driver LiveService.java android/testers/PilotAccess.java RideActions.java assets res build.sh "$tmp/"
python3 - "$tmp" <<'PY'
import re,sys
from pathlib import Path
base=Path(sys.argv[1])
for path in [base/'Main.java',base/'driver/Main.java']:
    source,n=re.subn(r'static final String END="[^"]+";', 'static final String END="https://matiwheels-pilot.pages.dev/api/pilot";',path.read_text())
    assert n==1
    path.write_text(source)
script=base/'build.sh'
script.write_text(script.read_text().replace('ph.matiwheels.pilot.', 'ph.matiwheels.privatepilot.')
    .replace('0.14','0.17').replace('versionCode="14"','versionCode="17"'))
PY
if [[ -n "${KEY:-}" && ! -f "$KEY" ]]; then echo "Missing signing file" >&2; exit 1; fi
bash "$tmp/build.sh"
dest=out/testers-check
if [[ -n "${KEY:-}" ]]; then dest=out/testers; fi
mkdir -p "$dest"
for role in Passenger Driver; do
  apk="$tmp/out/MatiWheels-$role-v0.17.apk"
  if [[ -n "${KEY:-}" ]]; then
    cert=$("${SDK:-/tmp/sdk}/android-15/apksigner" verify --print-certs "$apk" | awk '/Signer #1 certificate SHA-256 digest:/ {print $NF}')
    [[ "$cert" == "4fa9b4b13c218a3e87a34cf1e55dc8090569d0b39b4bf7f781118df5a8041381" ]] || { echo "Wrong v0.16 certificate" >&2; exit 1; }
  fi
  cp "$apk" "$dest/MatiWheels-Pilot-$role-v0.17.apk"
done
