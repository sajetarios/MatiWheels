"""Package the site. A release requires a reviewed android-release.json pin."""
from pathlib import Path
from hashlib import sha256
from sys import argv
from zipfile import ZipFile, ZIP_DEFLATED
import re, json, subprocess

root=Path(__file__).resolve().parents[1]
pin=root/'android-release.json'
html=(root/'index.html').read_text()
if len(argv)!=2+int(pin.exists()):
    raise SystemExit("Use package.py site.zip or, with reviewed pin, package.py signed.apk site.zip")
if pin.exists():
    meta=json.loads(pin.read_text())
    version=meta['version']
    code=meta['code']
    apk=Path(argv[1]).read_bytes()
    if (not re.fullmatch(r'\d+\.\d+',version) or type(code)!=int or code<59
        or meta['sha256']!=sha256(apk).hexdigest() or len(apk)!=meta['size']
        or len(apk)>32*1024*1024):
        raise SystemExit('Release metadata mismatch')
    report=subprocess.check_output(['apksigner','verify','--print-certs',argv[1]],text=True)
    if re.findall(r'Signer #\d+ certificate SHA-256 digest: (\w+)', report)!=['7bf4e47be0ddb56856b6c011993fa957e2d8ebc599369255692c6538bcb32603']:
        raise SystemExit('Unexpected Android signer')
    info=subprocess.check_output(['aapt','dump','badging',argv[1]],text=True)
    if not info.startswith(f"package: name='ph.matiwheels.pilot.passenger' versionCode='{code}' versionName='{version}'") or 'application-debuggable' in info:
        raise SystemExit('Incompatible Android package')
    with ZipFile(argv[1]) as package:
        content=b''.join(package.read(f) for f in package.namelist() if f.endswith('.dex') or f.startswith('assets/'))
        if b'https://app.matiwheels.com/api/app' not in content or any(v in content for v in (b'.pages.dev',b'/api/pilot',b'private-pilot.invalid')):
            raise SystemExit('Unexpected Android endpoint')
    html=html.replace('href="#install" data-android','href="/downloads/MatiWheels.apk" download="MatiWheels.apk" data-android').replace('Android status','Download APK').replace('Android availability','Download Android APK').replace('Android download paused pending verification.',f'Android v{version} · Passenger and driver')
    html=re.sub('<span id="android-status">[^<]+</span>','<a href="/downloads/MatiWheels.apk" download>Download the official APK</a> and confirm installation in Android.',html)
    if html.count('download="MatiWheels.apk"')<2 or 'download is paused' in html:
        raise SystemExit('Download links missing')
with ZipFile(argv[-1],"w",ZIP_DEFLATED) as z:
    for name in ["_worker.js","sleeping-dinosaur-mati/index.html","mati-baywalk/index.html","subangan-museum/index.html","pujada-island/index.html","waniban-island/index.html","_routes.json","mati-city-fare-calculator/index.html","mati-to-dahican-beach/index.html","mati-city-car-motorcycle/index.html","privacy/index.html","terms/index.html","support/index.html","delete-account/index.html","getting-around-mati-city/index.html","mati-city-pedicab/index.html","404.html","_redirects","_headers","favicon.svg","site.js","styles.css","dahican.css","assets/rizal-street.webp","assets/macapagal-view.webp","assets/mati-baywalk.webp","assets/sleeping-dinosaur.webp","assets/dahican-mati.jpg","sitemap.xml","robots.txt","assets/mw-sedan.webp","assets/mw-red-bao.webp","assets/mw-raider.webp","assets/fortuner.webp","assets/baobao.webp","assets/nmax.webp","assets/central.jpg","assets/airport.jpg","assets/pujada.jpg","assets/davor.jpg","assets/waniban.jpg","assets/car.webp","assets/pedicab.webp","assets/motorcycle.svg","assets/app-icon.png"]:
        z.write(root/name,name)
    z.writestr('index.html',html)
    if pin.exists():
        z.writestr('downloads/MatiWheels.apk',apk)
        z.writestr('downloads/android.json',json.dumps({k:meta[k] for k in ('code','version','size','sha256')}))
