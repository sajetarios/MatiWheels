from pathlib import Path
import shutil,re
here=Path(__file__).resolve().parent
fixture=here/'fixture'
if fixture.exists(): shutil.rmtree(fixture)
shutil.copytree(here.parent/'out'/'official',fixture)
static=fixture/'driver'/'__compact-trip-v1'
static.mkdir(parents=True,exist_ok=True)
for name in ('compact.css','compact.js'): shutil.copy2(here/name,static/name)
html=fixture/'driver'/'index.html'
s=html.read_text()
s,n=re.subn(r'(<link rel="stylesheet" href="[^"]*/driver-home\.css">)',r'\1<link rel="stylesheet" href="/driver/__compact-trip-v1/compact.css">',s)
assert n==1, 'Driver stylesheet anchor missing'
s,n=re.subn(r'(<script src="[^"]*/driver-home\.js"></script>)',r'\1<script defer src="/driver/__compact-trip-v1/compact.js"></script>',s)
assert n==1, 'Driver script anchor missing'
html.write_text(s)
