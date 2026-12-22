"""GPS-first driver availability against the built official portal.

All locations/accounts/responses are synthetic. External requests are aborted.
Run after cloud/build.js --official, with MW_CHROME when needed.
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
ORIGIN = "https://driver-location.example.test"
GPS = [6.9568, 126.20755]
BAYWALK = [6.95012, 126.21707]


def exercise(playwright):
    binary = os.environ.get("MW_CHROME")
    browser = playwright.chromium.launch(**({"executable_path": binary} if binary else {}))
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    now = int(time.time() * 1000)
    base = {"role": "driver", "name": "Synthetic GPS tester", "approved": True,
            "register": False, "history": [], "alertsAvailable": False,
            "vehicle": 0, "online": False, "balance": 5000, "currentRate": 12,
            # A previous shift is deliberately not the current location.
            "matchingPoint": BAYWALK, "matchingSource": "manual", "matchingReady": False,
            "matchingAt": now - 7200000, "availableUntil": 0,
            "check": {"state": "approved", "expires": now + 86400000,
                      "vehicle": {"make": "Synthetic", "model": "Test car",
                                  "number": "GPS-TEST", "color": "Blue", "seats": 6}}}
    current = {"state": copy.deepcopy(base), "valid": True}
    requests, errors, dialogs = [], [], []

    def route_request(route):
        url = urlsplit(route.request.url)
        if not route.request.url.startswith(ORIGIN + "/"):
            return route.abort()
        if url.path == "/api/locations":
            return route.fulfill(json={"overrides": [{"id": 0, "name": "Baywalk updated landmark",
                                                       "lat": BAYWALK[0], "lon": BAYWALK[1]}]})
        if url.path in ("/api/app", "/api/pilot"):
            body = route.request.post_data_json
            requests.append(body)
            if not current["valid"]:
                return route.fulfill(status=401, json={"error": "Synthetic session ended"})
            op = body.get("op")
            if op == "nearby":
                return route.fulfill(json={"drivers": [], "radiusKm": 5, "updatedAt": now})
            if op == "alerts":
                return route.fulfill(json={"items": [], "registered": False})
            if op in ("previewMap", "navigationMap", "route"):
                return route.fulfill(status=503, json={"error": "Synthetic map fallback"})
            if op in ("preview", "discover"):
                return route.fulfill(json={"available": None, "choices": []})
            if op == "online":
                fix = body.get("matchingFix")
                point = fix["pos"] if fix else body.get("pin") or (BAYWALK if body.get("zone") == 0 else GPS)
                current["state"].update(online=True, matchingPoint=point, matchingReady=True,
                                        matchingSource="gps" if fix else "manual",
                                        matchingAt=int(time.time() * 1000),
                                        availableUntil=int(time.time() * 1000) + 3600000)
            if op == "offline":
                current["state"].update(online=False, matchingReady=False, availableUntil=0)
            return route.fulfill(json=current["state"])
        path = url.path + ("index.html" if url.path.endswith("/") else "")
        file = (PUBLIC / path.lstrip("/")).resolve()
        if file.is_relative_to(PUBLIC.resolve()) and file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404, body="")

    context.route("**/*", route_request)
    page = context.new_page()
    page.set_default_timeout(8000)
    page.on("pageerror", lambda error: errors.append(str(error)))

    def confirm(dialog):
        dialogs.append(dialog.message)
        dialog.accept()
    page.on("dialog", confirm)
    page.add_init_script("""(() => {
      const token='mwp.'+'a'.repeat(32);
      sessionStorage.setItem('mwOfficial:driver',token);
      localStorage.setItem('mw.official.remember.driver',token);
      localStorage.setItem('mw.official.lastRole','driver');
      window.gpsMode=localStorage.getItem('fixture.gps.mode')||'ready';
      window.gpsPermission=localStorage.getItem('fixture.gps.permission')||'prompt';
      window.gpsCalls=[]; window.heldGps=null;
      Object.defineProperty(navigator,'permissions',{value:{query:async()=>({state:gpsPermission})}});
      Object.defineProperty(navigator,'geolocation',{value:{
        getCurrentPosition(ok,fail,options){
          gpsCalls.push({mode:gpsMode,options});
          const success=()=>ok({timestamp:Date.now()-(gpsMode==='stale'?120000:0),coords:{
            latitude:gpsMode==='outside'?14.6:6.9568,longitude:gpsMode==='outside'?120.98:126.20755,
            accuracy:gpsMode==='weak'?500:10}});
          if(gpsMode==='deferred'){heldGps=()=>ok({timestamp:Date.now(),coords:{latitude:6.9568,longitude:126.20755,accuracy:10}});return;}
          queueMicrotask(()=>{
            if(gpsMode==='denied')fail({code:1,message:'Synthetic denied'});
            else if(gpsMode==='timeout')fail({code:3,message:'Synthetic timeout'});
            else if(gpsMode==='unavailable')fail({code:2,message:'Synthetic unavailable'});
            else success();
          });
        },watchPosition(){return 1;},clearWatch(){}
      }});
    })()""")

    def load(mode="ready", permission="prompt"):
        current.update(state=copy.deepcopy(base), valid=True)
        requests.clear()
        dialogs.clear()
        if page.url.startswith(ORIGIN):
            page.evaluate("""([mode,permission]) => {
              localStorage.setItem('fixture.gps.mode',mode);
              localStorage.setItem('fixture.gps.permission',permission);
            }""", [mode, permission])
        page.goto(ORIGIN + "/driver/")
        page.locator("#driverPanel").wait_for(state="visible")
        page.wait_for_function("!busy")

    def settle():
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        page.wait_for_function("!busy")

    def online_requests():
        return [r for r in requests if r.get("op") == "online"]

    def open_fixed():
        if not page.locator("#driverOptions").evaluate("e=>e.open"):
            page.locator("#driverOptions > summary").click()
        if not page.locator("#driverFixedLocation").evaluate("e=>e.open"):
            page.locator("#driverFixedLocation > summary").click()

    try:
        load()
        assert page.locator("#zone").input_value() == "-1"
        assert page.locator("#manualOnline").is_disabled()
        assert "Baywalk" not in page.locator("#driverLocation").inner_text()
        assert not online_requests()
        assert not [r for r in requests if r.get("op") == "nearby"], "Unconfirmed preset must not center nearby discovery"
        # Location-cache updates must not rename the empty placeholder to index0.
        page.evaluate("applyLocationDelta([{id:0,name:'Baywalk updated landmark',lat:6.95012,lon:126.21707}])")
        assert page.locator("#zone").input_value() == "-1"
        assert "Baywalk" not in page.locator("#zone option:checked").inner_text()
        print("PASS no preselected landmark, previous-point default, or false nearby center")

        page.locator("#go").click()
        page.wait_for_function("t.online && !busy")
        sent = online_requests()
        assert len(sent) == 1 and sent[0]["matchingFix"]["pos"] == GPS, sent
        assert not sent[0].get("fixedShift") and not sent[0].get("pin"), sent
        assert page.evaluate("gpsCalls.some(x=>x.options.maximumAge===0&&x.options.enableHighAccuracy)")
        assert "Visible until" in page.locator("#driverAvailability").inner_text()
        print("PASS default Go online sends one fresh GPS fix and retains one-hour expiry")

        load("ready", "granted")
        page.wait_for_function("document.getElementById('driverUntil').textContent.includes('GPS ready')")
        settle()
        assert not online_requests() and not page.evaluate("t.online")
        nearby = [r for r in requests if r.get("op") == "nearby"]
        assert nearby and all(r["point"] == GPS for r in nearby), nearby
        assert len(page.evaluate("gpsCalls")) == 1, "Preview must not loop on repaint"
        page.evaluate("paint(false)")
        settle()
        assert len(page.evaluate("gpsCalls")) == 1
        print("PASS already-granted permission previews current GPS without going online or repaint loops")

        for mode in ("denied", "timeout", "unavailable", "weak", "stale", "outside"):
            load(mode)
            page.locator("#go").click()
            page.wait_for_function("gpsCalls.length>0 && !matchingStarting && !busy")
            assert not online_requests(), (mode, online_requests())
            assert not page.evaluate("t.online"), mode
            assert page.locator("#go").is_enabled(), mode
            assert len(dialogs) == 1, (mode, dialogs)
            assert "Baywalk" not in page.locator("#driverLocation").inner_text()
            assert "offline" in page.locator("#driverUntil").inner_text().lower()
            assert page.locator("#driverUntil").evaluate("""e=>{
              const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
              return !!h && (h===e || e.contains(h));
            }"""), mode
            assert not page.locator("#driverFixedLocation").evaluate("e=>e.open"), mode
        print("PASS denied/timeout/unavailable/weak/stale/outside GPS never starts a fixed-location shift")

        load("ready")
        open_fixed()
        assert page.locator("#manualOnline").is_disabled()
        page.locator("#zone").select_option("0")
        assert page.locator("#manualOnline").is_enabled()
        # Even an earlier explicit fixed choice cannot silently change primary GPS action.
        page.locator("#go").click()
        page.wait_for_function("t.online && !busy")
        sent = online_requests()
        assert len(sent) == 1 and sent[0].get("matchingFix", {}).get("pos") == GPS, sent
        assert not sent[0].get("fixedShift"), sent
        print("PASS primary Go online remains GPS after a manual choice")

        load("denied")
        open_fixed()
        page.locator("#zone").select_option("0")
        page.locator("#manualOnline").click()
        page.wait_for_function("t.online && !busy")
        sent = online_requests()
        assert len(sent) == 1 and sent[0].get("fixedShift") is True and sent[0].get("zone") == 0, sent
        assert sent[0].get("pin") == BAYWALK, sent
        assert not sent[0].get("matchingFix"), sent
        assert len(dialogs) == 1 and "waiting point" in dialogs[0].lower(), dialogs
        print("PASS fixed-location fallback needs explicit selection and confirmation")

        load("ready")
        open_fixed()
        page.locator("#zone").select_option("1")
        page.locator("#gps").click()
        page.wait_for_function("gpsCalls.length>0")
        assert not online_requests(), "Location preview must not start availability"
        assert page.locator("#zone").input_value() == "-1"
        assert page.locator("#manualOnline").is_disabled()
        print("PASS returning to current location clears the fixed-point selection")

        # A delayed location callback must not start availability after session expiry.
        load("deferred")
        page.locator("#go").click()
        page.wait_for_function("heldGps !== null")
        current["valid"] = False
        page.evaluate("call('get')")
        page.wait_for_function("!token")
        page.evaluate("heldGps()")
        settle()
        assert not online_requests()
        assert page.locator("#login").is_visible()

        load("deferred")
        page.locator("#go").click()
        page.wait_for_function("heldGps !== null")
        open_fixed()
        page.locator("#zone").select_option("0")
        page.evaluate("heldGps()")
        settle()
        assert not online_requests(), "A newer fixed-point choice must cancel pending GPS"
        assert page.locator("#go").is_enabled()

        load("deferred")
        page.locator("#go").click()
        page.wait_for_function("heldGps !== null")
        page.evaluate("""() => {
          Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
          document.dispatchEvent(new Event('visibilitychange'));
          heldGps();
        }""")
        settle()
        assert not online_requests(), "A backgrounded callback must not start availability"

        load("deferred", "granted")
        page.wait_for_function("heldGps !== null")
        open_fixed()
        page.locator("#zone").select_option("0")
        page.evaluate("heldGps()")
        settle()
        assert not online_requests()
        assert page.locator("#zone").input_value() == "0"
        assert page.locator("#manualOnline").is_enabled()
        assert not page.evaluate("t.online")
        assert not errors, errors
        print("PASS stale GPS callbacks after session expiry, manual change and backgrounding are ignored; no page errors")
    finally:
        context.close()
        browser.close()


with sync_playwright() as playwright:
    exercise(playwright)
