"""Synthetic passenger UI regression checks against a local static server only.

Run: python tests/discovery-ui.py
No request reaches a real account, database, map or payment service.
"""
import os
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright, expect

ORIGIN = ""
POLICY = {"periodDays": 30, "minimumRating": 4.8, "minimumRatings": 10,
          "maxVisibleSponsored": 1, "maxActivePerVehicle": 5,
          "rotationPeriodSeconds": 300, "matchingDistanceBandMeters": 250,
          "testCreditsOnly": True}
PASSENGER = {"role": "passenger", "name": "Pat Test", "approved": True,
             "register": False, "history": []}
CAR = {"ref": "paid-test", "driver": "Mika Test", "make": "Toyota", "model": "Vios",
       "year": 2024, "color": "Blue", "seats": 4, "v": 0, "rating": 4.95,
       "votes": 40, "sponsored": True, "monthlyTopRated": True,
       "monthlyRating": 4.95, "monthlyVotes": 20, "status": "Online"}
EARNED = {**CAR, "ref": "earned-test", "driver": "Alex Test", "sponsored": False}


def trusted_device(browser):
    """Run built assets over an intercepted HTTPS origin, with no external requests."""
    from urllib.parse import urlsplit
    base = Path(__file__).resolve().parents[1] / "out/pages"
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    selector = "mwp." + "a" * 32
    requests = []

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "app.test":
            return route.abort()
        if url.path == "/api/pilot":
            body = route.request.post_data_json
            requests.append((body, route.request.headers.get("authorization")))
            if body["op"] == "signin":
                return route.fulfill(json={"token": selector, "role": "passenger"})
            return route.fulfill(status=401, json={"error": "Expired"})
        file = base / (url.path.lstrip("/") or "index.html")
        if file.is_file() and file.resolve().is_relative_to(base):
            return route.fulfill(path=str(file))
        return route.fulfill(status=404, body="")

    ctx.route("**/*", serve)
    page = ctx.new_page()
    for path in ["/driver/index.html", "/"]:
        page.goto("https://app.test"+path+"?login=1")
        page.wait_for_selector("#rememberLabel")
        assert page.locator("#signinProfile svg").count() == 3
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.evaluate("getComputedStyle(document.querySelector('#login'),'::before').backgroundImage.includes('mati-login.webp')")
        page.evaluate("async()=>{const i=new Image();i.src='/mati-login.webp';await i.decode()}")
        # A 430 x 932 phone with browser controls has about 751px usable height.
        for width, height in [(430,751),(430,761),(375,667),(320,568),(390,844)]:
            page.set_viewport_size({"width":width,"height":height})
            layout = page.evaluate("""() => {
                const login = document.querySelector('#login')
                const art = getComputedStyle(login,'::before')
                const title = getComputedStyle(document.querySelector('#accountTitle'))
                return [parseFloat(art.width),parseFloat(art.height),login.clientWidth,
                        document.documentElement.scrollWidth,innerWidth,
                        document.querySelector('#enter').getBoundingClientRect().bottom,
                        parseFloat(title.letterSpacing)||0]
            }""")
            w,h,container,scroll,viewport,bottom,spacing = layout
            assert abs(w-container)<1 and abs(h-w*376/852)<1, layout
            assert scroll<=viewport and spacing>=0,layout
            if height>=751:
                assert bottom<=height,layout
        print("Full-width login layout passed",path)
        toggle = page.get_by_role("switch", name="Keep me signed in")
        expect(toggle).not_to_be_checked()
        row = page.locator("#rememberLabel").bounding_box()
        assert row["height"] >= 44
        page.touchscreen.tap(row["x"]+25,row["y"]+16)
        expect(toggle).to_be_checked()
        assert page.evaluate("getComputedStyle(document.querySelector('.trustTrack'),'::before').transform !== 'none'")
        page.touchscreen.tap(row["x"]+row["width"]-22,row["y"]+24)
        expect(toggle).not_to_be_checked()
        toggle.focus()
        page.keyboard.press("Space")
        expect(toggle).to_be_checked()
        page.click("#switchAuth")
        assert not toggle.is_visible()
        page.click("#switchAuth")
        assert toggle.is_visible() and not toggle.is_checked()
        page.click("#reveal")
        assert page.locator("#pass").get_attribute("type") == "text"
        page.click("#reveal")
        assert page.locator("#pass").get_attribute("type") == "password"
    print("Both login pages passed trusted-device touch, keyboard and reset checks")

    assert not page.is_checked("#rememberDevice")
    page.check("#rememberDevice")
    page.fill("#mobile", "09000000000")
    page.fill("#pass", "synthetic test passphrase")
    page.click("#enter")
    page.wait_for_function("document.getElementById('authError').textContent.includes('again')")
    assert requests[0][0]["remember"] and requests[0][0]["browserSession"]
    assert requests[1][1] == "Bearer " + selector
    assert page.evaluate("localStorage.getItem('mw.remember.passenger')") is None
    page.evaluate("value=>{portalSessions.put('passenger',value);portalSessions.activate('passenger')}", selector)
    page.close()
    reopened = ctx.new_page()
    reopened.goto("https://app.test/")
    reopened.wait_for_function("document.getElementById('authError').textContent.includes('again')")
    assert len(requests) == 3 and requests[-1][1] == "Bearer " + selector
    assert reopened.evaluate("localStorage.getItem('mw.remember.passenger')") is None
    ctx.close()


