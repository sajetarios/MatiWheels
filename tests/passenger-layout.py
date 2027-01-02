"""Passenger home layout regression using local files and synthetic accounts.

Run: python tests/passenger-layout.py
MW_CHROME / MW_WEBKIT may select a browser binary; MW_UI_BROWSERS selects
engines (default chromium,webkit). No live map, account or payment is used.
"""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
PHOTO = (
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/"
    "2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAgADADASIAAhEBAxEB/"
    "8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6"
    "Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/"
    "8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5"
    "OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/"
    "9oADAMBAAIRAxEAPwDlKKKKwMQooooAKKKKACiiigAooooAKKKKAP/Z"
)
RECEIPT = {"id": "layout-settled", "ref": "LAYOUT-SETTLED", "s": 6,
           "a": 0, "b": 1, "v": 0, "n": 1, "fare": 100, "minutes": 7,
           "method": "Cash", "rate": 10, "stars": 5, "partner": "Mika Test",
           "updated": 1797616800000,
           "receipt": {"passenger": "Pat Test", "driver": "Mika Test",
                       "vehicle": {"make": "Suzuki", "model": "Everywagon",
                                   "color": "Black", "year": 2024, "number": "TEST-001"}}}
PASSENGER = {"role": "passenger", "name": "Pat Test", "approved": True,
             "register": False, "history": [RECEIPT]}
CAR = {"ref": "layout-driver", "driver": "Mika Test", "make": "Suzuki",
       "model": "Everywagon", "year": 2024, "color": "Black", "seats": 4,
       "v": 0, "rating": 5, "votes": 1, "previous": True,
       "sponsored": False, "monthlyTopRated": False,
       "tag": "synthetic-vehicle-photo", "jpeg": PHOTO}


def capture(page, path):
    if (ROOT / "out" / "official" / "mati").is_dir():
        page.evaluate("view?.resize()")
        page.wait_for_function("document.querySelector('.leaflet-tile-loaded') !== null", timeout=10000)
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    page.screenshot(path=str(path))


def reachable(page, selector):
    """An action must scroll into view without a clipping ancestor or dock."""
    node = page.locator(selector)
    node.evaluate("e => e.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'})")
    page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    result = node.evaluate("""e => {
        const box=e.getBoundingClientRect();
        let left=Math.max(0,box.left),top=Math.max(0,box.top),
            right=Math.min(innerWidth,box.right),bottom=Math.min(innerHeight,box.bottom);
        for(let parent=e.parentElement;parent;parent=parent.parentElement){
            if(getComputedStyle(parent).position==='fixed' && parent.classList.contains('routeFields'))break;
            const style=getComputedStyle(parent),clip=parent.getBoundingClientRect();
            if(/^(hidden|clip|auto|scroll)$/.test(style.overflowX)){
                left=Math.max(left,clip.left);right=Math.min(right,clip.right);
            }
            if(/^(hidden|clip|auto|scroll)$/.test(style.overflowY)){
                top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);
            }
        }
        const width=right-left,height=bottom-top;
        const hit=width>0&&height>0?document.elementFromPoint((left+right)/2,(top+bottom)/2):null;
        return {width,height,boxHeight:box.height,boxWidth:box.width,
            unobstructed:!!hit&&(e===hit||e.contains(hit)),hit:hit?.id||hit?.tagName};
    }""")
    assert result["width"] >= min(40, result["boxWidth"]) - 1, (selector, result)
    assert result["height"] >= min(40, result["boxHeight"]) - 1, (selector, result)
    assert result["unobstructed"], (selector, result)


def hybrid_notifications(browser, origin):
    """Use the production HTML bundle with local API and Android port doubles."""
    for role in ("driver", "passenger"):
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.set_default_timeout(8000)
        page.add_init_script("""
          const testRole = '""" + role + """';
          sessionStorage.setItem('mwPilot:' + testRole, 'mwp.' + 'a'.repeat(32));
          window.bridgeCalls = [];
          window.MatiAndroid = {postMessage(raw) {
            const {seq,op,role} = JSON.parse(raw);
            bridgeCalls.push([op,role]);
            queueMicrotask(()=>this.onmessage({data:JSON.stringify({seq,result:{enabled:false}})}));
          }};
        """)
        def handle(route):
            url = route.request.url
            if not url.startswith(origin + "/"):
                return route.abort()
            path = url[len(origin):].split("?")[0]
            if path == "/api/pilot":
                op = route.request.post_data_json["op"]
                if op == "alerts":
                    return route.fulfill(json={"items": [{"event": "sample", "kind": "ride",
                        "created": 1700000000000, "title": "Test notification", "body": "Sample ride update"}],
                        "registered": False})
                return route.fulfill(json={"role": role, "approved": True, "alertsAvailable": True,
                    "name": "Test", "register": False, "history": [], "vehicle": 0,
                    "online": False, "balance": 5000, "currentRate": 12})
            if path.endswith("/"):
                path += "index.html"
            root = (ROOT / "out/pages").resolve()
            file = (root / path.lstrip("/")).resolve()
            if file.is_relative_to(root) and file.is_file():
                return route.fulfill(path=file)
            route.fulfill(status=404,body="")
        page.route("**/*",handle)
        page.on("dialog",lambda d:d.accept())
        try:
            page.goto(origin + ("/driver/" if role == "driver" else "/"))
            page.wait_for_function("bridgeCalls.some(([op])=>op==='pushStatus')")
            assert page.evaluate("bridgeCalls[0]") == ["bind",role]
            bell = page.locator(".mw-bell")
            if role == "passenger":
                bell.locator("span").wait_for(state="visible")
                assert bell.locator("span").inner_text() == "1"
                for width, height in [(320,568),(375,667),(390,682),(430,932),(768,1024),
                                      (1024,768),(1366,768),(1600,900),(844,390),(390,844)]:
                    page.set_viewport_size({"width": width, "height": height})
                    assert bell.evaluate("""el => {
                        const button = el.getBoundingClientRect()
                        const header = el.parentElement
                        const brand = header.querySelector('strong').getBoundingClientRect()
                        const city = header.querySelector('small').getBoundingClientRect()
                        return button.width >= 44 && button.height >= 44 &&
                            Math.abs(button.right - header.getBoundingClientRect().right) < 1 &&
                            Math.max(brand.right, city.right) < button.left &&
                            el.querySelector('span').getBoundingClientRect().right <= innerWidth
                    }"""), (role, width, "Passenger notification alignment")
                bell.scroll_into_view_if_needed()
                bell.click()
            else:
                bell.evaluate("button => button.click()")
            page.locator('[aria-label="Notification settings"]').click()
            page.get_by_role("switch", name="Phone notifications").click()
            assert not page.evaluate("bridgeCalls.some(([op])=>op==='pushOn')")
            page.get_by_role("button", name="Enable notifications", exact=True).click()
            page.wait_for_function("bridgeCalls.some(([op])=>op==='pushOn')")
            assert all(r == role for op,r in page.evaluate("bridgeCalls"))
        finally:
            page.close()


