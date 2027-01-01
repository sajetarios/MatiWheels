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
            if op == "rentals":
                return route.fulfill(json={"today": "2099-01-01", "cars": [], "bookings": []})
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
        page.wait_for_function("document.documentElement.dataset.appearance==='light'&&$('mapStage').dataset.navTheme==='day'")
        assert page.locator('#dock').evaluate("e=>getComputedStyle(e).backgroundColor")=="rgb(255, 255, 255)"
        map_identity = page.evaluate("window.driverMapIdentity=document.getElementById('map'); true")
        assert map_identity

        phases = []
        phases.append(("offline", base))
        online = {**base, "online": True, "availableUntil": now + 3600000}
        phases.append(("online", online))
        phases.append(("locating", {**online, "matchingPoint": None, "matchingReady": False}))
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
                if name == "offline": page.evaluate("document.querySelector('main').scrollTop=0")
                target_is_clear(page, "#go", enabled=stage != 5)
                if 1 <= stage <= 3:
                    target_is_clear(page, "#cancel")
                # Rentals remain available while waiting, but never interrupt an active ride.
                expected_keys = ["car", "chart", "chat", "wallet"] + ([] if stage else ["rentals"]) + ["user"]
                assert page.locator("#dock > button").evaluate_all("nodes => nodes.map(n => n.dataset.dockKey)") == expected_keys, (name, width)
                for key in expected_keys:
                    target_is_clear(page, f'#dock > button[data-dock-key="{key}"]')
                target_is_clear(page, "#safetyShield")
                target_is_clear(page, ".mw-bell")
                if name != "offline" and width < 600:
                    header = page.locator("#driverTop").bounding_box()
                    shield = page.locator("#safetyShield").bounding_box()
                    status = page.locator("#driverStatusRow").bounding_box()
                    assert header["y"] + header["height"] <= min(shield["y"], status["y"]) + 1, (name, width, header, shield, status)
                if 2 <= stage <= 4:
                    assert page.locator("#mapStage").get_attribute("data-navigation") == "driver"
                    if width < 600:
                        frame = page.locator("#mapStage").bounding_box()
                        panel = page.locator("#driverPanel").bounding_box()
                        assert frame["y"] >= 110, (name, width, frame)
                        assert frame["y"] + frame["height"] <= panel["y"] + 1, (name, width, frame, panel)
                        assert frame["height"] >= 132, (name, width, frame)
                    if page.locator(".mw-start").is_visible():
                        target_is_clear(page, ".mw-start", scroll=True)
                    target_is_clear(page, "#rideChat", scroll=True)
                    target_is_clear(page, "#startGps", scroll=True)
                    target_is_clear(page, "#go")
                if stage == 0:
                    box = page.locator("#map").bounding_box()
                    assert page.locator("#driverStatus").is_visible()
                    if name == "offline":
                        assert page.locator('#app[data-driver-overview=true]').count()==1
                        assert page.locator('#driverHeroName').inner_text() == "Toyota Avanza"
                        assert page.locator('#driverOverviewStats').is_visible()
                        assert box and box["height"] >= 200 and box["width"] <= width, (name,width,box)
                        frame=page.locator("#mapStage").bounding_box()
                        panel=page.locator("#driverPanel").bounding_box()
                        assert frame["y"] >= panel["y"]+panel["height"]-2 or frame["x"]>=panel["x"]+panel["width"]-2
                    else:
                        assert box and box["height"] >= height * .7, (name, width, box)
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
                    if name=="offline": page.evaluate("document.querySelector('main').scrollTop=0")
                    else: page.locator("#driverScroll").evaluate("e => e.scrollTo({top:0,behavior:'instant'})")
                    page.screenshot(path=str(shots / (name + "-" + str(width) + ".png")), full_page=True)
            print("PASS", name, "four responsive viewports, actions, dock, SOS, notifications")

        # The expanded panel must keep emergency and primary actions accessible.
        for width, height in ((390, 844), (320, 568)):
            page.set_viewport_size({"width": width, "height": height})
            refresh({**online, "trip": {**ride, "s": 2}})
            page.locator("#driverGrip").click()
            target_is_clear(page, "#safetyShield")
            target_is_clear(page, "#go")
            target_is_clear(page, "#cancel")
            target_is_clear(page, "#rideChat", scroll=True)
            target_is_clear(page, "#startGps", scroll=True)
            page.locator("#driverGrip").click()
            assert page.locator("#driverCompact").is_visible()
            target_is_clear(page, "#go")
            target_is_clear(page, "#cancel")
            target_is_clear(page, "#safetyShield")
            if os.environ.get("MW_DRIVER_SHOTS") and width==390:
                page.screenshot(path=str(shots/"active-collapsed-390.png"))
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
        dock = page.locator("#dock")
        dock_geometry = dock.bounding_box()
        assert abs(dock_geometry["y"] + dock_geometry["height"] - 844) < 1
        page.evaluate("window.stableDock = $('dock'); window.stableWallet = $('dock').querySelector('[data-dock-key=wallet]')")
        for key, heading in (("chart", "Earnings"), ("chat", "Messages"), ("wallet", "Wallet"), ("rentals", "Car rentals"), ("user", "Profile")):
            tab_button = page.locator(f'#dock > button[data-dock-key="{key}"]')
            tab_button.click()
            assert page.locator("#sheet").is_visible()
            assert page.locator("#heading").inner_text() == heading
            refresh(online)
            assert tab_button.get_attribute("aria-current") == "page"
            assert page.locator("#dock [aria-current=page]").count() == 1
            assert page.evaluate("stableDock === $('dock') && stableWallet === $('dock').querySelector('[data-dock-key=wallet]')")
            assert dock.bounding_box() == dock_geometry, (key, dock.bounding_box(), dock_geometry)
            target_is_clear(page, '#dock > button[data-dock-key=car]')
            target_is_clear(page, "#close")
            page.locator("#close").click()
            page.wait_for_function("$('dock').querySelector('[aria-current=page]')?.dataset.dockKey==='car'")
        # Switch directly between full-page tabs; scrolling must not lift the dock.
        page.locator("#dock [data-dock-key=wallet]").click()
        page.locator("#dock [data-dock-key=user]").click()
        page.locator("#sheet").evaluate("e=>e.scrollTop=e.scrollHeight")
        assert dock.bounding_box() == dock_geometry
        page.locator("#dock [data-dock-key=car]").click()
        page.wait_for_function("!$('sheet').open && $('dock').parentElement!==$('sheet')")
        assert dock.bounding_box() == dock_geometry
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
