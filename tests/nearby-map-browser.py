"""Render both official portals with synthetic nearby drivers; no live accounts.

Run after the official build: MW_CHROME=/path/to/chrome python tests/nearby-map-browser.py
MW_UI_BROWSERS selects engines (default chromium,webkit).
"""
import os
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "out" / "official"
ORIGIN = "https://nearby-map.example.test"
POINT = [6.95012, 126.21707]


def exercise(engine, engine_name):
    binary = os.environ.get("MW_CHROME" if engine_name == "chromium" else "MW_WEBKIT")
    browser = engine.launch(**({"executable_path": binary} if binary else {}))
    try:
        for role in ("passenger", "driver"):
            now = int(time.time() * 1000)
            requests, errors = [], []
            access = {"valid": True}
            state = {
                "role": role, "name": "Synthetic map tester", "approved": 1,
                "register": False, "history": [], "alertsAvailable": False,
                "vehicle": 0, "online": role == "driver", "balance": 5000,
                "currentRate": 12, "matchingPoint": POINT, "matchingSource": "manual",
                "matchingReady": True, "availableUntil": now + 3600000,
                "check": {"state": "approved", "expires": now + 86400000,
                          "vehicle": {"make": "Synthetic", "model": "Test car",
                                      "color": "Blue", "number": "TEST-ONLY", "seats": 6}},
            }
            rows = [{"ref": "synthetic-" + str(v), "vehicle": v,
                     "point": POINT, "locationAt": now - (1800000 if v == 1 else 1000),
                     "availableUntil": now + 3600000, "stationary": v == 1,
                     "own": role == "driver" and v == 0,
                     "status": "busy" if v == 2 else "available"}
                    for v in range(3)]
            rows.append({**rows[0], "ref": "already-expired", "availableUntil": now - 1})
            context = browser.new_context(viewport={"width": 390, "height": 844},
                                          has_touch=True, is_mobile=True)
            page = context.new_page()
            page.set_default_timeout(10000)
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.add_init_script("""(() => {
              // Capture the real Leaflet instance before pilot.js creates the map.
              let leaflet;
              Object.defineProperty(window, 'L', {configurable:true, get(){return leaflet}, set(value){
                leaflet=value;
                if (!value?.map) return;
                const create=value.map;
                value.map=function(...args){
                  const map=create.apply(this,args);
                  if(map.getContainer().id==='map') window.testMap=map;
                  return map;
                };
              }});
              const role = '""" + role + """';
              const token = 'mwp.' + 'a'.repeat(32);
              sessionStorage.setItem('mwOfficial:' + role, token);
              localStorage.setItem('mw.official.remember.' + role, token);
              localStorage.setItem('mw.official.lastRole', role);
              Object.defineProperty(navigator, 'geolocation', {value:{
                getCurrentPosition(ok) { queueMicrotask(() => ok({timestamp:Date.now(),
                  coords:{latitude:6.95012,longitude:126.21707,accuracy:10}})); },
                watchPosition() { return 1; }, clearWatch() {}
              }});
            })()""")

            def route_request(route):
                url = urlsplit(route.request.url)
                if not route.request.url.startswith(ORIGIN + "/"):
                    return route.abort()
                if url.path == "/api/app":
                    body = route.request.post_data_json
                    requests.append(body)
                    if not access["valid"]:
                        return route.fulfill(status=401, json={"error": "Synthetic session ended"})
                    op = body.get("op")
                    if op == "nearby":
                        return route.fulfill(json={"drivers": rows, "radiusKm": 5, "updatedAt": now})
                    if op in ("preview", "discover"):
                        return route.fulfill(json={"available": None, "choices": [],
                                                   "sponsored": [], "monthlyTopRated": []})
                    if op in ("previous", "alerts"):
                        return route.fulfill(json={"drivers": [], "items": [], "registered": False})
                    return route.fulfill(json=state)
                path = url.path + ("index.html" if url.path.endswith("/") else "")
                file = (PUBLIC / path.lstrip("/")).resolve()
                if file.is_relative_to(PUBLIC.resolve()) and file.is_file():
                    return route.fulfill(path=file)
                return route.fulfill(status=404, body="")

            context.route("**/*", route_request)
            try:
                page.goto(ORIGIN + "/" + role + "/")
                page.locator("#nearbyDrivers").wait_for(state="visible")
                page.wait_for_function("document.querySelectorAll('#map .mw-nearby-driver').length === 3")
                for vehicle in range(3):
                    assert page.locator('#map .mw-nearby-driver[data-vehicle="' + str(vehicle) + '"]').count() == 1
                toggle = page.locator("#nearbyDrivers summary")
                panel = page.locator("#nearbyDrivers > div")
                assert not panel.is_visible()
                toggle.tap()
                panel.wait_for(state="visible")
                key = page.locator("#nearbyDrivers").inner_text()
                for label in ("Car", "Motorcycle", "Pedicab"):
                    assert label in key, (role, key)
                assert "5 km" in key
                page.keyboard.press("Escape")
                assert not panel.is_visible()
                toggle.tap()
                panel.wait_for(state="visible")
                page.locator("#map").dispatch_event("pointerdown")
                assert not panel.is_visible()
                assert all("v" not in r and "carSeats" not in r and "n" not in r
                           for r in requests if r.get("op") == "nearby")
                labels = page.locator("#map .mw-nearby-driver").evaluate_all(
                    "els => els.map(el => el.getAttribute('aria-label') || el.title)")
                assert any("confirmed" in label.lower() for label in labels), labels
                # Count alone misses badges hidden underneath the pickup A pin.
                # Check actual hit-testing across each rendered vehicle glyph.
                page.locator("#map").scroll_into_view_if_needed()
                visible_icons = page.locator("#map .mw-nearby-driver .mw-nearby-pin").evaluate_all("""pins => pins.map(pin => {
                    const box = pin.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
                    const targets=[]; const probes = [[0,0],[-7,0],[7,0],[0,-7],[0,7]];
                    return {vehicle:pin.parentElement.dataset.vehicle, box:{x:box.x,y:box.y,targets,width:box.width,height:box.height}, visible:probes.every(([dx,dy]) => {
                        const hit = document.elementFromPoint(x + dx, y + dy);
                        targets.push(hit?.closest(".leaflet-marker-icon")?.className || hit?.className?.toString());return !!hit && (hit === pin || pin.contains(hit));
                    })};
                })""")
                if os.environ.get("MW_NEARBY_SHOTS"):
                    shots = Path(os.environ["MW_NEARBY_SHOTS"])
                    shots.mkdir(parents=True, exist_ok=True)
                    page.screenshot(path=str(shots / (engine_name + "-" + role + ".png")), full_page=True)
                assert len(visible_icons) == 3 and all(icon["visible"] for icon in visible_icons), (role, visible_icons)

                for width, height in ((320, 568), (390, 844), (844, 390), (1440, 900)):
                    page.set_viewport_size({"width": width, "height": height})
                    page.evaluate("view.resize()")
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (role, width)
                    box = page.locator("#nearbyDrivers").bounding_box()
                    assert box and box["width"] <= width and box["height"] < 100, (role, width, box)
                    assert page.locator("#nearbyDrivers").evaluate(
                        "el => getComputedStyle(el).pointerEvents === 'none'")

                # Changing the booking vehicle cannot hide the other map vehicle types.
                if role == "passenger":
                    page.evaluate("v=0;capacity();paint(false)")
                    assert page.locator("#map .mw-nearby-driver").count() == 3

                # Compare the rendered glyph center with Leaflet's projection, not just its data.
                errors_px = page.evaluate("""point => {
                    const map = window.testMap;
                    view.nearby([nearbySnapshot[0]]);
                    return [17, 13, 19, 15, 17].map(z => {
                        map.setZoom(z, {animate:false});
                        const screen = map.latLngToContainerPoint(point);
                        const box = map.getContainer().getBoundingClientRect();
                        const pin = document.querySelector('#map .mw-nearby-pin').getBoundingClientRect();
                        return Math.hypot(pin.left + pin.width/2 - box.left - screen.x,
                                          pin.top + pin.height/2 - box.top - screen.y);
                    });
                }""", POINT)
                assert max(errors_px) <= 1.5, (role, errors_px)

                # Session loss must clear retained locations immediately, including DOM markers.
                # WebKit can stall on an intercepted HTTP authentication challenge.
                # Deliver the same 401 JSON at the fetch boundary for that engine.
                if engine_name == "webkit":
                    page.evaluate("""() => {
                        const realFetch = window.fetch.bind(window)
                        window.fetch = (url, options) =>
                            new URL(url, location.href).pathname === '/api/app'
                            ? Promise.resolve(Response.json({error:'Synthetic session ended'}, {status:401}))
                            : realFetch(url, options)
                    }""")
                access["valid"] = False
                page.evaluate("""async () => {
                    if (busy && callInFlight) await callInFlight.done
                    if (token) await call('get')
                }""")
                assert page.evaluate("!token"), (role, errors, page.locator("#alert").text_content(), [r.get("op") for r in requests[-4:]])
                assert page.locator("#map .mw-nearby-driver").count() == 0
                assert not page.locator("#nearbyDrivers").is_visible()
                assert not errors, errors
                print(engine_name, role, "PASS: three vehicle icons, same-point markers, retained label, layouts, filter independence and signout cleanup")
            finally:
                context.close()
    finally:
        browser.close()


with sync_playwright() as playwright:
    for name in os.environ.get("MW_UI_BROWSERS", "chromium,webkit").split(","):
        exercise(getattr(playwright, name), name)