def preview_safety_layout(browser):
    for role in ('passenger', 'driver'):
        page = browser.new_page()
        try:
            page.set_content('<html data-role="' + role + '"><body><div id="app"><div id="mapStage" class="mw-mapstage"><div id="map"></div><button id="safetyShield"><svg></svg><span>SOS</span></button></div><div class="mw-preview-traffic"><button class="mw-traffic-toggle">Traffic on</button><button class="mw-traffic-legend-btn">Legend</button><button class="mw-preview-flow-status" disabled>Partial coverage</button></div></div></body></html>')
            for stylesheet in ('map.css', 'journey.css'):
                page.add_style_tag(path=str(ROOT / 'web' / stylesheet))
            for width, height in ((320, 568), (390, 844), (844, 390)):
                page.set_viewport_size({'width': width, 'height': height})
                shield = page.locator('#safetyShield')
                shield.click(trial=True)
                assert shield.evaluate('''button => {
                    const a=button.getBoundingClientRect();
                    const b=button.parentElement.nextElementSibling.getBoundingClientRect();
                    return a.width>=44 && a.height>=44 && button.parentElement.getBoundingClientRect().bottom<=b.top && b.right<=button.parentElement.getBoundingClientRect().right;
                }'''), (role, width, 'SOS overlaps preview traffic')
                page.locator('.mw-traffic-toggle').click(trial=True)
                page.locator('.mw-traffic-legend-btn').click(trial=True)
        finally:
            page.close()