def session_tabs(browser):
    from urllib.parse import urlsplit
    root = Path(__file__).resolve().parents[1] / "out/pages"
    ctx = browser.new_context()
    selectors = {"driver": "mwt." + "d"*32, "passenger": "mwt." + "a"*32, "admin": "mwa." + "b"*32}
    calls = []
    expired = False
    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "app.test":
            return route.abort()
        if url.path in ("/api/pilot", "/admin/placements"):
            body = route.request.post_data_json
            role = body.get("role", "admin")
            auth = route.request.headers.get("authorization")
            calls.append((role, body["op"], auth))
            if body["op"] == "signin":
                return route.fulfill(json={"token":selectors["passenger"], "role":"passenger"})
            if role == "admin":
                if not expired:
                    return route.fulfill(json={"drivers":[],"accounts":[],"rides":[],"wallet":[],"events":[],
                        "passengers":0,"active":0,"rate":10,"rev":0,"totals":[0,0,0],"recent":[],
                        "rideActivity":[],"remaining":899000,"tariffPolicies":{"active":[],"drafts":[],"history":[]}})
                return route.fulfill(status=403,json={"error":"Expired"})
            return route.fulfill(json={**PASSENGER,"role":role,"online":False,"vehicle":0,"balance":0})
        file = root / url.path.lstrip("/")
        if file.is_dir():
            file = file / "index.html"
        if file.is_file() and file.resolve().is_relative_to(root):
            return route.fulfill(path=str(file))
        return route.fulfill(status=404,body="")
    ctx.route("**/*",serve)
    first = ctx.new_page()
    first.goto("https://app.test/?login=1")
    first.fill("#mobile","09000000000")
    first.fill("#pass","synthetic test passphrase")
    first.click("#enter")
    first.wait_for_function("()=>t?.role==='passenger'")
    first.evaluate("s=>{portalSessions.put('driver',s.driver);portalSessions.put('admin',s.admin)}",selectors)
    for role, path in [("driver","/driver/"),("passenger","/passenger/index.html")]:
        other = ctx.new_page()
        other.goto("https://app.test"+path)
        other.wait_for_function("r=>t?.role===r",arg=role)
        other.reload()
        other.wait_for_function("r=>t?.role===r",arg=role)
        assert calls.count((role,"get","Bearer "+selectors[role])) >= 2
    admin = ctx.new_page()
    admin.goto("https://app.test/admin/")
    admin.locator("#lock").wait_for()
    admin.reload()
    admin.locator("#lock").wait_for()
    expired = True
    admin.reload()
    admin.wait_for_function("()=>!portalSessions.read('admin')")
    assert ("admin","list","Bearer "+selectors["admin"]) in calls
    first.evaluate("()=>portalSessions.end('passenger',token)")
    other.wait_for_url("https://app.test/passenger/index.html?login=1")
    assert other.evaluate("portalSessions.read('driver')")==selectors["driver"]
    ctx.close()


