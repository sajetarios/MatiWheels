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
PUBLIC = Path(__file__).resolve().parent / "fixture"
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
        if url.path == "/api/pilot":
            data = route.request.post_data_json
            requests.append(data)
            if data.get("op") == "selectRoute" and current["state"].get("trip",{}).get("routing"):
                result = copy.deepcopy(current["state"]["trip"]["routing"])
                chosen = result["alternatives"][data["index"]]
                result.update(selectedIndex=data["index"], route=chosen["route"],
                    revision=result["revision"]+"-switch", generatedAt=int(time.time()*1000))
                current["state"]["trip"]["routing"] = result
                return route.fulfill(json={"routing":result})
            return route.fulfill(status=503,json={"error":"Synthetic route unavailable"})
        if url.path == "/api/app":
            data = route.request.post_data_json
            requests.append(data)
            if not current["valid"]:
                return route.fulfill(status=401, json={"error": "Synthetic session expired"})
            op = data.get("op")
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

        for name, state in phases:
            refresh(state)
            stage = state.get("trip", {}).get("s", 0)
            assert page.locator("#app").get_attribute("data-stage") == str(stage)
            assert page.evaluate("driverMapIdentity===document.getElementById('map')")
            for width, height in SIZES:
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("view?.resize()")
                page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1"), (name, width)
                target_is_clear(page, "#go", enabled=stage != 5)
                if 1 <= stage <= 3:
                    target_is_clear(page, "#cancel")
                assert page.locator("#dock > button").count() == 5
                for index in range(5):
                    target_is_clear(page, "#dock > button:nth-child(" + str(index + 1) + ")")
                target_is_clear(page, "#safetyShield")
                target_is_clear(page, ".mw-bell")
                if 2 <= stage <= 4:
                    assert page.locator("#mapStage").get_attribute("data-navigation") == "driver"
                    if width < 600:
                        frame = page.locator("#mapStage").bounding_box()
                        panel = page.locator("#driverPanel").bounding_box()
                        top = page.locator("#driverTop").bounding_box()
                        assert top["y"] + top["height"] <= frame["y"] + 1, (name, width, frame, top)
                        assert frame["y"] <= 72, (name, width, frame)
                        assert frame["y"] + frame["height"] <= panel["y"] + 1, (name, width, frame, panel)
                        assert frame["height"] >= 132, (name, width, frame)
                        assert not page.locator("#driverScroll").is_visible()
                        target_is_clear(page, "#driverGrip")
                        assert page.locator("#driverGrip").inner_text() == "Show trip details"
                        if height >= 800:
                            footer = page.locator(".mw-navfooter")
                            assert footer.evaluate("e => e.scrollHeight <= e.clientHeight + 2"), (name, width)
                            target_is_clear(page, ".mw-options > summary")
                    if page.locator(".mw-start").is_visible():
                        target_is_clear(page, ".mw-start", scroll=True)
                    if width < 600:
                        page.locator("#driverGrip").click()
                        page.wait_for_function("document.querySelector('#driverGrip').getAttribute('aria-expanded')==='true'")
                        page.wait_for_function("document.querySelector('#driverGrip').textContent==='Hide trip details'")
                        assert page.locator("#driverScroll").is_visible()
                    target_is_clear(page, "#rideChat", scroll=True)
                    target_is_clear(page, "#startGps", scroll=True)
                    target_is_clear(page, "#go")
                    target_is_clear(page, "#safetyShield")
                    if width < 600:
                        page.locator("#driverGrip").click()
                        assert not page.locator("#driverScroll").is_visible()
                if stage == 0:
                    box = page.locator("#map").bounding_box()
                    assert box and box["height"] >= height * .7, (name, width, box)
                    assert page.locator("#driverStatus").is_visible()
                    if width >= 900 or (width >= 600 and height <= 550):
                        frame = page.locator("#mapStage").bounding_box()
                        panel = page.locator("#driverPanel").bounding_box()
                        assert frame["x"] >= panel["x"] + panel["width"], (name, width, frame, panel)
                        assert frame["height"] >= height - 1, (name, width, frame)
                if stage == 1:
                    assert not page.locator("#map").is_visible()
                if name == "online":
                    assert "Visible until" in page.locator("#driverAvailability").inner_text()
                assert page.locator("#waitControls").count() == int(bool(state.get("online") and not stage)), name
                if os.environ.get("MW_DRIVER_SHOTS") and (width, height) in ((390, 844), (1440, 900)):
                    shots = Path(os.environ["MW_DRIVER_SHOTS"])
                    shots.mkdir(parents=True, exist_ok=True)
                    page.locator("#driverScroll").evaluate("e => e.scrollTo({top:0,behavior:'instant'})")
                    page.screenshot(path=str(shots / (name + "-" + str(width) + ".png")), full_page=True)
            print("PASS", name, "four responsive viewports, actions, dock, SOS, notifications")

        # Unrouted active trip: a single traffic label and compact one-row ride
        # controls must make the map larger without losing setup guidance.
        page.set_viewport_size({"width":390,"height":844})
        refresh({**online,"trip":{**ride,"s":4}})
        page.wait_for_selector(".mw-map-focus-v2[data-mw-routed=false] [data-mw-traffic-glance]")
        assert page.locator(".mw-navhead .mw-traffic-status").is_hidden()
        assert page.locator("[data-mw-traffic-glance]").inner_text() == page.locator(".mw-signal").text_content()
        map_preview=page.locator("#map").bounding_box()
        grip=page.locator("#driverGrip").bounding_box()
        finish=page.locator("#go").bounding_box()
        assert abs(grip["y"]-finish["y"])<5, (grip,finish)
        assert map_preview["height"]>=844*.60, map_preview
        heading=page.locator(".mw-navhead").bounding_box()
        assert heading["y"]>=map_preview["y"]-1 and heading["y"]<map_preview["y"]+28,(heading,map_preview)
        target_is_clear(page,".mw-start")
        target_is_clear(page,".mw-options > summary")
        target_is_clear(page,"#driverGrip")
        target_is_clear(page,"#go")
        page.locator(".mw-options > summary").click()
        page.wait_for_selector(".mw-options-content > .mw-traffic-status")
        assert page.locator(".mw-flow-detail").inner_text().strip()
        page.locator(".mw-options").evaluate("e=>e.open=false")
        page.wait_for_function("document.querySelector('.mw-traffic-status').parentElement.classList.contains('mw-navhead')")
        assert page.locator(".mw-traffic-status").is_hidden()
        before=page.locator("#mapStage").bounding_box()
        page.locator("#driverGrip").click()
        page.wait_for_function("document.querySelector('#driverGrip').textContent==='Hide trip details'")
        target_is_clear(page,"#go")
        target_is_clear(page,"#rideChat",scroll=True)
        target_is_clear(page,"#startGps",scroll=True)
        target_is_clear(page,"#safetyShield")
        after=page.locator("#mapStage").bounding_box()
        assert abs(before["height"]-after["height"])<=2,(before,after)
        page.locator("#driverGrip").click()
        page.wait_for_function("document.querySelector('#driverGrip').textContent==='Show trip details'")
        assert page.locator("#driverScroll").is_hidden()
        print("PASS map-first preview:",map_preview["height"],"px, full traffic message and setup controls retained",flush=True)
        if os.environ.get("MW_DRIVER_SHOTS"):
            page.screenshot(path=str(Path(os.environ["MW_DRIVER_SHOTS"])/"map-first-preview-v3.png"))

        # Routed active-trip regression using the real map renderer, but fully synthetic data.
        page.set_viewport_size({"width": 390, "height": 844})
        points = [[POINT[1], POINT[0]], [126.20755, POINT[0]], [126.20755, 6.9568]]
        def route_body(pts, seconds):
            return {"code": "Ok", "routes": [{"distance": 1600, "duration": seconds,
                "geometry": {"coordinates": pts}, "legs": [{"steps": [
                {"name": "Test Road", "distance": 1600, "duration": seconds,
                 "maneuver": {"type": "depart", "location": pts[0]}},
                {"name": "", "distance": 0, "duration": 0,
                 "maneuver": {"type": "arrive", "location": pts[-1]}}]}]}]}
        first=route_body(points,360)
        second=route_body([points[0],[POINT[1],6.9568],points[-1]],420)
        ts=int(time.time()*1000)
        routing={"status":"ready","tripId":ride["id"],"stage":4,"provider":"tomtom",
                 "trafficAware":True,"trafficSource":"live","trafficOptimized":True,
                 "trafficDelaySeconds":120,"trafficSections":[{"startPointIndex":0,"endPointIndex":1,"magnitudeOfDelay":2}],
                 "trafficUpdatedAt":ts,"generatedAt":ts,"freshUntil":ts+90000,"expiresAt":ts+600000,
                 "revision":"map-focus-fixture","selectedIndex":0,"route":first,
                 "alternatives":[{"index":0,"label":"Test Road","distance":1600,"duration":360,"deltaSeconds":0,"route":first},
                    {"index":1,"label":"Test Bypass","distance":1600,"duration":420,"deltaSeconds":60,"route":second}]}
        refresh({**online, "trip": {**ride, "s": 4, "routing": routing}})
        page.evaluate("view.track({pos:[6.95012,126.21707],accuracy:8,heading:90,speed:6,at:Date.now(),remaining:30000},0)")
        page.wait_for_selector(".mw-map-focus-v2[data-mw-routed=true] [data-mw-traffic-glance]")
        assert not page.locator(".mw-traffic-status").is_visible()
        assert not page.locator(".mw-voice").is_visible()
        assert page.locator(".mw-alt-pill").count() == 2
        assert page.locator("[data-mw-traffic-glance]").inner_text() == page.locator(".mw-signal").text_content()
        # Compare the same routed state against the previous adapter's layout in a single frame.
        comparison=page.evaluate("""() => {
          const guide=document.querySelector('.mw-map-focus-v2'), map=document.querySelector('#map');
          const height=map.getBoundingClientRect().height;
          guide.classList.remove('mw-map-focus-v2');
          const old=map.getBoundingClientRect().height;
          guide.classList.add('mw-map-focus-v2');
          return {height,old};
        }""")
        assert comparison["height"] >= comparison["old"] + 50, comparison
        assert comparison["height"] >= 844 * .64, comparison
        print("PASS routed map height", comparison, flush=True)
        target_is_clear(page,".mw-options > summary")
        target_is_clear(page,"#go")
        page.evaluate("window.mapFocusVoice=document.querySelector('.mw-voice');window.mapFocusTraffic=document.querySelector('.mw-traffic-status')")
        page.locator(".mw-options > summary").click()
        page.wait_for_selector(".mw-options-content > .mw-traffic-status")
        assert page.evaluate("mapFocusVoice===document.querySelector('.mw-voice') && mapFocusTraffic===document.querySelector('.mw-traffic-status')")
        target_is_clear(page, ".mw-traffic-toggle", scroll=True)
        old_toggle=page.locator(".mw-traffic-toggle").get_attribute("aria-pressed")
        page.locator(".mw-traffic-toggle").click()
        assert page.locator(".mw-traffic-toggle").get_attribute("aria-pressed") != old_toggle
        page.locator(".mw-traffic-toggle").click()
        target_is_clear(page,".mw-traffic-legend-btn",scroll=True)
        page.locator(".mw-traffic-legend-btn").click()
        assert page.locator(".mw-traffic-legend-popover").is_visible()
        target_is_clear(page,"[data-mw-close-legend]",scroll=True)
        page.locator("[data-mw-close-legend]").click()
        assert page.locator(".mw-traffic-legend-popover").is_hidden()
        # Original alternative, voice and route refresh elements remain reachable.
        if page.locator(".mw-options").get_attribute("open") is None:
            page.locator(".mw-options > summary").click()
        page.wait_for_selector(".mw-options-content > .mw-voice")
        target_is_clear(page,".mw-voice",scroll=True)
        target_is_clear(page,".mw-alt-pill:nth-child(2)",scroll=True)
        select_before=sum(r.get("op")=="selectRoute" for r in requests)
        page.locator(".mw-alt-pill:nth-child(2)").click()
        page.wait_for_function("document.querySelectorAll('.mw-alt-pill')[1]?.getAttribute('aria-pressed')==='true'")
        assert sum(r.get("op")=="selectRoute" for r in requests)==select_before+1
        page.locator(".mw-options").evaluate("e=>e.open=false")
        page.wait_for_function("document.querySelector('.mw-voice').parentElement.classList.contains('mw-navfooter')")
        assert page.locator(".mw-traffic-status").is_hidden()
        assert page.locator(".mw-voice").is_hidden()
        print("PASS map-first routed trip: map height",comparison["height"],"vs",comparison["old"],"px; original traffic, voice, alternatives retained")
        if os.environ.get("MW_DRIVER_SHOTS"):
            page.screenshot(path=str(Path(os.environ["MW_DRIVER_SHOTS"])/"map-first-routed.png"))

        # The expanded panel must keep emergency and primary actions accessible.
        for width, height in ((390, 844), (320, 568)):
            page.set_viewport_size({"width": width, "height": height})
            refresh({**online, "trip": {**ride, "s": 2}})
            map_before = page.locator("#mapStage").bounding_box()
            page.locator("#driverGrip").click()
            target_is_clear(page, "#safetyShield")
            target_is_clear(page, "#go")
            target_is_clear(page, "#cancel")
            target_is_clear(page, "#rideChat", scroll=True)
            target_is_clear(page, "#startGps", scroll=True)
            panel = page.locator("#driverPanel").bounding_box()
            assert panel["height"] >= height * .55, (width, panel)
            map_after = page.locator("#mapStage").bounding_box()
            assert abs(map_before["height"] - map_after["height"]) <= 2, (map_before, map_after)
            page.wait_for_function("document.querySelector('#driverGrip').textContent==='Hide trip details'")
            page.locator("#driverGrip").press("Escape")
            assert page.locator("#driverGrip").get_attribute("aria-expanded") == "false"
            assert not page.locator("#driverScroll").is_visible()
            refresh(online)
            page.locator("#driverOptions > summary").click()
            target_is_clear(page, "#emailReminderBanner .mwRemPrimary", scroll=True)
            target_is_clear(page, "#driverBalance", scroll=True)
            target_is_clear(page, "#go")
            target_is_clear(page, "#safetyShield")
        print("PASS expanded ride panels and driver options on small phones")

        # Existing fee and grouped-ride gates must remain authoritative after layout.
        refresh({**online, "trip": {**ride, "direct": True, "extra": 25}})
        assert not page.locator("#go").is_visible()
        target_is_clear(page, "#cancel")
        refresh({**online, "trip": {**ride, "s": 2, "groupId": "synthetic-group", "waiting": 1,
                                     "carIndex": 0, "carCount": 2, "discountCents": 0}})
        assert page.locator("#go").is_disabled()
        assert "Waiting for other drivers" in page.locator("#go").inner_text()

        # Menu routes survive polling and maintain their selected tab.
        page.set_viewport_size({"width": 390, "height": 844})
        refresh(online)
        for index, heading in ((1, "Earnings"), (2, "Messages"), (3, "Wallet"), (4, "Profile")):
            page.locator("#dock > button").nth(index).click()
            assert page.locator("#sheet").is_visible()
            assert page.locator("#heading").inner_text() == heading
            refresh(online)
            assert page.locator("#dock > button").nth(index).get_attribute("aria-current") == "page"
            target_is_clear(page, "#close")
            page.locator("#close").click()
        print("PASS menus and guarded ride actions")

        # Approval loss must restore a scrollable application/renewal surface.
        expired = {**base, "approved": False,
                   "check": {**base["check"], "expires": now - 1}}
        refresh(expired)
        assert not page.locator("#app").is_visible()
        assert page.locator("#pending").is_visible()
        assert not page.locator("#driverTop").is_visible()
        assert page.locator("main").evaluate("e => getComputedStyle(e).position !== 'fixed'")

        # Confirm the actual existing online/offline handlers still issue one request.
        refresh(base)
        start = len(requests)
        page.locator("#go").click()
        page.wait_for_function("t.online && !busy")
        assert sum(r.get("op") == "online" for r in requests[start:]) == 1
        page.locator("#go").click()
        page.wait_for_function("!t.online && !busy")
        assert sum(r.get("op") == "offline" for r in requests[start:]) == 1

        # Session expiry must restore the usable normal sign-in flow.
        current["valid"] = False
        page.evaluate("call('get')")
        page.wait_for_function("!token")
        assert not page.locator("#app").is_visible()
        assert not page.locator("#driverPanel").is_visible()
        assert not page.locator("#driverTop").is_visible()
        assert page.locator("#login").is_visible()
        assert not errors, errors
        print("PASS real online/offline actions, map identity, session-expiry cleanup; no page errors")

        # A failed new stylesheet must leave the established portal usable.
        current.update(valid=True, state=copy.deepcopy(base), failStyle=True)
        page.reload()
        page.locator("#go").wait_for(state="visible")
        assert page.locator("#driverPanel").count() == 0
        assert not page.locator("body").evaluate("e => e.classList.contains('mw-driver-home')")
        target_is_clear(page, "#go", scroll=True)
        assert not errors, errors
        print("PASS stylesheet-failure fallback retains usable driver actions")
    finally:
        context.close()
        browser.close()


with sync_playwright() as playwright:
    run(playwright)