def run(engine, name, origin):
    binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
    browser = engine.launch(**({"executable_path": binary} if binary else {}))
    preview_safety_layout(browser)
    if name == "chromium":
        hybrid_notifications(browser, origin)
    # Cold starts must never expose the raw account form, even without JS or CSS.
    for role in ("passenger", "driver"):
        page = browser.new_page(viewport={"width": 375, "height": 812})
        page.set_default_timeout(5000)
        url = origin + "/" + role + "/"
        for asset in ("auth.js", "auth.css"):
            pattern = "**/" + asset + "*"
            page.route(pattern, lambda route: route.abort())
            page.goto(url)
            assert page.locator("#mwBoot a").is_visible()
            assert not page.locator("#auth").is_visible()
            assert not page.locator("#art, #identity").count()
            page.unroute(pattern)
        page.locator("#mwBoot a").click()
        page.locator("#existing").click()
        assert page.locator("#accountTitle").inner_text() == "Welcome back"
        assert page.locator("#signinProfile").is_visible()
        assert not page.locator("#carBox").is_visible()
        page.goto(url + "?login=1")
        assert page.locator("#mobile").is_visible()
        assert not page.locator("#mwBoot").count()
        for width,height in [(768,1024),(1024,768),(1440,900)]:
            page.set_viewport_size({"width": width, "height": height})
            for view in ("?login=1","?signup=1"):
                page.goto(url+view)
                page.locator("#mobile").wait_for(state="visible")
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                assert page.locator("#login").bounding_box()["x"] >= width * .30
                assert page.locator("main").bounding_box()["width"] >= width * .90
        page.close()

        # First-time iOS/Chromium startup must recover without clearing site data.
        retry = browser.new_page(viewport={"width": 375, "height": 812})
        retry.set_default_timeout(18000)
        failed = []
        def fail_once(route):
            if not failed:
                failed.append(route.request.url)
                route.abort()
            else:
                route.continue_()
        retry.route("**/auth.js*", fail_once)
        retry.goto(url + "?login=1&profile=" + role)
        retry.locator("#mobile").wait_for(state="visible")
        assert len(failed) == 1 and not retry.locator("#mwBoot").count()
        retry.wait_for_function("() => !new URLSearchParams(location.search).has('mwretry')")
        assert retry.evaluate("new URLSearchParams(location.search).get('profile')") == role
        assert retry.locator("#enter").is_enabled()
        retry.close()

        # Restrictive browser storage must not stop either sign-in screen.
        restricted = browser.new_page(viewport={"width": 375, "height": 812})
        restricted.add_init_script("""() => {
            for (const name of ['sessionStorage','localStorage']) {
                Object.defineProperty(window,name,{get(){throw new DOMException('Blocked','SecurityError')}});
            }
            window.BroadcastChannel = function(){throw new DOMException('Blocked','SecurityError')};
        }""")
        restricted.goto(url + "?login=1")
        restricted.locator("#mobile").wait_for(state="visible")
        assert restricted.locator("#enter").is_enabled()
        assert not restricted.locator("#mwBoot").count()
        restricted.close()

    # A persistent failure after the automatic reload must stay recoverable,
    # without repeated navigation or exposing a partially wired account form.
    stuck = browser.new_page(viewport={"width": 375, "height": 812})
    stuck.set_default_timeout(15000)
    stuck.route("**/auth.js*", lambda route: route.abort())
    stuck.goto(origin + "/driver/?login=1&mwretry=1")
    stuck.locator("#mwBoot span").wait_for(state="visible")
    stuck.wait_for_function("() => document.querySelector('#mwBoot span').textContent.includes('could not start')")
    assert stuck.url.endswith("mwretry=1")
    assert not stuck.locator("#auth").is_visible()
    stuck.unroute("**/auth.js*")
    stuck.locator("#mwBoot a").click()
    stuck.locator("#mobile").wait_for(state="visible")
    assert stuck.locator("#enter").is_enabled()
    stuck.close()
    context = browser.new_context(viewport={"width": 390, "height": 844},
                                  is_mobile=True, has_touch=True)
    context.add_init_script("sessionStorage.setItem('mwPilot:passenger','synthetic-layout-session')")
    # Fail closed for all non-local resources, including OSM tiles.
    context.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort())
    mode = {"state": "available", "long": False, "hold_get": False}
    account = {**PASSENGER}
    errors, requests, held_gets = [], [], []

    def api(route):
        body = route.request.post_data_json
        requests.append(body)
        if body["op"] == "get" and mode["hold_get"]:
            mode["hold_get"] = False
            held_gets.append(route)
        elif body["op"] == "preview":
            if mode["state"] == "error":
                route.fulfill(status=503, json={"error": "Synthetic availability outage"})
                return
            vehicle = body.get("v", 0)
            car = {**CAR, "v": vehicle, "seats": [body.get("carSeats", 4), 1, 5][vehicle],
                   "model": ["Everywagon", "Motorcycle", "Pedicab"][vehicle]}
            if mode["state"] == "no-photo":
                car.pop("tag")
                car.pop("jpeg")
            if mode["long"]:
                car.update(driver="AlexandriaDeLaCruz" * 4,
                           model="ExtendedFamilyVehicle" * 4,
                           color="MidnightForestMetallic" * 4)
            rows = [] if mode["state"] == "empty" else [car]
            route.fulfill(json={"available": rows[0] if rows else None,
                                "choices": rows, "sponsored": [], "monthlyTopRated": []})
        elif body["op"] == "fareQuote" and body.get("n") == 8:
            route.fulfill(json={"invoice": {"cars": [{"size": 4, "passengers": 4, "cents": 15200}]*2,
                              "gross": 32000, "percent": 5, "discount": 1600, "total": 30400},
                              "groupPlan": "demo", "priceQuote": {"expires": 9999999999999}})
        elif body["op"] == "request":
            route.fulfill(json={**account, "trip": {**body, "id": "layout-request", "s": 1,
                                "fare": 100, "minutes": 7}})
        elif body["op"] == "previous":
            route.fulfill(json={"drivers": []})
        elif body["op"] == "cancel":
            trip = account.get("trip", {})
            if body.get("id") != trip.get("id") or body.get("s") != trip.get("s"):
                route.fulfill(status=409, json={"error": "Synthetic trip changed"})
            else:
                account.pop("trip", None)
                route.fulfill(json=account)
        else:
            route.fulfill(json=account)

    context.route(origin + "/api/pilot", api)
    page = context.new_page()
    page.add_init_script("""window.fixes=[];
        Object.defineProperty(navigator,'geolocation',{value:{
          getCurrentPosition(ok,error,options){fixes.push({ok,error,options})}
        }})""")
    page.set_default_timeout(5000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    try:
        page.goto(origin + "/passenger/")
        page.wait_for_function("fixes.length===1")
        assert page.locator('#go').is_disabled()
        assert not any(r["op"]=="preview" for r in requests)
        assert "Current location" in page.locator('#placeFieldA').inner_text()
        # Check the default post-login composition, not only the booking sheet.
        page.locator('#app[data-mw-home=overview] #mwHomeIntro').wait_for(state="visible")
        page.evaluate("window.referenceMap=document.getElementById('map')")
        page.wait_for_function("document.documentElement.dataset.appearance==='light'&&$('mapStage').dataset.navTheme==='day'")
        assert page.locator('#dock').evaluate("e=>getComputedStyle(e).backgroundColor")=="rgb(255, 255, 255)"
        for width,height in [(320,568),(390,844),(1440,900)]:
            page.set_viewport_size({"width":width,"height":height})
            page.evaluate("document.querySelector('main').scrollTop=0; view?.resize()")
            page.evaluate("() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
            assert page.evaluate("""() => {
              const r=id=>document.getElementById(id).getBoundingClientRect();
              const intro=r('mwHomeIntro'), form=r('form'), map=r('mapStage'), go=r('go'), recent=r('mwHomeHistory'), dock=r('dock');
              return intro.width>230 && intro.bottom<=form.top+1 && form.bottom<=map.top+1 && map.bottom<=go.top+1 && go.bottom<=recent.top+1 &&
                map.height>=200 && map.height<innerHeight && map.width<=innerWidth &&
                dock.x>=0 && dock.right<=innerWidth+1 && dock.bottom<=innerHeight+1 &&
                document.documentElement.scrollWidth<=innerWidth+1;
            }"""), (name,width,height,"Commercial overview composition")
            if os.environ.get("MW_REFERENCE_SHOTS"):
                shots=Path(os.environ["MW_REFERENCE_SHOTS"])
                shots.mkdir(parents=True,exist_ok=True)
                capture(page, shots/f"passenger-{name}-{width}.png")
        page.set_viewport_size({"width":390,"height":844})
        page.locator("#rideScroll > header > .mw-appearance-toggle").click()
        page.wait_for_function("document.documentElement.dataset.appearance==='dark'&&$('mapStage').dataset.navTheme==='night'")
        if os.environ.get("MW_REFERENCE_SHOTS"):
            capture(page, shots/f"passenger-{name}-dark-390.png")
        page.locator("#rideScroll > header > .mw-appearance-toggle").click()
        assert page.evaluate("localStorage.getItem('mw.appearance.v1')==='light'")
        page.wait_for_function("$('mapStage').dataset.navTheme==='day'")
        page.locator("#placeFieldB").click()
        assert page.locator("#placeSearch[open]").is_visible()
        picker = page.locator("#placeSearch")
        assert picker.locator("summary strong").inner_text() == "Choose destination"
        assert picker.locator(".placeShortcuts button").all_text_contents() == ["Beaches", "Streets", "Landmarks", "More"]
        picker.locator("input").fill("Missing test location")
        assert picker.locator(".placeMapCard strong").inner_text() == "Can’t find Missing test location?"
        assert picker.locator(".placePinBtn").is_visible()
        picker.locator("[data-filter=streets]").click()
        assert picker.locator("[data-filter=streets]").get_attribute("aria-pressed") == "true"
        assert picker.evaluate("el => el.scrollWidth <= el.clientWidth")
        page.locator("#placeSearch summary").click()
        assert page.evaluate("referenceMap===document.getElementById('map')")
        assert page.locator("#app[data-mw-home=booking]").count()==1
        page.evaluate("$('b').value=2;$('b').dispatchEvent(new Event('change'))")
        page.wait_for_function("document.querySelector('main').dataset.lift==='low'")
        assert page.locator("#routePill").is_visible() and page.locator("#form").is_hidden()
        assert page.evaluate("referenceMap===document.getElementById('map')")
        if os.environ.get("MW_REFERENCE_SHOTS"):
            capture(page, shots/f"passenger-{name}-route-collapsed-390.png")
        page.locator("#rideGrip").click()
        assert page.locator("#form").is_visible() and page.locator("#cars").is_hidden()
        assert page.locator("#mapStage #explore").count() == 0, "Home must not be clipped inside the map"
        assert page.locator("#mapStage #feature").count() == 0
        assert page.locator("#dock button:not(#rentalTab)").count() == 5
        assert page.locator("#dock button#rentalTab").text_content().strip() == "Rentals"
        # Do not confuse Profile with the newly inserted Rentals tab.
        dock = page.locator('#dock')
        dock_geometry = dock.bounding_box()
        assert abs(dock_geometry['y'] + dock_geometry['height'] - page.viewport_size['height']) < 1
        page.evaluate("window.stableDock = $('dock'); window.stableHistory = $('dock').querySelector('[data-dock-key=clock]')")
        page.locator('#dock [data-dock-key=user]').click()
        assert page.locator('#heading').inner_text() == 'Profile'
        assert page.locator('#dock [aria-current=page]').get_attribute('data-dock-key') == 'user'
        assert dock.bounding_box() == dock_geometry
        page.locator('#dock [data-dock-key=clock]').click()
        assert page.locator('#heading').inner_text() == 'History'
        page.locator('#sheet').evaluate("e=>e.scrollTop=e.scrollHeight")
        assert dock.bounding_box() == dock_geometry
        page.locator('#dock [data-dock-key=heart]').click()
        assert page.locator('#heading').inner_text() == 'Saved'
        assert dock.bounding_box() == dock_geometry
        assert page.evaluate("stableDock === $('dock') && stableHistory === $('dock').querySelector('[data-dock-key=clock]')")
        page.locator('#close').click()
        page.wait_for_function("$('dock').querySelector('[aria-current=page]')?.dataset.dockKey==='home'")

        # A standalone iPhone must paint the map above and the dock below the scroller.
        page.set_viewport_size({"width": 430, "height": 932})
        page.wait_for_function("""() => {
            const panel = document.getElementById('rideScroll')
            const map = document.getElementById('mapStage')
            if (!panel || !map || panel.contains(map)) return false
            const r = panel.getBoundingClientRect()
            return map.contains(document.elementFromPoint(innerWidth/2, r.top/2)) &&
                ['form','go','dock','rideGrip'].every(id => {
                    const el = document.getElementById(id), rect = el.getBoundingClientRect()
                    return !panel.contains(el) && el.contains(document.elementFromPoint(
                        rect.left+rect.width/2, rect.top+rect.height/2))
                })
        }""")
        page.set_viewport_size({"width": 375, "height": 667})
        assert page.locator('#form').count() == 1 and not page.locator('#routeJump').count()
        assert page.evaluate("fixes.length===1 && fixes[0].options.maximumAge===0")
        fix = "{timestamp:Date.now(),coords:{latitude:6.95,longitude:126.21,accuracy:15}}"
        page.evaluate("fixes[0].ok("+fix+")")
        assert page.evaluate("draft[0]===6.95 && draft[1]===126.21")
        assert "Current location" in page.locator('#placeFieldA').inner_text()
        page.wait_for_function("$('rideImage').complete && $('rideImage').naturalWidth > 0")
        assert any(r.get('pin')==[6.95,126.21] and r.get('b')==2 for r in requests)
        assert page.locator('.mw-current-position').count()==1
        page.evaluate("paint(true);paint(false)")
        assert page.evaluate("fixes.length===1")
        page.click('#gps')
        page.evaluate("view.choose([6.951,126.22]);fixes[1].ok("+fix+")")
        assert page.evaluate("draft[0]===6.951 && draft[1]===126.22")
        page.evaluate("window.dispatchEvent(new Event('mwPassengerResume'))")
        assert page.evaluate("fixes.length===2")
        page.click('#clear')
        page.click('#gps')
        page.evaluate("fixes[2].error();paint(false)")
        assert page.evaluate('draft===null') and "unavailable" in page.locator('#note').inner_text()
        page.click('#gps')
        page.wait_for_function("fixes.length===4")
        page.evaluate("fixes[3].ok({timestamp:Date.now(),coords:{latitude:6.8667,longitude:126.3251,accuracy:9}})")
        assert page.evaluate("draft[0]===6.8667 && draft[1]===126.3251")
        assert "Bobon" in page.locator('#placeFieldA').inner_text()
        page.evaluate("t.pausedBarangays=[matiArea.locate(draft)];paint(false)")
        assert page.locator('#go').is_disabled()
        assert 'paused' in page.locator('#note').inner_text()
        page.evaluate("""delete t.pausedBarangays
          window.dispatchEvent(new Event('pagehide'))
          window.dispatchEvent(new Event('pageshow'))
          fixes[4].ok({timestamp:Date.now(),coords:{latitude:7.07,longitude:125.61,accuracy:10}})""")
        assert "Outside" in page.locator('#note').inner_text()
        assert page.locator('#go').is_disabled()
        assert page.evaluate("draft[0]===7.07 && draft[1]===125.61")
        page.evaluate("refreshPickup()")
        page.evaluate("fixes[5].error({code:1})")
        assert page.locator('#go').is_disabled()
        assert 'settings' in page.locator('#placeFieldA').inner_text()
        assert page.evaluate("view.choose([6.3417,126.1965])")
        assert page.evaluate("draft[0]===6.3417 && draft[1]===126.1965")
        page.click('#clear')
        # Pickup and destination rows open one searchable, deduplicated picker.
        page.locator("#placeFieldB").click()
        search = page.locator("#placeSearch input")
        search.fill("dopmc")
        page.locator(".placeResults button").filter(has_text="Provincial Medical Center").click()
        assert int(page.locator("#b").input_value()) == 110
        assert "Medical Center" in page.locator("#placeFieldB").inner_text()
        page.evaluate("draft=[6.95,126.22];paint(false)")
        assert "Custom pickup" in page.locator("#placeFieldA").inner_text()
        page.locator("#placeFieldA").click()
        search.fill("notamatch")
        assert page.locator(".placeResults button").count() == 0
        search.fill("cafe dahican")
        page.locator(".placeResults button").first.click()
        assert int(page.locator("#a").input_value()) == 59
        assert page.evaluate("draft===null"), "Choosing a place must replace the custom pickup pin"
        assert "Café Dahican" in page.locator("#placeFieldA").inner_text()
        page.locator("#placeFieldB").click()
        search.fill("provincial museum")
        assert page.locator(".placeResults button").count() == 1
        assert "Subangan Museum" in page.locator(".placeResults").inner_text()
        page.locator(".placeResults button").click()
        assert int(page.locator("#b").input_value()) == 377
        page.locator("#placeFieldB").click()
        search.fill("Prk fairview, riverside, Mati")
        assert page.locator(".placeResults button").count() == 1
        assert "Purok Fairview" in page.locator(".placeResults button").inner_text()
        page.locator(".placeResults button").click()
        assert int(page.locator("#b").input_value()) == 423
        page.locator("#placeFieldB").click()
        search.fill("7Eleven")
        assert page.locator(".placeResults button").count() == 8, "Different branches must stay distinct"
        page.locator('[data-filter="more"]').click()
        page.locator('.placeFilters button[data-category="schools"]').click()
        assert page.locator(".placeResults button").count() == 0
        page.locator('.placeFilters button[data-category="all"]').click()
        search.fill("dahcan beach")
        assert page.locator("#placeSearch [role=status]").inner_text().startswith(("Similar names", "Similar match"))
        assert "Dahican Beach" in page.locator(".placeResults button").first.inner_text()
        search.fill("")
        assert page.locator("#rideFilters, .placeBarangay").count() == 0
        assert "All 26 barangays" in page.locator("#placeSearch [role=status]").inner_text()
        assert "20 of 1081" in page.locator("#placeSearch [role=status]").inner_text()
        page.locator(".placeMore").click()
        assert "40 of 1081" in page.locator("#placeSearch [role=status]").inner_text()
        search.fill("calma mati")
        resort = page.locator(".placeResults button").first
        assert resort.locator("strong").inner_text() == "CALMA Mati"
        assert resort.get_attribute("data-map-only") == "true"
        assert "Bobon · Sitio Dita" in resort.inner_text()
        page.locator('.placeFilters button[data-category="resorts"]').click()
        search.fill("calma bobon")
        assert resort.locator("strong").inner_text() == "CALMA Mati"
        page.locator('.placeFilters button[data-category="all"]').click()
        for term in ("Baliraya", "Breve Coffee", "Mariam Corn Mill"):
            search.fill(term)
            assert term in resort.locator("strong").inner_text()
            assert resort.get_attribute("data-map-only") == "true"
        search.fill("Mati Bridge")
        assert page.locator(".placeResults button").first.get_attribute("data-map-only") == "true"
        assert "Choose a meeting point" in page.locator(".placeResults button").first.inner_text()
        search.fill("Prk Kapamilya")
        assert "Kapamilya" in page.locator(".placeResults button").first.inner_text()
        search.fill("Taguibo Elementary School")
        assert "Taguibo Elementary School" in page.locator(".placeResults button").first.inner_text()
        search.fill("7.034459, 126.206351")
        assert "Use pin in Taguibo" in page.locator(".placeResults button").inner_text()
        search.fill("7.1907, 125.4553")
        assert page.locator(".placeResults button").count() == 0
        assert "outside Mati" in page.locator("#placeSearch [role=status]").inner_text()
        search.press("Escape")
        assert page.locator("#placeFieldB").evaluate("el => el===document.activeElement")
        page.locator("#placeFieldA").click()
        search.fill("Mati Baywalk")
        page.locator('.placeResults button[data-place-id="0"]').click()
        page.locator("#placeFieldB").click()
        search.fill("Mati Public Market")
        page.locator('.placeResults button[data-place-id="1"]').click()
        assert page.locator("#a").input_value() == "0"
        assert page.locator("#b").input_value() == "1"

        # At city scale, separate badge artwork without changing the two selected stops.
        page.evaluate('''() => {
            for(let i=0;i<8;i++)document.querySelector('.leaflet-control-zoom-out').click()
        }''')
        assert page.evaluate('''() => {
            const [a,b]=Array.from(document.querySelectorAll('#map .mw-dot div'),el=>el.getBoundingClientRect())
            return a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top
        }''')
        assert page.locator(".mw-city-boundary").evaluate("el=>getComputedStyle(el).fill==='none' && getComputedStyle(el).stroke==='none'")
        assert page.locator("#a").input_value()=="0" and page.locator("#b").input_value()=="1"
        page.click('#fit')
        assert page.locator('.bookingHeading h2').inner_text() == 'Confirm route'
        page.wait_for_function("""() => {
            const bg = s => getComputedStyle(document.querySelector(s)).backgroundColor
            return document.documentElement.dataset.appearance === 'light'
                && bg('#tools') === 'rgb(255, 255, 255)'
                && bg('#dock') === 'rgb(255, 255, 255)'
                && bg('#dock button:not(.sel):not([aria-current=page])') === 'rgba(0, 0, 0, 0)'
        }""")
        page.click('#go')
        assert page.locator('.bookingHeading h2').inner_text() == 'Choose a ride'
        if os.environ.get("MW_REFERENCE_SHOTS"):
            page.set_viewport_size({"width":390,"height":844})
            capture(page, shots/f"passenger-{name}-ride-selection-390.png")
        for width, height in [(320, 568), (375, 667), (390, 682), (390, 844), (430, 932),
                              (768, 1024), (1024, 768), (1366, 768), (1600, 900), (844, 390)]:
            page.set_viewport_size({"width": width, "height": height})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name, width, height)
            assert page.locator("#map").bounding_box()["height"] >= (min(500, max(255, height * .44)) if width >= 768 else max(145,min(height*.43-46,height-477))), (name, width, height, "Map collapsed")
            assert page.evaluate("""() => {
                const box = id => document.getElementById(id).getBoundingClientRect()
                const controls = ['gps','fit','expand','clear','rideOptions','n','partyMode']
                return controls.every(id => box(id).height >= 44 && box(id).width >= 44 && box(id).right<=innerWidth+1) &&
                    box('n').right <= box('rideOptions').left && box('partyMode').top >= box('n').bottom &&
                    box('partyMode').right <= box('pay').right+1
            }"""), (name,width,height,'Ride settings')
            assert page.evaluate("""() => {
                const box = id => document.getElementById(id).getBoundingClientRect()
                const map=box('mapStage'), grip=box('rideGrip'), panel=box('rideScroll')
                return Math.abs(map.x)<2 && Math.abs(map.y)<2 && Math.abs(map.width-innerWidth)<2 &&
                    Math.abs(map.height-innerHeight)<2 && grip.top>0 && grip.bottom<=panel.top+2 &&
                    panel.bottom<=box('go').top && box('go').bottom<=box('dock').top
            }"""), (name,width,height,'Full screen map and floating booking panel')
            reachable(page, '#fit')
            # The booking screen must show all ride types together above the action.
            if height >= 568:
                page.locator("#rideScroll").evaluate("el => el.scrollTop = 0")
                page.wait_for_function("""() => {
                    const bike = document.querySelector('#cars button:nth-child(2) img')
                    return bike && bike.complete && bike.naturalWidth > 0
                }""")
                layout = page.evaluate("""() => {
                    const box = selector => document.querySelector(selector).getBoundingClientRect()
                    const rows = Array.from(document.querySelectorAll('#cars button'), b => b.getBoundingClientRect())
                    return {
                        count: rows.length, aligned: rows.every(r => Math.abs(r.left - rows[0].left) < 1 && rows.every(b => b===r || b.bottom<=r.top || r.bottom<=b.top)),
                        visible: rows.every(r => r.top >= 0 && r.height >= 44) && rows.every(r => r.bottom <= box("#go").top - 7),
                        separate: box('#go').bottom <= box('#dock').top,
                        headers: document.querySelectorAll('#rideScroll > header .mwMark, #rideMenu').length,
                        bike: document.querySelector('#cars button:nth-child(2) img').src.startsWith('data:image/svg+xml'),
                        bottom: rows[0].bottom, action: box('#go').top
                    }
                }""")
                assert layout["count"] == 3 and layout["headers"] == 1, (name, width, layout)
                assert all(layout[k] for k in ["aligned","visible","separate","bike"]), (name, width, layout)
            for ride in range(3):
                reachable(page, "#cars button:nth-child("+str(ride+1)+")")
            for selector in ["#rideJump", "#openImage", "#methods button:last-child", "#saveRoute"]:
                reachable(page, selector)
            for button in page.locator("#dock button").all():
                box = button.bounding_box()
                assert box["height"] >= 44 and box["x"] >= 0 and box["x"] + box["width"] <= width + 1, (name, box)
            assert page.locator("#form").is_hidden() and page.locator("#ridebox").is_hidden()
            page.click("#bookingBack")
            # Returning from ride selection must expose the two-field editor,
            # not the shorter collapsed geometry; the grip must not intercept.
            assert page.locator("#form").is_visible(), (name, width, height, "Route editor hidden")
            reachable(page, "#placeFieldB")
            page.locator("#placeFieldB").click()
            assert page.locator('#form #placeSearch[open] input').is_visible()
            page.locator('#placeSearch summary').click()
            assert not search.is_visible()
            page.click('#app[data-booking="1"] #go')
            if height > 500:
                assert page.locator('#go').bounding_box()['y'] < page.locator('#dock').bounding_box()['y']

        page.set_viewport_size({"width": 390, "height": 844})
        grip = page.locator("#rideGrip")
        before = grip.bounding_box()["y"]
        grip.click()
        assert grip.bounding_box()["y"] > before + 80
        grip.click()
        assert abs(grip.bounding_box()["y"] - before) < 2
        page.click("#expand")
        page.wait_for_function("document.querySelector('#rideScroll').scrollTop <= 1")
        assert page.evaluate("""() => {
            const rect = id => document.getElementById(id).getBoundingClientRect()
            return $('map').classList.contains('big') && Math.abs(rect('map').bottom-rect('mapStage').bottom)<3 &&
                rect('tools').bottom<=rect('go').top-7
        }""")
        page.click("#expand")
        assert not page.evaluate("$('map').classList.contains('big')")
        # Home must reset the scroll container used by the booking screen.
        page.locator("#homeMore").evaluate("e => e.scrollIntoView({block:'start', behavior:'instant'})")
        page.wait_for_function("document.querySelector('#rideScroll').scrollTop > 0")
        page.locator('#dock [aria-label="Home"]').click()
        page.wait_for_function("document.querySelector('#rideScroll').scrollTop <= 1")
        assert page.evaluate("scrollY <= 1")
        page.locator("#app[data-mw-home=overview] #mwHomeIntro").wait_for(state="visible")

        assert page.locator("#homeMore").is_hidden()
        assert page.locator("#methods").is_hidden()
        page.click('#app[data-booking="0"] #go')
        assert page.locator("#cars").is_hidden() and page.locator("#pay").is_hidden()
        page.click('#app[data-booking="1"] #go')
        assert page.locator("#cars").is_visible()
        # All three payment controls remain clickable above the persistent dock.
        for label in ["GCash QR", "Maya QR", "Cash"]:
            choice = page.locator("#methods").get_by_role("button", name=label, exact=True)
            choice.click()
            assert page.locator("#methods").get_by_role("button", name=label, exact=True).get_attribute("aria-pressed") == "true"
        page.click('#dock [aria-label=History]')
        page.get_by_role('button', name='View Receipt', exact=True).first.click()
        assert page.locator("#sheet").get_attribute("data-page") == "receipt"
        assert "₱100" in page.locator("#sheet .paper").inner_text()
        # A fixed-height screen viewport must never truncate the printed receipt.
        page.emulate_media(media="print")
        print_layout = page.evaluate("""() => {
            const main=document.querySelector('main'),sheet=$('sheet');
            const box=sheet.getBoundingClientRect(),paper=sheet.querySelector('.paper').getBoundingClientRect();
            const total=sheet.querySelector('.paper .line:last-child').getBoundingClientRect();
            return {overflow:getComputedStyle(main).overflowY,
                clientHeight:main.clientHeight,scrollHeight:main.scrollHeight,
                sheetMaxHeight:getComputedStyle(sheet).maxHeight,
                sheetHeight:sheet.clientHeight,sheetScrollHeight:sheet.scrollHeight,
                complete:paper.height>0&&paper.top>=box.top-1&&paper.bottom<=box.bottom+1&&total.height>0&&total.bottom<=box.bottom+1};
        }""")
        assert print_layout["overflow"] == "visible", print_layout
        assert print_layout["scrollHeight"] <= print_layout["clientHeight"] + 1, print_layout
        # Open dialogs live in the browser's top layer, outside main's flow.
        assert print_layout["sheetScrollHeight"] <= print_layout["sheetHeight"] + 1, print_layout
        assert print_layout["sheetMaxHeight"] == "none" and print_layout["complete"], print_layout
        page.emulate_media(media="screen")
        page.locator("#close").click()

        # Vehicle selection still changes the real preview request and capacity.
        page.locator("#cars").get_by_role("button", name="Motorcycle", exact=True).click()
        page.wait_for_function("$('carName').textContent === 'Motorcycle' && homeRequest === ''")
        assert page.locator("#n option").count() == 24
        assert any(r.get("op") == "preview" and r.get("v") == 1 for r in requests)
        page.select_option("#n", "8")
        page.get_by_role("button", name="Check cars & total").click()
        page.get_by_role("button", name="Book 2 cars · ₱304").wait_for()
        assert "₱16" in page.locator("#sheet").inner_text()
        page.locator("#close").click()
        page.select_option("#n", "6")
        page.wait_for_function("v === 0 && homeRequest === '' && homeList[0]?.seats === 6")
        assert page.locator("#partyMode").input_value() == "6"
        assert page.locator("#cars button").nth(2).is_disabled()
        page.locator("#rideJump").click()
        page.wait_for_function("confirmedCar?.seats === 6")
        assert "Exclusive car" in page.locator("#rdFareBreakdown").inner_text()
        page.locator("#rdBack").click()
        page.select_option("#n", "5")
        page.locator("#cars").get_by_role("button", name="Pedicab", exact=True).click()
        page.select_option("#pedicabMode", "exclusive")
        page.wait_for_function("selection().pedicab === 'exclusive' && homeRequest === ''")
        assert any(r.get("pedicab") == "exclusive" for r in requests)
        page.select_option("#pedicabMode", "shared")
        page.select_option("#partyMode", "each")
        assert page.locator("#methods button:disabled").count() == 3
        page.locator("#rideJump").click()
        page.wait_for_function("confirmedCar?.seats === 5")
        assert "Pay each" in page.locator("#rdFareBreakdown").inner_text()
        page.locator("#rdBack").click()
        page.select_option("#partyMode", "group")
        assert page.locator("#methods button:disabled").count() == 0
        page.select_option("#n", "1")
        page.locator("#cars").get_by_role("button", name="Car", exact=True).click()
        page.wait_for_function("$('carName').textContent === 'Everywagon' && homeRequest === ''")
        page.locator("#rideJump").click()
        # The stub reuses its driver reference for each vehicle type. Wait
        # for the Car detail response and an enabled action in the dialog.
        page.wait_for_function("""() => $('rideDetails').open && choice === 0 &&
            confirmedCar?.ref === 'layout-driver' && confirmedCar.model === 'Everywagon' &&
            !$('rdBook').disabled""")
        assert "Mika Test" in page.locator("#driverInfo").inner_text()
        page.locator("#rdBack").click()

        # A server-confirmed active ride hides home-only content; returning to
        # idle restores both booking and driver discovery outside the map.
        account["trip"] = {"id": "layout-active-trip", "s": 2, "a": 0, "b": 1,
                           "v": 0, "n": 1, "fare": 100, "minutes": 7, "rate": 10,
                           "method": "Cash", "partner": "Mika Test", "origin": [6.95, 126.21]}
        page.wait_for_function("!busy")
        page.evaluate("call('get')")
        page.wait_for_function("$('app').dataset.stage === '2'")
        assert not page.locator("#explore").is_visible()
        assert not page.locator("#homeMore").is_visible()
        assert page.locator("#mapStage").is_visible()
        page.set_viewport_size({"width":390,"height":844})
        # The expanded sheet must not inherit white text over the light canvas.
        for appearance in ("light", "dark"):
            page.evaluate("mode => document.documentElement.dataset.appearance=mode", appearance)
            contrasts = page.evaluate("""() => {
                const luminance = color => {
                    const rgb = color.match(/[\\d.]+/g).slice(0,3).map(Number)
                        .map(n => n/255).map(n => n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4);
                    return rgb[0]*.2126 + rgb[1]*.7152 + rgb[2]*.0722;
                };
                const contrast = (text, bg) => {
                    const a=luminance(text), b=luminance(bg);
                    return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
                };
                const color = selector => getComputedStyle(document.querySelector(selector)).color;
                const bg = selector => getComputedStyle(document.querySelector(selector)).backgroundColor;
                return {
                    title:contrast(color('#title'),getComputedStyle(document.querySelector('main'),'::before').backgroundColor),
                    card:contrast(color('#card strong'),bg('#card section')),
                    details:contrast(color('#detail'),bg('#ridebox')),
                    progress:contrast(color('.bookingProgress'),getComputedStyle(document.querySelector('main'),'::before').backgroundColor),
                    gps:contrast(color('#liveStatus'),bg('#tracking')),
                };
            }""")
            assert all(c >= 4.5 for c in contrasts.values()), (appearance, contrasts)
        page.evaluate("document.documentElement.dataset.appearance='light'")
        if os.environ.get("MW_REFERENCE_SHOTS"):
            capture(page, shots/f"passenger-{name}-active-trip-390.png")
        page.locator("#rideGrip").click()
        assert page.locator("#rideCompact").is_visible()
        assert page.locator("#rideCompact .mw-compact-title").inner_text() == "Driver arriving"
        assert page.locator("#rideCompact .mw-compact-status").is_visible()
        assert page.evaluate("referenceMap===document.getElementById('map')")
        if os.environ.get("MW_REFERENCE_SHOTS"):
            capture(page, shots/f"passenger-{name}-active-collapsed-390.png")
        page.locator("#rideCompact").click()
        account["trip"]["vehicleCard"] = {"color": "Black", "model": "Every Wagon", "year": 2016,
                                          "seats": 6, "number": "TEST-001"}
        account["trip"]["s"] = 4
        page.wait_for_function("!busy")
        page.evaluate("call('get')")
        page.wait_for_function("$('app').dataset.stage === '4'")
        if not page.locator("#rideCompact").is_visible():
            page.locator("#rideGrip").click()
        page.locator(".mw-distance small").wait_for(state="attached")
        for width in (320, 360, 430, 768, 390):
            page.set_viewport_size({"width": width, "height": 844})
            page.wait_for_function("""() => {
                const box = s => document.querySelector(s).getBoundingClientRect();
                const card = box('#rideCompact'), status = document.querySelector('.mw-compact-status');
                return !box('.mw-navfooter').height && card.height > 0 &&
                    card.bottom <= box('#dock').top && status.scrollWidth <= status.clientWidth;
            }""")
        page.locator("#rideCompact").click()
        page.locator(".mw-distance small").wait_for(state="visible")
        assert page.locator('#rideChat').is_hidden() and page.locator('#messagesTab').is_visible()
        assert page.locator('.tripHeader #liveStatus').is_visible()
        assert page.locator('#card section').is_hidden() and page.locator('.tripPrice').is_visible()
        assert not page.locator(".mw-navstatus").is_visible()
        page.locator(".mw-options > summary").click()
        page.locator(".mw-theme-toggle").click(trial=True)
        page.wait_for_function("""() => {
            const box = s => document.querySelector(s).getBoundingClientRect();
            return box('.mw-options-content').top >= box('.mw-options > summary').bottom - 1 &&
                box('.mw-navfooter').top >= box('#rideGrip').bottom - 1;
        }""")
        page.locator("#rideGrip").click()
        page.locator(".mw-options[open]").wait_for(state="detached")
        page.locator("#rideCompact").click()
        for width, height in [(320, 568), (393, 688), (430, 810), (390, 844)]:
            page.set_viewport_size({"width": width, "height": height})
            page.wait_for_function("""() => {
                const box = s => document.querySelector(s)?.getBoundingClientRect();
                const plate = box('.tripPlate'), vehicle = box('.tripCar');
                const info = box('.mw-distance'), route = box('.mw-options > summary');
                return info.right <= route.left && info.bottom > route.top && route.right <= innerWidth &&
                    route.top >= box('#rideGrip').bottom - 1 && route.bottom <= box('#rideScroll').top + 1 &&
                    box('.mw-maneuver').height <= 60 && plate && plate.height && plate.top >= box('#rideScroll').top &&
                    plate.bottom <= box('#dock').top && vehicle.bottom <= box('#dock').top &&
                    plate.right <= innerWidth && document.querySelector('#rideScroll').scrollWidth <= innerWidth;
            }""")
        account.pop("trip")
        page.wait_for_function("!busy")
        page.evaluate("call('get')")
        page.wait_for_function("$('app').dataset.stage === '0' && homeRequest === ''")
        assert page.locator("#form").is_visible() and page.locator("#cars").is_hidden()
        assert page.evaluate("pickup.mode==='finding' && !draft")
        page.evaluate("fixes.at(-1).ok("+fix+")")
        if os.environ.get("MW_REFERENCE_SHOTS"):
            page.set_viewport_size({"width":390,"height":844})
            capture(page, shots/f"passenger-{name}-ready-390.png")
            page.locator("#rideScroll > header > .mw-appearance-toggle").click()
            capture(page, shots/f"passenger-{name}-ready-dark-390.png")
            page.locator("#rideScroll > header > .mw-appearance-toggle").click()
        assert page.locator("#homeMore").is_hidden()
        assert page.locator("#methods").is_hidden()
        page.click('#app[data-booking="0"] #go')
        assert page.locator("#cars").is_hidden() and page.locator("#pay").is_hidden()
        if os.environ.get("MW_REFERENCE_SHOTS"):
            page.wait_for_function("document.querySelector('main').dataset.lift==='low'")
            capture(page, shots/f"passenger-{name}-confirmed-route-390.png")
        page.click('#app[data-booking="1"] #go')
        assert page.locator("#cars").is_visible()
        assert page.locator("#homeMore").is_visible()
        assert page.locator("#mapStage #explore,#mapStage #homeMore").count() == 0

        # Cancellation must survive an in-flight background refresh without
        # becoming a later cancellation of a different ride, stage or session.
        def active_trip(ride_id):
            account["trip"] = {"id": ride_id, "s": 2, "a": 0, "b": 1, "v": 0,
                               "n": 1, "fare": 100, "minutes": 7, "rate": 10,
                               "method": "Cash", "partner": "Mika Test", "origin": [6.95, 126.21]}
            page.wait_for_function("!busy")
            page.evaluate("call('get')")
            page.wait_for_function("id => t.trip?.id === id && t.trip.s === 2", arg=ride_id)

        def hold_refresh():
            page.wait_for_function("!busy")
            mode["hold_get"] = True
            with page.expect_request(lambda request: request.url.endswith("/api/pilot") and request.post_data_json.get("op") == "get"):
                page.evaluate("void call('get')")
            page.wait_for_function("busy")
            assert len(held_gets) == 1, "Expected one deliberately held background refresh"

        def cancellations():
            return [request for request in requests if request["op"] == "cancel"]

        active_trip("queued-cancel")
        hold_refresh()
        before_cancel = len(cancellations())
        page.locator("#cancel").click()
        page.get_by_text("Keep my ride",exact=True).click()
        assert len(cancellations()) == before_cancel
        page.locator("#cancel").click()
        page.get_by_text("Waiting too long",exact=True).click()
        page.get_by_text("Confirm cancellation",exact=True).click()
        # A second tap while waiting must not create a second mutation.
        page.locator("#cancel").evaluate("button => button.click()")
        assert len(cancellations()) == before_cancel
        held_gets.pop().fulfill(json=account)
        page.wait_for_function("!t.trip")
        assert cancellations()[before_cancel:] == [
            {"op": "cancel", "id": "queued-cancel", "s": 2, "role": "passenger"}
        ], cancellations()
        assert page.evaluate("pickup.mode==='finding' && !draft")
        page.evaluate("fixes.at(-1).ok("+fix+")")
        assert page.locator("#homeMore").is_hidden()
        assert page.locator("#methods").is_hidden()
        page.click('#app[data-booking="0"] #go')
        assert page.locator("#cars").is_hidden() and page.locator("#pay").is_hidden()
        page.click('#app[data-booking="1"] #go')
        assert page.locator("#cars").is_visible()
        assert page.locator("#homeMore").is_visible()

        for change in ["trip", "stage", "session"]:
            active_trip("stale-cancel-" + change)
            hold_refresh()
            before_cancel = len(cancellations())
            page.locator("#cancel").click()
            page.get_by_text("Confirm cancellation",exact=True).click()
            if change == "trip":
                account["trip"] = {**account["trip"], "id": "replacement-trip"}
            elif change == "stage":
                account["trip"] = {**account["trip"], "s": 3}
            else:
                page.evaluate("token='synthetic-replacement-session'")
            held_gets.pop().fulfill(json=account)
            page.wait_for_function("!busy && !$('cancel').disabled")
            assert len(cancellations()) == before_cancel, (change, cancellations()[before_cancel:])
            assert page.locator("#cancel").is_enabled(), change
            assert page.evaluate("!!t.trip"), change
            if change == "session":
                page.evaluate("token='synthetic-layout-session'")
        account.pop("trip")
        page.evaluate("call('get')")
        page.wait_for_function("$('app').dataset.stage === '0' && homeRequest === ''")

        page.evaluate("fixes.at(-1).ok("+fix+")")
        page.wait_for_function("homeRequest === ''")
        assert page.locator("#homeMore").is_hidden()
        assert page.locator("#methods").is_hidden()
        page.click('#app[data-booking="0"] #go')
        assert page.locator("#cars").is_hidden() and page.locator("#pay").is_hidden()
        page.click('#app[data-booking="1"] #go')
        assert page.locator("#cars").is_visible()
        # Realistic error/empty/photo states must retain usable booking actions.
        for state in ["no-photo", "empty", "error"]:
            mode["state"] = state
            page.evaluate("suggestions(true)")
            page.wait_for_function("homeRequest === ''")
            if state == "empty":
                assert page.locator("#feature").is_hidden()
                assert "No nearby drivers" in page.locator("#rideAvailability").inner_text()
                page.locator("#go").click(trial=True)
                continue
            assert page.locator("#noPic").is_visible(), state
            assert page.locator("#feature").bounding_box()["height"] >= 100, state
            reachable(page, "#rideJump")
            reachable(page, "#bookingBack")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), state

        mode.update(state="available", long=True)
        page.evaluate("""() => {
            places[0]='BaywalkPublicPickupPoint' .repeat(4);
            places[1]='PublicMarketTransportTerminal'.repeat(4);
            t.name='AlexandriaDeLaCruz'.repeat(4);paint();
        }""")
        page.evaluate("suggestions(true)")
        page.wait_for_function("homeRequest === ''")
        for width in [320, 390, 768]:
            page.set_viewport_size({"width": width, "height": 844})
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name, width, "Long content")
            reachable(page, "#rideJump")

        # A failed map library must not hide the home or payment form.
        no_map = context.new_page()
        no_map.set_default_timeout(5000)
        no_map.route("**/leaf.js*", lambda route: route.fulfill(content_type="application/javascript", body=""))
        no_map.on("pageerror", lambda error: errors.append(str(error)))
        no_map.goto(origin + "/passenger/")
        no_map.locator("#explore").wait_for(state="visible")
        assert not no_map.locator("#mapStage").is_visible()
        reachable(no_map, "#placeFieldB")
        no_map.locator("#placeFieldB").click()
        assert no_map.locator("#form").is_visible()
        reachable(no_map, "#methods button:last-child")
        no_map.close()
        assert not errors, errors
        print(name + ": home/map isolation, 10 viewport sizes, reachable payment/navigation, Home scroll, complete printed receipt, active-trip return, queued/stale cancellation, long content, vehicle details, and map/error/photo fallback passed")
    finally:
        context.close()
        browser.close()


class QuietHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        # The build packages our real, offline Mati street tiles separately from
        # web/. Preview them in the visual capture without allowing internet or
        # changing the existing Map V2 renderer. Normal test runs stay isolated.
        if os.environ.get("MW_REFERENCE_SHOTS") and path.startswith("/mati/"):
            tiles = (ROOT / "out" / "official" / "mati").resolve()
            tile = (tiles / path.split("?", 1)[0][len("/mati/"):]).resolve()
            if tile.is_relative_to(tiles):
                return str(tile)
        return super().translate_path(path)

    def copyfile(self, source, outputfile):
        # The renderer cancels obsolete tile downloads while zooming/resizing.
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "web")))
    origin = "http://127.0.0.1:" + str(server.server_port)
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            for name in os.environ.get("MW_UI_BROWSERS", "chromium,webkit").split(","):
                run(getattr(playwright, name), name, origin)
    finally:
        server.shutdown()