def pwa_session_reopen(browser):
    """A fresh PWA process restores only server-verified persistent sessions.

    Sign in through the real controls, close the entire browser context, then
    transfer cookies and localStorage into a new one. sessionStorage is never
    transferred. All HTTPS responses and accounts below are synthetic.
    """
    import time
    from urllib.parse import urlsplit

    root = Path(__file__).resolve().parents[1] / "out/pages"
    origin = "https://pwa-session.test"
    selectors = {"passenger": "mwp." + "a" * 32, "driver": "mwp." + "d" * 32}
    secrets = {"passenger": "e" * 32, "driver": "f" * 32}
    state = {"failure": None, "requests": []}

    def serve(route):
        url = urlsplit(route.request.url)
        if url.hostname != "pwa-session.test":
            return route.abort()
        if url.path == "/api/pilot":
            body = route.request.post_data_json
            op = body["op"]
            role = body.get("choice") if op == "signin" else body.get("role")
            headers = route.request.all_headers()
            state["requests"].append((op, role))
            if op == "signin":
                assert body.get("remember") is True and body.get("browserSession") is True
                assert body.get("trustedDays") == 30
                assert role in selectors
                return route.fulfill(json={"token": selectors[role], "role": role}, headers={
                    "Set-Cookie": "__Host-mw-" + selectors[role][4:] + "=" + secrets[role]
                    + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000",
                })
            if state["failure"] == "cookie_delay" and op == "get":
                assert body.get("renewTrusted") is True
                state["failure"] = None
                return route.fulfill(status=401, json={"error":"Sign in again.","code":"missing_cookie"})
            if state["failure"] == "denied" and op == "get":
                return route.fulfill(status=403, json={"error": "Request blocked"})
            if state["failure"] == "network" and op == "get":
                return route.abort()
            authorized = role in selectors and headers.get("authorization") == "Bearer " + selectors[role]
            # WebKit pauses intercepted requests before exposing their Cookie
            # header. Gate the fixture on the real browser cookie jar instead.
            cookies = route.request.frame.page.context.cookies(origin)
            authorized = authorized and any(
                c["name"] == "__Host-mw-" + selectors[role][4:] and c["value"] == secrets[role]
                for c in cookies
            )
            if not authorized or state["failure"] == "revoked":
                return route.fulfill(status=401, json={"error": "Sign in again."})
            if op == "logout":
                return route.fulfill(json={}, headers={
                    "Set-Cookie": "__Host-mw-" + selectors[role][4:] + "=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0",
                })
            if op == "preview":
                return route.fulfill(json={"available": None, "choices": [], "sponsored": [], "monthlyTopRated": []})
            if op in ("previous", "nearby"):
                return route.fulfill(json={"drivers": []})
            assert op == "get", "Unexpected synthetic operation: " + op
            return route.fulfill(json={**PASSENGER, "role": role, "name": "Reopen Test",
                                       "online": False, "vehicle": 0, "balance": 0, "currentRate": 10})
        file = root / (url.path.lstrip("/") or "index.html")
        if file.is_dir():
            file = file / "index.html"
        if file.is_file() and file.resolve().is_relative_to(root):
            return route.fulfill(path=str(file))
        return route.fulfill(status=404, body="")

    def context(saved=None):
        ctx = browser.new_context(viewport={"width": 390, "height": 844},
                                  is_mobile=True, has_touch=True,
                                  **({"storage_state": saved} if saved else {}))
        ctx.set_default_timeout(5000)
        ctx.route("**/*", serve)
        ctx.add_init_script("""Object.defineProperty(navigator,'standalone',{get:()=>true});
            window.sessionStorageAtLaunch=sessionStorage.length;""")
        return ctx

    def signin(ctx, role):
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.goto(origin + "/?login=1&profile=" + role)
        page.locator("#mobile").wait_for(state="visible")
        page.fill("#mobile", "09000000000")
        page.fill("#pass", "synthetic test passphrase")
        page.check("#rememberDevice")
        page.click("#enter")
        page.wait_for_function("role=>typeof t!=='undefined' && t?.role===role", arg=role)
        page.locator("#app").wait_for(state="visible")
        return page

    saved_by_role = {}
    for role in ("passenger", "driver"):
        ctx = context()
        page = signin(ctx, role)
        saved = ctx.storage_state()
        cookie = next(c for c in saved["cookies"] if c["name"] == "__Host-mw-" + selectors[role][4:])
        assert cookie["secure"] and cookie["httpOnly"] and cookie["sameSite"] == "Strict"
        assert cookie["expires"] > time.time() + 29 * 86400
        saved_by_role[role] = saved
        ctx.close()
        state["failure"] = "cookie_delay"
        reopened = context(saved)
        page = reopened.new_page()
        page.set_default_timeout(5000)
        page.goto(origin + "/")
        page.wait_for_function("role=>t?.role===role", arg=role)
        assert page.evaluate("sessionStorageAtLaunch") == 0
        assert not page.locator("#auth").is_visible()
        assert ("get", role) in state["requests"]
        # A temporary storage read error on foregrounding must not be treated
        # as a sign-out from another tab. The current API cookie remains valid.
        page.evaluate("""() => {
            const storage=localStorage;
            Object.defineProperty(window,'localStorage',{configurable:true,
                get(){throw new DOMException('Temporarily blocked','SecurityError')}});
            document.dispatchEvent(new Event('visibilitychange'));
            Object.defineProperty(window,'localStorage',{configurable:true,get:()=>storage});
        }""")
        page.wait_for_function("role=>t?.role===role&&!busy", arg=role)
        assert not page.locator("#auth").is_visible()
        assert page.evaluate("role=>portalSessions.read(role)", role) == selectors[role]
        reopened.close()

    # Old installations have no last-role hint; a driver-only remembered
    # session must still be found when the unified manifest starts at '/'.
    legacy = saved_by_role["driver"]
    for item in legacy["origins"]:
        item["localStorage"] = [entry for entry in item["localStorage"] if entry["name"] != "mw.lastRole"]
    ctx = context(legacy)
    page = ctx.new_page()
    page.goto(origin + "/")
    page.wait_for_function("()=>t?.role==='driver'")
    ctx.close()

    # With both valid roles, return to the one the person last signed into.
    # Deliberate sign-out must not silently open the other saved account.
    ctx = context()
    signin(ctx, "passenger").close()
    page = signin(ctx, "driver")
    saved = ctx.storage_state()
    ctx.close()
    ctx = context(saved)
    page = ctx.new_page()
    page.goto(origin + "/")
    page.wait_for_function("()=>t?.role==='driver'")
    page.locator('#dock [aria-label="Profile"]').click()
    assert page.locator("#sheet .exit").count() == 1
    button = page.locator("#sheet").get_by_role("button", name="Sign out", exact=True)
    page.once("dialog", lambda d: d.dismiss())
    button.click()
    assert page.locator("#sheet").is_visible()
    before = len(state["requests"])
    page.once("dialog", lambda d: d.accept())
    button.click()
    page.locator("#mobile").wait_for(state="visible")
    assert [x for x in state["requests"][before:] if x[0].startswith("logout")] == [
        ("logout", "passenger"), ("logout", "driver")]
    signed_out = ctx.storage_state()
    ctx.close()
    ctx = context(signed_out)
    page = ctx.new_page()
    page.goto(origin + "/")
    page.locator("#mwBoot").wait_for(state="detached")
    assert not page.locator("#app").is_visible()
    assert page.evaluate("token") == ""
    ctx.close()

    # Explicit login/profile selection must not be overridden by saved state.
    for query in ("?login=1", "?login=1&profile=passenger", "?profile=passenger"):
        ctx = context(saved_by_role["driver"])
        page = ctx.new_page()
        before = len(state["requests"])
        page.goto(origin + "/" + query)
        page.locator("#mwBoot").wait_for(state="detached")
        assert urlsplit(page.url).path == "/"
        assert not page.locator("#app").is_visible()
        assert state["requests"][before:] == []
        ctx.close()

    # A healthy pending verification must not be presented as a failure.
    ctx = context(saved_by_role["passenger"])
    page = ctx.new_page()
    page.add_init_script("""{
        const send = window.fetch
        window.restoreAttempts = 0
        window.fetch = (url, options) => {
            if (url !== '/api/pilot' || JSON.parse(options.body).op !== 'get') return send(url, options)
            window.restoreAttempts++
            return new Promise((resolve,reject) =>
                options.signal.addEventListener('abort', () => reject(new Error('timed out'))))
        }
    }""")
    page.goto(origin + "/")
    page.wait_for_function("()=>window.mwAppResourcesReady && busy")
    assert page.locator("#mwBoot a:visible").count() == 0
    assert not page.locator("#app").is_visible()
    page.locator("#mwBoot .mw-signin").wait_for(state="visible",timeout=6500)
    assert page.evaluate("window.restoreAttempts") == 1
    assert page.locator("#mwBoot a").first.is_hidden()
    page.locator("#mwBoot .mw-signin").click()
    page.locator("#mobile").wait_for(state="visible")
    assert page.evaluate("portalSessions.read('passenger')") == selectors["passenger"]
    ctx.close()

    # Reconnection preserves the existing credential; a real 401 clears it.
    for role in ("passenger", "driver"):
        state["failure"] = "network"
        ctx = context(saved_by_role[role])
        page = ctx.new_page()
        page.goto(origin + "/")
        page.wait_for_function("()=>typeof busy!=='undefined'&&!busy&&syncFailures>0")
        assert page.evaluate("role=>portalSessions.read(role)", role) == selectors[role]
        assert not page.locator("#auth").is_visible()
        assert page.locator("#mwBoot").is_visible()
        assert page.locator("#mwBoot .mw-signin").is_visible()
        page.evaluate("window.restoreProbe = 1")
        state["failure"] = "denied"
        page.get_by_text("Try again",exact=True).first.click()
        assert page.evaluate("window.restoreProbe === 1")
        page.wait_for_function("()=>!busy&&syncFailures>=2")
        assert page.evaluate("role=>portalSessions.read(role)", role) == selectors[role]
        assert not page.locator("#app").is_visible()
        state["failure"] = None
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_function("role=>t?.role===role", arg=role)
        # A background refresh in the old page must not consume the 401
        # before reload. Revoke only after the old process is fully closed.
        restored = ctx.storage_state()
        ctx.close()
        state["failure"] = "revoked"
        ctx = context(restored)
        page = ctx.new_page()
        with page.expect_response(lambda r: r.url == origin + "/api/pilot" and r.status == 401
                                  and r.request.post_data_json.get("op") == "get"
                                  and r.request.post_data_json.get("role") == role):
            page.goto(origin + "/")
        page.wait_for_function("()=>document.querySelector('#authError').textContent.includes('again')")
        assert not page.locator("#app").is_visible()
        assert page.evaluate("role=>portalSessions.read(role)", role) == ""
        ctx.close()
        state["failure"] = None
    print("PWA remembered Passenger/Driver sessions survive cold reopen; explicit sign-out and server validation PASS")


