"""Driver home and ride-action layout checks against the official build.

All accounts, locations, rides and API responses are synthetic. No live service
is contacted. Run after cloud/build.js --official with MW_CHROME set when needed.
"""
import copy
import json
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "out" / "official"
ORIGIN = "https://driver-layout.example.test"
POINT = [6.95012, 126.21707]
SIZES = ((390, 844), (320, 568), (844, 390), (1440, 900))


def target_is_clear(page, selector, *, enabled=True, scroll=False):
    node = page.locator(selector)
    node.wait_for(state="visible")
    if scroll:
        node.evaluate("e => e.scrollIntoView({block:'center',behavior:'instant'})")
    result = node.evaluate("""e => {
      const r=e.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
      const hit=document.elementFromPoint(x,y);
      return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,
        viewport:innerHeight,clear:!!hit&&(hit===e||e.contains(hit)),
        hit:hit?.id||hit?.className||hit?.tagName};
    }""")
    assert result["width"] >= 40 and result["height"] >= 40, (selector, result)
    assert result["y"] >= -1 and result["bottom"] <= result["viewport"] + 1, (selector, result)
    assert result["clear"], (selector, result)
    if enabled:
        assert node.is_enabled(), selector


def run(playwright):
    binary = os.environ.get("MW_CHROME")
    browser = playwright.chromium.launch(**({"executable_path": binary} if binary else {}))
    context = browser.new_context(viewport={"width": 390, "height": 844},
                                  is_mobile=True, has_touch=True)
    now = int(time.time() * 1000)
    history = [{"id": "synthetic-complete", "ref": "TEST-COMPLETE", "s": 6,
                "a": 0, "b": 1, "v": 0, "n": 2, "fare": 120, "rate": 10,
                "method": "Cash", "updated": now - 60000, "testRide": True}]
    base = {"role": "driver", "name": "Miguel Demo", "approved": True,
            "register": False, "history": history, "alertsAvailable": True,
            "emailStatus": "unverified", "maskedEmail": "mi***@example.test",
            "vehicle": 0, "online": False, "balance": 5000, "currentRate": 12,
            "matchingPoint": POINT, "matchingSource": "manual", "matchingReady": True,
            "matchingAt": now, "matchingAccuracy": 10,
            "check": {"state": "approved", "expires": now + 86400000,
                      "vehicle": {"make": "Toyota", "model": "Avanza", "year": 2024,
                                  "color": "Silver", "number": "TEST-042", "seats": 6}}}
    ride = {"id": "synthetic-ride", "ref": "TEST-RIDE", "s": 1,
            "a": 0, "b": 1, "v": 0, "n": 2, "fare": 100, "rate": 10,
            "minutes": 8, "km": 1.2, "method": "Cash", "updated": now,
            "partner": "Alex Demo", "messages": [], "testRide": False,
            "pickupLabel": "Mati Baywalk", "destLabel": "Public Market",
            "pickupPos": POINT, "destPos": [6.9568, 126.20755]}
    current = {"state": copy.deepcopy(base), "valid": True, "failStyle": False}
    requests, errors = [], []
    rows = [{"ref": "synthetic-vehicle-" + str(v), "vehicle": v,
             "point": POINT, "locationAt": now - 300000, "availableUntil": now + 3600000,
             "stationary": True, "own": v == 0, "status": "available"}
            for v in range(3)]

    def handle(route):
        url = urlsplit(route.request.url)
        if not route.request.url.startswith(ORIGIN + "/"):
            return route.abort()
        if current["failStyle"] and url.path.endswith("/driver-home.css"):
            return route.abort()
        if url.path == "/api/app":
            data = route.request.post_data_json
            requests.append(data)
            if not current["valid"]:
                return route.fulfill(status=401, json={"error": "Synthetic session expired"})
            op = data.get("op")
            if op=="get" and current.pop("drop",False):return route.abort()
            if op == "nearby":
                return route.fulfill(json={"drivers": rows, "radiusKm": 5, "updatedAt": now})
            if op == "alerts":
                return route.fulfill(json={"items": [], "registered": False})
            if op in ("previewMap", "navigationMap", "navigate", "reroute"):
                return route.fulfill(status=503, json={"error": "Synthetic map fallback"})
            if op == "online":
                current["state"].update(online=True, availableUntil=int(time.time() * 1000) + 3600000)
            if op == "offline":
                current["state"].update(online=False, availableUntil=0)
            if op in ("preview", "discover"):
                return route.fulfill(json={"available": None, "choices": []})
            return route.fulfill(json=current["state"])
        path = url.path + ("index.html" if url.path.endswith("/") else "")
        file = (PUBLIC / path.lstrip("/")).resolve()
        if file.is_relative_to(PUBLIC.resolve()) and file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404, body="")

    context.route("**/*", handle)
    page = context.new_page()
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    page.add_init_script("""(() => {
      const token='mwp.'+'a'.repeat(32);
      sessionStorage.setItem('mwOfficial:driver',token);
      localStorage.setItem('mw.official.remember.driver',token);
      localStorage.setItem('mw.official.lastRole','driver');
      Object.defineProperty(navigator,'geolocation',{value:{
        getCurrentPosition(ok){queueMicrotask(()=>ok({timestamp:Date.now(),coords:{
          latitude:6.95012,longitude:126.21707,accuracy:10}}));},
        watchPosition(){return 1;},clearWatch(){}
      }});
    })()""")

    def refresh(state):
        current["state"] = copy.deepcopy(state)
        page.wait_for_function("!busy")
        page.evaluate("call('get')")
        page.wait_for_function("!busy")
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")

    try:
        page.goto(ORIGIN + "/driver/")
        page.locator("#driverPanel").wait_for(state="visible")
        map_identity = page.evaluate("window.driverMapIdentity=document.getElementById('map'); true")
        assert map_identity

        phases = []
        phases.append(("offline", base))
        online = {**base, "online": True, "availableUntil": now + 3600000}
        phases.append(("online", online))
        phases.append(("paused", {**online, "matchingReady": False, "coveragePaused": True}))
        for stage, name in ((1, "offer"), (2, "pickup"), (3, "arrived"), (4, "trip"), (5, "payment")):
            phases.append((name, {**online, "trip": {**ride, "s": stage}}))

        refresh(online)
        page.evaluate("lastAccountRead=Date.now()-60000;document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_function("!busy && Date.now()-lastAccountRead<3000")
        assert page.locator('#alert').get_attribute('data-sync-error') is None
        print('resume passed')
        current['drop']=True
        page.evaluate("call('get')")
        page.wait_for_function("syncFailures===1")
        page.wait_for_function("!busy&&!syncFailures&&!document.querySelector('#alert').dataset.syncError",timeout=3500)
        print('dropped read recovered')
        page.evaluate("""()=>{busy=true;callInFlight={op:'get',started:Date.now()-30000,controller:new AbortController(),done:new Promise(r=>window.releaseRead=r)};window.dispatchEvent(new Event('online'))}""")
        assert page.evaluate("callInFlight.controller.signal.aborted")
        start=len(requests)
        page.evaluate("busy=false;callInFlight=null;releaseRead()")
        page.wait_for_function('!busy')
        assert [r['op'] for r in requests[start:] if r['op']=='get']==['get']
        print('stale read recovered')
        context.set_offline(True)
        page.wait_for_function("document.querySelector('#alert').dataset.syncError==='1'")
        context.set_offline(False)
        page.wait_for_function("!busy&&!document.querySelector('#alert').dataset.syncError")
        assert not errors,errors
        print('offline recovery passed')
    finally: browser.close()
with sync_playwright() as p:run(p)
