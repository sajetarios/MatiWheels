#!/bin/bash
# Optional, isolated test packages for the local pilot. Never modify the release tree.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SDK:?Set SDK to the absolute SDK directory described in README.md}"
D=$(mktemp -d)
trap 'rm -rf -- "$D"' EXIT
cp -r Main.java driver LiveService.java PilotAccess.java RideActions.java assets res build.sh "$D/"
cp -r out/pages/mati "$D/assets/"
python3 - "$D" <<'PY'
from pathlib import Path
import sys
base=Path(sys.argv[1])
for source in [base/'Main.java',base/'driver/Main.java']:
    text=source.read_text()
    origin='https://matiwheels-pilot.pages.dev/api/pilot'
    assert text.count(origin)==1
    source.write_text(text.replace(origin,'http://127.0.0.1:8765/api/pilot').replace('Test rides only','Local test accounts only'))
script=base/'build.sh'
xml=base/'res/xml'
xml.mkdir(exist_ok=True)
(xml/'local_transport.xml').write_text('''<network-security-config>
 <base-config cleartextTrafficPermitted="false"/>
 <domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>
</network-security-config>''')
script.write_text(script.read_text().replace('ph.matiwheels.pilot.', 'ph.matiwheels.local.')
    .replace('android:label="MatiWheels"','android:label="MatiWheels Local $role"')
    .replace('android:usesCleartextTraffic="false"','android:networkSecurityConfig="@xml/local_transport"'))
PY
KEY="${LOCAL_KEY:-}" bash "$D/build.sh"
mkdir -p out/local
for role in Passenger Driver; do
  cp "$D/out/MatiWheels-$role-v0.14.apk" "out/local/MatiWheels-Local-$role-v0.14.apk"
done
