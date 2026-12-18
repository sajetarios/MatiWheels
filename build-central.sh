#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
: "${MW_ORIGIN:?Supply the HTTPS origin of your central service}"
D=$(mktemp -d)
trap 'rm -rf -- "$D"' EXIT
cp -r Main.java driver LiveService.java RideActions.java assets res build.sh "$D/"
python3 - "$D" <<'PY'
import os,re,sys
from pathlib import Path
origin=os.environ['MW_ORIGIN'].rstrip('/')
if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?',origin):sys.exit('Expected HTTPS origin without path or credentials')
base=Path(sys.argv[1])
for p in [base/'Main.java',base/'driver/Main.java']:
    s=p.read_text()
    s,n=re.subn(r'static final String END="[^"]+";',f'static final String END="{origin}/api/pilot";',s)
    assert n==1
    p.write_text(s)
p=base/'build.sh'
p.write_text(p.read_text().replace('0.14','0.15').replace('versionCode="14"','versionCode="15"'))
PY
bash "$D/build.sh"
mkdir -p out/central
cp "$D"/out/*.apk out/central/
