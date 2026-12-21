"""Package public assets with the verified signed APK supplied separately."""
from pathlib import Path
from hashlib import sha256
from sys import argv
from zipfile import ZipFile, ZIP_DEFLATED

root=Path(__file__).resolve().parents[1]
apk=Path(argv[1]).read_bytes()
expected='6e02680c38c0a72b186ed4de722e665a6150e14246e40bea70beae83a88cb5ce'
if sha256(apk).hexdigest()!=expected:
    raise SystemExit("Expected the verified signed v0.58 release")
with ZipFile(argv[2],"w",ZIP_DEFLATED) as z:
    for name in ["index.html","privacy/index.html","getting-around-mati-city/index.html","mati-city-pedicab/index.html","404.html","_redirects","_headers","favicon.svg","site.js","styles.css","sitemap.xml","robots.txt","assets/car.webp","assets/pedicab.webp","assets/motorcycle.svg","assets/app-icon.png"]:
        z.write(root/name,name)
    z.writestr('downloads/MatiWheels-v0.58.apk',apk)