def run(engine, name):
    binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
    browser = engine.launch(**({"executable_path": binary} if binary else {}))
    trusted_device(browser)
    session_tabs(browser)
    pwa_session_reopen(browser)
    ctx = browser.new_context(viewport={"width": 390, "height": 844},
                              is_mobile=True, has_touch=True)
    ctx.add_init_script("sessionStorage.setItem('mwPilot:passenger','synthetic-old-session')")
    ctx.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
    errors, requests, held, held_previous, held_get = [], [], [], [], []
    mode = {"error": False, "hold": False, "hold_previous": False, "legacy": False,
            "many_ads": False, "empty_ads": False, "missing_ads": False, "expired_ad": False, "tariff": False}

    def payload(body, auth):
        if auth.endswith("synthetic-new-session"):
            rows = []
        elif mode["legacy"]:
            rows = [{**CAR, "sponsored": False, "monthlyTopRated": False, "badge": "Top rated"}]
        else:
            rows = [EARNED, CAR]
            if mode["many_ads"]:
                rows += [{**CAR, "ref": "extra-ad-" + str(i),
                          "driver": "Advertiser " + str(i), "monthlyTopRated": False}
                         for i in range(9)]
        target = body.get("target")
        if mode["expired_ad"]:
            rows = [{**c, "sponsored": False} if c["ref"] == CAR["ref"] else c for c in rows]
        available = next((c for c in rows if not target or c["ref"] == target), None)
        if body.get("favorite"):
            available = {**available, "preferred": True} if available else None
        result = {"available": available, "choices": rows,
                  "sponsored": [] if mode["empty_ads"] else [c for c in rows if c["sponsored"]],
                  "monthlyTopRated": [c for c in rows if c["monthlyTopRated"]],
                  "discoveryPolicy": POLICY}
        if mode["tariff"]:
            result.update({"tariffVersion": "approved-1", "tariffRev": 7})
        if mode["missing_ads"]:
            del result["sponsored"]
        return result

    def api(route):
        body = route.request.post_data_json
        auth = route.request.headers.get("authorization", "")
        requests.append(body)
        if body["op"] == "get":
            if mode.get("hold_get"):
                held_get.append(route)
            elif mode.get("wrong_role"):
                route.fulfill(json={**PASSENGER, "role": "driver"})
            else:
                route.fulfill(json=PASSENGER)
        elif body["op"] == "preview":
            if mode["hold"] and auth.endswith("synthetic-old-session"):
                held.append((route, payload(body, auth)))
            elif mode["error"]:
                route.fulfill(status=503, json={"error": "Synthetic unavailable service"})
            else:
                route.fulfill(json=payload(body, auth))
        elif body["op"] == "fareQuote":
            route.fulfill(json={"fare":26,"minutes":10,"tariff":{"meters":5000,"tier":2,"basis":"trip"},
                                "priceQuote":{"version":"approved-1","rev":7,"expires":4102444800000,"sig":"synthetic"}})
        elif body["op"] == "nearby":
            route.fulfill(json={"drivers": []})
        elif body["op"] == "previous":
            rows = [] if auth.endswith("synthetic-new-session") else [{**CAR, "link": "old-driver-link", "preferred": True}]
            result = {"drivers": rows}
            if mode["hold_previous"] and auth.endswith("synthetic-old-session"):
                held_previous.append((route, result))
            else:
                route.fulfill(json=result)
        elif body["op"] in ("request","requestTestRide"):
            if mode.get("reject_booking"):
                route.fulfill(status=409, json={"error": "Driver unavailable. Select again."})
            else:
                route.fulfill(json={**PASSENGER, "trip": {**body, "id": "synthetic-ride",
                                   "s": 1, "fare": 85, "minutes": 7,
                                   **({"search":{"elapsed":42,"radius":3,"waiting":True}} if body.get("progressive") else {})}})
        else:
            route.fulfill(json=PASSENGER)

    ctx.add_init_script("""Object.defineProperty(navigator,'geolocation',{value:{
         getCurrentPosition(ok){setTimeout(()=>ok({timestamp:Date.now(),
           coords:{latitude:6.9512637,longitude:126.2110057,accuracy:14}}),0)}
    }})""")
    ctx.route(ORIGIN + "/api/pilot", api)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("dialog", lambda d: d.accept())
    # Keep the failure in place across browser retries and speculative loads.
    p.route("**/rides.js*", lambda route: route.fulfill(status=503, content_type="application/javascript", body=""))
    p.goto(ORIGIN + "/passenger/")
    retry = p.locator("#mwBoot a")
    retry.wait_for(state="visible", timeout=5000)
    assert not p.locator("#auth").is_visible()
    assert not requests, (name, requests, errors)
    p.unroute("**/rides.js*")
    assert "passengerHome" not in p.locator("#alert").text_content()
    # A restored account can respond before the last passenger script arrives.
    delayed = []
    p.route("**/rides.js*", lambda route: delayed.append(route))
    p.wait_for_function("document.querySelector('#mwBoot a')?.dataset.bootReady === '1'")
    with p.expect_navigation(wait_until="commit"):
        retry.click(no_wait_after=True)
    p.wait_for_function("typeof call === 'function' && typeof passengerHome === 'undefined'", polling=100)
    p.wait_for_timeout(350)
    assert not requests, (name, "Passenger session started before rides.js", requests, p.locator("#alert").text_content())
    assert len(delayed) == 1
    delayed.pop().continue_()
    p.wait_for_load_state("domcontentloaded")
    p.unroute("**/rides.js*")
    p.click('#app[data-booking="0"] #go')
    p.click('#app[data-booking="1"] #go')
    p.locator("#sponsoredDrivers .featuredDriver").wait_for()
    assert p.locator("#sponsoredDrivers .featuredDriver").count() == 1
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 2
    assert "Sponsored · Ad" in p.locator("#sponsoredDrivers").inner_text()
    assert "High rating maintained for a full month" in p.locator("#monthlyDrivers").inner_text()
    assert "Sponsored" not in p.locator("#monthlyDrivers").inner_text()
    assert "at least 10 verified" in p.locator("#monthlyRules").text_content()
    assert "Alex Test" in p.locator("#suggestion").inner_text()
    assert p.evaluate("!!($('pastDrivers').compareDocumentPosition($('driverDiscovery')) & Node.DOCUMENT_POSITION_FOLLOWING)")
    assert p.evaluate("!!($('monthlyDrivers').compareDocumentPosition($('sponsoredDrivers')) & Node.DOCUMENT_POSITION_FOLLOWING)")
    # Even an older response with ten ads cannot crowd out the earned section.
    mode["many_ads"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#sponsoredDrivers .featuredDriver").count() == 1
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 2
    assert "Alex Test" in p.locator("#monthlyDrivers").inner_text()
    assert "Alex Test" in p.locator("#suggestion").inner_text()
    # Only the server may select the ad. Empty or missing slots stay empty even
    # when organic results include drivers who have an active campaign.
    mode["empty_ads"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#sponsoredDrivers .featuredDriver").count() == 0
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 2
    assert not p.locator('[data-placement="sponsored"]').is_visible()
    assert p.locator('[data-placement="monthly"]').is_visible()
    assert p.locator("#refreshDiscovery").is_visible()
    mode["empty_ads"] = False
    mode["missing_ads"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#sponsoredDrivers .featuredDriver").count() == 0
    mode["missing_ads"] = mode["many_ads"] = False
    p.evaluate("suggestions(true)")
    for width in (320, 390, 768):
        p.set_viewport_size({"width": width, "height": 844})
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
    p.set_viewport_size({"width": 390, "height": 844})
    # Same results during a quiet refresh retain the same focused card node.
    button = p.locator("#sponsoredDrivers .featuredAction")
    button.evaluate("e => { e.dataset.retained='yes'; e.focus(); }")
    p.evaluate("suggestions(true)")
    assert p.locator("#sponsoredDrivers .featuredAction").get_attribute("data-retained") == "yes"
    assert p.evaluate("document.activeElement.dataset.retained === 'yes'")
    mode["error"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#driverDiscovery .featuredDriver").count() == 0
    assert "Could not update drivers" in p.locator("#discoveryNotice").inner_text()
    assert p.locator("#driverDiscovery .discoveryEmpty").count() == 1
    assert not p.locator('[data-placement="sponsored"]').is_visible()
    assert not p.locator('[data-placement="monthly"]').is_visible()
    mode["error"] = False
    mode["legacy"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 0
    assert not p.locator('[data-placement="monthly"]').is_visible()
    assert not p.locator("#discoveryNotice").is_visible()
    assert p.locator("#discoveryRules summary").is_visible()
    mode["legacy"] = False
    p.evaluate("suggestions(true)")
    # An old passenger's late response must never populate the new session.
    mode["hold"] = True
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "preview"):
        p.evaluate("void suggestions(true)")
    p.evaluate("token='synthetic-new-session'; suggestions(true)")
    assert len(held) == 1
    held[0][0].fulfill(json=held[0][1])
    p.wait_for_function("homeRequest === ''")
    assert p.locator("#driverDiscovery .featuredDriver").count() == 0
    assert "Mika Test" not in p.locator("#driverDiscovery").inner_text()
    mode["hold"] = False
    p.evaluate("token='synthetic-old-session'; suggestions(true)")
    # A sponsored-card entry is disclosed in details. Choosing any nearby
    # driver from that view must not silently target the advertiser.
    p.locator("#sponsoredDrivers .featuredAction").click()
    p.wait_for_function("confirmedCar?.ref === 'paid-test'")
    assert p.locator("#driverInfo .detailAdLabel").inner_text() == "Sponsored · Ad"
    assert "Top rated for 30 days" in p.locator("#driverInfo").inner_text()
    # Disclosure records the ad origin, including while checking and after
    # expiry or an availability error. It must not assert a renewed campaign.
    mode["expired_ad"] = mode["hold"] = True
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "preview"):
        p.evaluate("displayRide(choice)")
    assert p.locator("#rideDetails").get_attribute("data-availability") == "checking"
    assert p.locator("#driverInfo .detailAdLabel").inner_text() == "Sponsored · Ad"
    mode["hold"] = False
    held[-1][0].fulfill(json=held[-1][1])
    p.wait_for_function("confirmedCar?.ref === 'paid-test' && confirmedCar.sponsored === false")
    assert p.locator("#driverInfo .detailAdLabel").inner_text() == "Sponsored · Ad"
    assert "Opened from a sponsored placement" in p.locator("#driverInfo").inner_text()
    mode["error"] = True
    p.evaluate("displayRide(choice)")
    p.wait_for_function("$('rideDetails').dataset.availability === 'error'")
    assert p.locator("#driverInfo .detailAdLabel").inner_text() == "Sponsored · Ad"
    assert p.locator("#rdBook").is_disabled()
    mode["error"] = False
    p.evaluate("displayRide(choice)")
    p.wait_for_function("confirmedCar?.ref === 'paid-test' && confirmedCar.sponsored === false")
    mode["expired_ad"] = False
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "request") as any_booking:
        p.click("#anyDriver")
    assert any_booking.value.post_data_json["target"] is None
    assert any_booking.value.post_data_json["progressive"] is True
    p.locator("#selectionActions").get_by_text("Within 3 km").wait_for(timeout=4000)
    assert p.locator("#cancel").inner_text().lower() == "cancel search"
    assert any_booking.value.post_data_json["pin"] == [6.9512637,126.2110057]
    p.reload()
    p.click('#app[data-booking="0"] #go')
    p.click('#app[data-booking="1"] #go')
    p.locator("#sponsoredDrivers .featuredDriver").wait_for()
    # The same driver's earned/organic entry is not falsely labeled an ad.
    p.locator('#monthlyDrivers [data-driver-ref="paid-test"] button').click()
    p.wait_for_function("confirmedCar?.ref === 'paid-test'")
    assert p.locator("#driverInfo .detailAdLabel").count() == 0
    assert "Top rated for 30 days" in p.locator("#driverInfo").inner_text()
    p.click("#rdBack")
    p.wait_for_function("!$('rideDetails').open && wantedPlacement === ''")
    # Favorite requests use the same server price, not the old local estimate.
    mode["tariff"] = True
    p.click("#pastDrivers")
    p.get_by_text("Request favorite", exact=True).click()
    p.wait_for_function("confirmedCar?.ref === 'paid-test' && favoriteMode")
    assert "No automatic reassignment" in p.locator("#driverInfo").inner_text()
    assert p.locator("#rdBook").is_disabled()
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "fareQuote"):
        p.click("#rdFareCheck")
    p.wait_for_function("!$('rdBook').disabled && $('rdCost').textContent === '₱26.00'")
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "request") as favorite_booking:
        p.click("#rdBook")
    assert favorite_booking.value.post_data_json["target"] == "paid-test"
    assert favorite_booking.value.post_data_json["favorite"] is True
    assert favorite_booking.value.post_data_json["priceQuote"]["version"] == "approved-1"
    mode["tariff"] = False
    PASSENGER["controlledBooking"] = True
    p.reload()
    p.click('#app[data-booking="0"] #go')
    p.click('#app[data-booking="1"] #go')
    p.locator("#sponsoredDrivers .featuredDriver").wait_for()
    p.locator('#monthlyDrivers [data-driver-ref="paid-test"] button').click()
    p.wait_for_function("confirmedCar?.ref === 'paid-test'")
    assert "No payment" in p.locator("#rdPay").text_content()
    assert p.locator("#methods button").count() == 0
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "requestTestRide") as controlled:
        p.click("#anyDriver")
    assert controlled.value.post_data_json["method"] == "Test"
    del PASSENGER["controlledBooking"]
    p.reload()
    p.click('#app[data-booking="0"] #go')
    p.click('#app[data-booking="1"] #go')
    p.locator("#sponsoredDrivers .featuredDriver").wait_for()
    # A reopened previous-driver sheet cannot receive the prior passenger's history.
    mode["hold_previous"] = True
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "previous"):
        p.evaluate("void previousDrivers()")
    p.evaluate("$('sheet').close(); token='synthetic-new-session'; previousDrivers()")
    assert len(held_previous) == 1
    held_previous[0][0].fulfill(json=held_previous[0][1])
    p.wait_for_function("$('sheet').textContent.includes('first settled trip')")
    assert "Mika Test" not in p.locator("#sheet").inner_text()
    mode["hold_previous"] = False
    p.evaluate("$('sheet').close(); token='synthetic-old-session'; suggestions(true)")
    p.locator('#monthlyDrivers [data-driver-ref="earned-test"] button').click()
    p.wait_for_function("confirmedCar?.ref === 'earned-test'")
    assert p.locator("#driverInfo").inner_text().find("Alex Test") >= 0
    # A rejected request remains visible and a read reconciles uncertain outcomes.
    mode["reject_booking"] = True
    p.click("#rdBook")
    p.wait_for_function("!bookingPending && $('rdBookingStatus').textContent.includes('Driver unavailable')")
    assert p.locator("#rideDetails").is_visible()
    mode["reject_booking"] = False
    # Hold a background read across the user's confirmed booking tap.
    mode["hold_get"] = True
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "get"):
        p.evaluate("void call('get')")
    p.wait_for_function("busy")
    before = sum(r["op"] == "request" for r in requests)
    p.click("#rdBook")
    p.wait_for_function("bookingPending")
    assert p.locator("#rideDetails").is_visible()
    assert sum(r["op"] == "request" for r in requests) == before
    mode["hold_get"] = False
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "request") as booking:
        held_get.pop().fulfill(json=PASSENGER)
    assert booking.value.post_data_json["target"] == "earned-test"
    p.wait_for_function("!bookingPending && !!t?.trip && !$('rideDetails').open")
    assert sum(r["op"] == "request" for r in requests) == before + 1
    # Fail closed if an authenticated state does not match this portal's role.
    mode["wrong_role"] = True
    p.evaluate("call('get')")
    p.wait_for_function("!token && !t && !$('login').hidden && $('app').hidden")
    assert not errors, errors
    print(name + ": earned-first layout, single server-selected ad, contextual disclosure, independent any-driver choice, mobile layout, stable refresh, error state, legacy rejection, session race and chosen-driver booking passed")
    ctx.close()
    browser.close()


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


if __name__ == "__main__":
    source = Path(__file__).resolve().parents[1] / "web"
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(source)))
    ORIGIN = "http://127.0.0.1:" + str(server.server_port)
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as p:
            for name in os.environ.get("MW_UI_BROWSERS", "chromium,webkit").split(","):
                run(getattr(p, name), name)
    finally:
        server.shutdown()
