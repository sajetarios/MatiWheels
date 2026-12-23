#!/usr/bin/env bash
# Run with a stopped, synthetic local Wrangler database only.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
w=node_modules/.bin/wrangler
"$w" d1 export DB --local --output "$scratch/backup.sql"
"$w" d1 execute DB --local --persist-to "$scratch/restored" --file "$scratch/backup.sql" --yes >/dev/null
for run in before after; do
  extra=()
  if [[ "$run" == after ]]; then extra=(--persist-to "$scratch/restored"); fi
  "$w" d1 execute DB --local "${extra[@]}" --file cloud/reconcile.sql --json > "$scratch/$run.json"
done
python3 - "$scratch" <<'PY'
import sys,json
from pathlib import Path
def read(name):
    return [r['results'] for r in json.loads((Path(sys.argv[1])/name).read_text())]
a,b=read('before.json'),read('after.json')
assert a==b and not b[0] and len(b)==17
assert sum(r['accounts'] for r in b[1])>=2 and b[3][0]['wallet_entries']>0
assert all(list(r[0].values())==[0] for r in b[4:9])
assert all(list(r[0].values())==[0] for r in b[13:15])
assert b[16]==[{'incorrect_group_credits': 0}]
print('Synthetic restore and reconciliation passed')
PY
