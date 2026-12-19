#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${MW_ORIGIN:?Supply the HTTPS origin of your central service}"
D=$(mktemp -d)
trap 'rm -rf -- "$D"' EXIT
cp -r Main.java driver LiveService.java PilotAccess.java RideActions.java assets res build.sh "$D/"
cp -r out/pages/mati "$D/assets/"
cp web/vector-map.js "$D/assets/"
mkdir -p "$D/assets/maplibre-5.24.2"
cp node_modules/maplibre-gl/dist/{maplibre-gl-csp.js,maplibre-gl-csp-worker.js,maplibre-gl.css,LICENSE.txt} "$D/assets/maplibre-5.24.2/"
python3 - "$D" <<'PY'
import json,os,re,sys
from pathlib import Path
origin=os.environ['MW_ORIGIN'].rstrip('/')
if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?',origin):sys.exit('Expected HTTPS origin without path or credentials')
base=Path(sys.argv[1])
mode=os.environ.get("MW_PILOT_ACCESS","private")
if mode not in ("private","app"):sys.exit("Unknown pilot access mode")
if mode=="app":
    if origin!="https://matiwheels-pilot.pages.dev" or os.environ.get("MW_ACCESS_TEAM"):
        sys.exit("App-only login requires the exact production pilot origin and no Access team")
    if not os.environ.get("MW_SIGN_PASSWORD") or not Path(os.environ.get("KEY","")).is_file():
        sys.exit("Provide the existing pilot signing key and its private password")
    # Only the two native pilot endpoints use MatiWheels sign-in directly.
    # Leave the private Access WebView disabled as for non-Access origins.
elif origin.endswith(".pages.dev"):
    team=os.environ.get("MW_ACCESS_TEAM","")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,61}[a-z0-9]",team):sys.exit("Set MW_ACCESS_TEAM to the Cloudflare Zero Trust team slug")
    gate=base/"PilotAccess.java"
    gate.write_text(gate.read_text().replace("https://private-pilot.invalid",origin).replace('String TEAM = "";', 'String TEAM = "'+team+'.cloudflareaccess.com";'))
for p in [base/'Main.java',base/'driver/Main.java']:
    s=p.read_text()
    s,n=re.subn(r'static final String END="[^"]+";',f'static final String END="{origin}/api/pilot";',s)
    assert n==1
    p.write_text(s)
p=base/'build.sh'
release=json.loads(Path('release.json').read_text())
version=release['version'];code=release['androidVersionCode']
if not re.fullmatch(r'\d+\.\d+',version) or not isinstance(code,int) or code<14:sys.exit('Invalid shared release version')
p.write_text(p.read_text().replace('0.14',version).replace('versionCode="14"',f'versionCode="{code}"'))
PY
bash "$D/build.sh"
mkdir -p out/central
cp "$D"/out/*.apk out/central/
