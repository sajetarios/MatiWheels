# Run only against a fresh local Pages simulator.
# Use function-form wait predicates so WebKit keeps the production CSP enforced.
import os, sys, secrets, time
from pathlib import Path
from playwright.sync_api import sync_playwright


def now():
    return int(time.time() * 1000)


def run(engine, name, index):
    admin = os.environ["MW_ADMIN_KEY"]
    secret = secrets.token_hex(12)
    mobile = "0900000000" + str(index)
    url = "http://127.0.0.1:8765"
    binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
    opts = {"executable_path": binary} if binary else {}
    browser = engine.launch(**opts)
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        geolocation={"latitude": 6.95, "longitude": 126.21, "accuracy": 15},
        permissions=["geolocation"],
    )
    ctx.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
    ctx.route("https://tiles.openfreemap.org/**", lambda r: r.abort())
    errors = []

    def page(role):
        p = ctx.new_page()
        p.set_default_timeout(15000)
        p.on(
            "response",
            lambda r: (
                errors.append(
                    str(r.status) + " " + str(r.request.post_data_json.get("op"))
                )
                if r.status >= 400 and r.request.method == "POST"
                else None
            ),
        )
        p.on("pageerror", lambda e: errors.append(str(e)))
        p.on("dialog", lambda d: d.accept(mobile if "sign-in mobile" in d.message else "20") if d.type == "prompt" else d.accept())
        if role == "admin":
            p.goto(url + "/admin/")
            p.fill("#key", admin)
            p.click("form button")
            return p
        # Verify the public signup routes separately from the welcome slider.
        p.goto(url + "/join/")
        assert not p.locator("input, form").count()
        assert sorted(p.locator("a").evaluate_all("links => links.map(a => a.getAttribute('href'))")) == sorted([
            "/?login=1", "/?signup=1", "/driver/?signup=1",
            "https://matiwheels.com/#install",
        ])
        assert p.locator('a[href="/?login=1"]').count() == 1
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        path = "/" + role + "/"
        entry = "/" if role == "passenger" else path
        p.locator(f'a[href="{entry}?signup=1"]').click()
        p.wait_for_url(url + entry)
        p.wait_for_selector("#registrationInfo")
        assert p.input_value("#accountRole") == role
        assert "fictional" not in p.locator("#auth").inner_text().lower()
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for selected in [role, "passenger" if role == "driver" else "driver", role]:
            p.select_option("#accountRole", selected)
            assert p.inner_text("#enter") == f"Create {selected} account"
            assert p.is_visible("#approval") == (selected == "driver")
            assert p.is_visible("#launchNote")
            panel = p.locator("#registrationInfo details")
            panel.locator("summary").click()
            assert panel.locator("p").first.is_visible()
            assert p.is_visible("#driverPrivacy") == (selected == "driver")
            assert panel.evaluate("""el => getComputedStyle(el).backgroundColor === 'rgb(242, 245, 238)' &&
                getComputedStyle(el.querySelector('p')).color === 'rgb(66, 75, 68)' &&
                getComputedStyle(el.querySelector('summary')).color === 'rgb(36, 77, 50)'""")
            assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
            panel.locator("summary").click()
        p.click("#switchAuth")
        assert not p.is_visible("#registrationInfo") and not p.is_visible("#launchNote")
        p.evaluate("sessionStorage.clear()")
        p.goto(url + entry)
        assert p.locator("html").get_attribute("data-role") == role
        manifest = p.locator('link[rel="manifest"]').get_attribute("href")
        assert manifest == path + "manifest.webmanifest"
        install = ctx.request.get(url + manifest).json()
        assert install["id"] == "/passenger/" and install["start_url"] == "/"
        assert install["scope"] == "/" and install["name"] == "MatiWheels"
        assert install["display"] == "standalone"
        icon = p.locator('link[rel="apple-touch-icon"]').get_attribute("href")
        assert icon.startswith(path) and ctx.request.get(url + icon).ok
        slider = p.locator("#begin")
        slider.wait_for(state="visible")
        assert p.locator("header strong svg:visible").count() == 1
        assert p.locator(".mwMark:visible").count() == 1
        p.locator(".showcar img").evaluate("img => img.decode()")
        assert p.locator("#existing").evaluate("el => el.getBoundingClientRect().bottom <= innerHeight")
        box = slider.bounding_box()
        x, y = box["x"] + 30, box["y"] + box["height"] / 2
        p.mouse.click(x, y)
        assert slider.is_visible() and slider.get_attribute("aria-valuenow") == "0"
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(x + 30, y, steps=4)
        p.mouse.up()
        assert slider.is_visible() and slider.get_attribute("aria-valuenow") == "0"
        p.mouse.move(x, y)
        p.mouse.down()
        p.mouse.move(box["x"] + box["width"] - 15, y, steps=12)
        p.mouse.up()
        p.locator("#display").wait_for(state="visible")
        assert slider.is_hidden()
        assert p.locator("#accountTitle").inner_text() == ("Become a MatiWheels driver" if role == "driver" else "Ride with MatiWheels")
        if role == "driver":
            # Existing simulator accounts still exercise the full sample review flow.
            api("", op="signup", role="driver", name="Mika", phone=mobile, password=secret, v=0)
            p.click("#switchAuth")
            p.fill("#mobile", mobile)
            p.fill("#pass", secret)
            p.click("#enter")
            return p
        p.fill("#mobile", mobile)
        p.fill("#display", "Pat")
        for field in ["#pass", "#repeat"]:
            p.fill(field, secret)
        p.click("#enter")
        return p

    def api(key, status=200, **payload):
        r = ctx.request.post(
            url + "/api/pilot", headers={"Authorization": "Bearer " + key} if key else {}, data=payload
        )
        assert r.status == status, (payload["op"], r.status, r.json().get("error"))
        return r.json()

    def get(p):
        p.wait_for_function("() => !busy")
        p.evaluate("async()=>{await call('get')}")

    def review(p):
        for stage in ["0","1"]:
            if p.locator("#app").get_attribute("data-booking")==stage:
                p.click("#go")
        assert p.locator("#app").get_attribute("data-booking")=="2"
        go(p)

    def go(p):
        p.wait_for_function("""() => {
            const action = document.querySelector('#go')
            if (busy || action.disabled || action.hidden) return false
            action.click()
            return true
        }""")

    def check_emergency_call(client, on_map=True, driver_overview=False):
        # The reference dashboard keeps the original, single SOS action in
        # its status row; map-first and pre-acceptance placements are unchanged.
        if driver_overview:
            client.locator('#app[data-driver-overview="true"]').wait_for(state="visible")
            shield = client.locator("#driverStatusRow > #safetyShield")
        else:
            shield = client.locator("#mapStage > #safetyShield" if on_map else "#app > #safetyShield")
        shield.wait_for(state="visible")
        assert client.locator("#safetyShield").count() == 1
        assert shield.bounding_box()["width"] >= 44 and shield.bounding_box()["height"] >= 44
        shield.click()
        dialog = client.get_by_role("dialog", name="Ride safety")
        call = dialog.get_by_role("link", name="Call 911")
        assert call.is_visible() and call.get_attribute("href") == "tel:911"
        assert not dialog.locator("[data-send]").is_visible()
        assert not dialog.locator("[data-share]").is_visible()
        assert not dialog.locator("[data-safe]").is_visible()
        dialog.locator("[data-close]").click()

    def step(p, s):
        go(p)
        p.wait_for_function("() => t.trip?.s===" + str(s))

    def chat_action(p, share=False):
        operation = "shareNumber" if share else "message"
        with p.expect_request(lambda r: r.url.endswith("/api/pilot")
                              and r.post_data_json.get("op") == operation):
            # Check idle state and use the real DOM action in one browser task,
            # so a background poll cannot start between the check and submit.
            p.wait_for_function("""share => {
                if (busy) return false
                const sheet = document.querySelector('#sheet')
                if (!sheet?.open || sheet.dataset.page !== 'chat') return false
                const form = sheet.querySelector('form')
                const action = share
                    ? Array.from(sheet.querySelectorAll('button')).find(button =>
                        button.textContent === 'Share my number for calls & SMS')
                    : form?.querySelector('button.primary')
                if (!action?.isConnected || action.disabled) return false
                if (share) action.click()
                else form.requestSubmit(action)
                return true
            }""", arg=share, timeout=15000)

    try:
        d = page("driver")
        d.get_by_text("Fill with sample data").click()
        for _ in range(4):
            d.click("#pending .next")
        d.check("#pending .agree input[type=checkbox]")
        d.click("#pending .next")
        d.wait_for_function("() => t.check.state==='pending'")
        a = page("admin")
        a.locator("#admin-section").select_option("Drivers")
        a.locator('[data-disclosure^="driver-application-"] > summary').first.click()
        a.get_by_text("Approve driver").click()
        a.get_by_text("approved", exact=True).last.wait_for()
        get(d)
        d.wait_for_selector("#app")
        check_emergency_call(d, driver_overview=True)
        if d.locator("#driverOptions").count():
            d.locator("#driverOptions > summary").click()
            d.locator("#driverVehicle > summary").click()
        d.get_by_text("Add vehicle photo", exact=True).click()
        d.locator("input[type=file]").set_input_files(
            str(Path(__file__).resolve().parents[1] / "web/passenger/cityride.webp")
        )
        d.get_by_text("Share vehicle photo", exact=True).click()
        d.wait_for_function("() => !!t.photoTag")
        if d.locator("#driverOptions:not([open])").count():
            d.locator("#driverOptions > summary").click()
        if d.locator("#driverFixedLocation:not([open])").count():
            d.locator("#driverFixedLocation > summary").click()
        d.select_option("#zone", "0")
        d.locator("#manualOnline").click()
        d.wait_for_function("() => t.online")
        assert d.locator("#map").is_visible()
        # A new document must recover the server shift without pressing Go online.
        d.reload()
        d.wait_for_function("() => window.mwAppResourcesReady && t?.online && t.matchingReady")
        assert d.locator("#go").inner_text() == "Go offline"
        assert d.evaluate("t.matchingPoint.length === 2")
        assert d.evaluate("t.matchingSource === 'manual' || (t.matchingSource === 'gps' && t.matchingReady && t.matchingAccuracy <= 100)")
        assert d.get_by_text("Passenger browsing is private.", exact=False).count() >= 1
        d.click("#messagesTab")
        d.get_by_text("No active chat").wait_for()
        d.click("#close")
        a.bring_to_front()
        a.locator("[data-driver-presence]").filter(has_text="Mika · Online").wait_for(timeout=25000)
        a.locator("#admin-section").select_option("Overview")
        assert int(a.locator("[data-online-count]").inner_text()) >= 1
        a.locator("#admin-section").select_option("Drivers")
        d.bring_to_front()
        d.locator("#dock").get_by_role("button", name="Wallet", exact=True).click()
        assert d.locator("#sheet").get_attribute("data-page") == "wallet"
        assert d.locator("#walletBalance").inner_text() == d.evaluate("money(t.balance/100)")
        assert d.locator("#walletRate").inner_text() == d.evaluate("t.currentRate+'%'")
        assert d.locator("[data-sponsorship]").get_attribute("data-sponsorship") == "available"
        assert d.locator(".mwWalletNotice").get_by_text("Non-cash credits only").is_visible()
        assert d.evaluate("document.querySelector('#sheet').scrollWidth <= document.querySelector('#sheet').clientWidth + 1")
        d.get_by_text("Request sponsored placement", exact=False).click()
        d.wait_for_function("() => t.ad?.state==='pending'")
        d.locator("#dock").get_by_role("button", name="Wallet", exact=True).click()
        assert d.locator("[data-sponsorship]").get_attribute("data-sponsorship") == "pending"
        assert d.get_by_text("Withdraw sponsorship request").is_visible()
        d.click("#close")
        # The approval opens a native confirmation dialog. Focus the admin tab first.
        a.bring_to_front()
        # Bringing the tab forward can start a presence read. Finish both
        # reads before clicking controls that are replaced during rendering.
        a.wait_for_function("() => !busy")
        a.get_by_text("Refresh", exact=True).click()
        a.wait_for_function("() => !busy")
        a.locator("#admin-section").select_option("Sponsored")
        a.wait_for_function("() => !busy")
        a.locator("[data-eligibility-review]").get_by_text("Ready to approve", exact=True).wait_for()
        assert a.locator("[data-eligibility-check='noUnfinishedRide']").get_attribute("data-passed") == "true"
        a.get_by_text("approve", exact=True).wait_for(state="visible")
        # WebKit shares the fixture database with Chromium. An older active
        # placement can already show "Until" before this approval commits.
        placements = a.locator("aside").filter(has_text="Until")
        previous_count = placements.count()
        approve = a.get_by_text("approve", exact=True)
        approve.scroll_into_view_if_needed()
        with a.expect_response(lambda r: r.url.endswith("/admin/placements")
                               and r.request.method == "POST"
                               and r.request.post_data_json.get("op") == "approve") as decision:
            approve.click()
        assert decision.value.ok, decision.value.status
        approve.wait_for(state="hidden")
        placements.nth(previous_count).wait_for(state="visible")
        d.bring_to_front()
        get(d)
        d.wait_for_function("() => t.ad?.state==='active'")
        d.locator("#dock").get_by_role("button", name="Wallet", exact=True).click()
        assert d.locator("[data-sponsorship]").get_attribute("data-sponsorship") == "active"
        assert not d.get_by_text("Request sponsored placement", exact=False).count()
        d.click("#close")
        # WebKit timestamps the simulated fix when it is supplied. Driver
        # registration can take longer than the 30-second freshness limit.
        ctx.set_geolocation({"latitude": 6.95, "longitude": 126.21, "accuracy": 15})
        p = page("passenger")
        # Verify the GPS default before explicitly choosing the Baywalk route fixture.
        p.wait_for_function("() => draft?.[0]===6.95 && draft?.[1]===126.21")
        check_emergency_call(p)
        # Enter the booking workspace through the new passenger dashboard.
        p.locator('#app[data-mw-home="overview"] #mwHomeIntro .mw-home-map-link').click()
        assert p.locator('#app[data-mw-home="booking"]').count() == 1
        p.click("#placeFieldA")
        p.fill("#placeSearch input", "Mati Baywalk")
        p.locator(".placeResults button").filter(has_text="Mati Baywalk").first.click()
        assert p.evaluate("draft===null && +$('a').value===0")
        p.click('#app[data-booking="0"] #go')
        p.click('#app[data-booking="1"] #go')
        p.locator("#suggestion").filter(has_text="Mika").wait_for()
        assert "Sponsored" not in p.locator("#suggestion").inner_text()
        p.locator("#sponsoredDrivers .featuredDriver").filter(has_text="Mika").wait_for()
        assert p.locator("#sponsoredDrivers .featuredDriver").count() == 1
        assert "Sponsored · Ad" in p.locator("#sponsoredDrivers").inner_text()
        assert p.evaluate("!!($('monthlyDrivers').compareDocumentPosition($('sponsoredDrivers')) & Node.DOCUMENT_POSITION_FOLLOWING)")
        assert p.locator("#monthlyDrivers .featuredDriver").count() == 0
        assert p.locator('[data-placement="monthly"]').is_hidden()
        assert p.locator('[data-placement="sponsored"]').is_visible()
        # Empty shelves stay out of the booking flow, while the earned-badge
        # requirements remain available through the visible disclosure.
        p.locator("#discoveryRules summary").click()
        assert p.locator("#monthlyRules").is_visible()
        monthly_rules = p.locator("#monthlyRules").inner_text()
        assert "at least 10 verified" in monthly_rules
        assert "30 consecutive days" in monthly_rules
        p.locator("#discoveryRules summary").click()
        p.click("#methods button:nth-child(2)")
        review(p)
        p.wait_for_function('() => confirmedCar?.driver==="Mika"')
        p.wait_for_function("() => document.querySelector('#rdPhoto').naturalWidth>0")
        assert p.locator("#rdVehicleDetails").is_visible()
        assert p.locator("#rdMake").inner_text() == p.evaluate("confirmedCar.make")
        assert p.locator("#rdModel").inner_text() == p.evaluate("confirmedCar.model")
        assert p.locator("#rdColor").inner_text() == p.evaluate("confirmedCar.color")
        assert p.locator("#rdYear").inner_text() == str(p.evaluate("confirmedCar.year"))
        assert "Mika" in p.locator("#driverInfo").inner_text()
        # Pending offers retain the driver's own waiting point only.
        waiting_point = d.evaluate("t.matchingPoint")
        assert len(waiting_point) == 2
        p.click("#rdBook")
        p.wait_for_function("() => t.trip?.s===1")
        get(d)
        assert not d.locator(".mw-guide").count()
        assert not d.locator("#map").is_visible()
        check_emergency_call(d, on_map=False)
        check_emergency_call(p)
        assert d.evaluate("t.matchingPoint") == waiting_point
        assert d.evaluate("!t.trip.pin && t.trip.a===undefined")
        for client in [p, d]:
            assert client.locator("#dock button").count() == 5
            client.click("#messagesTab")
            client.get_by_text("Waiting for acceptance").wait_for()
            assert not client.locator("#sheet input, #sheet a").count()
            client.click("#close")
        step(d, 2)
        d.locator(".mw-stage").filter(has_text="To pickup").wait_for()
        assert d.locator("#map .mw-dot").count() == 2
        assert "Mati Baywalk" in d.locator(".mw-guide").inner_text()
        routes, provider_requests = [], []
        routing_snapshot = None
        ctx.on("request", lambda request: provider_requests.append(request.url)
               if request.url.startswith(("https://api.tomtom.com/", "https://router.project-osrm.org/")) else None)

        def routing_api(route):
            nonlocal routing_snapshot
            request = route.request
            payload = request.post_data_json
            if payload.get("op") != "route" and not (payload.get("op") == "get" and routing_snapshot):
                route.continue_()
                return
            # Real authentication, live GPS and ride-stage validation still run
            # through the local Worker. Only the provider result is synthetic;
            # provider parsing, quota reservation and D1 sharing are tested with
            # actual D1 bindings in the Node routing suite.
            upstream = route.fetch()
            assert upstream.ok, (payload.get("op"), upstream.status)
            response = upstream.json()
            if payload.get("op") == "route":
                assert payload["role"] == "driver" and request.headers["authorization"] == "Bearer " + dk
                assert response.get("routing") is not None
                routes.append(payload)
                stamp = now()
                routing_snapshot = {
                    "status": "ready", "provider": "tomtom", "tripId": payload["id"], "stage": payload["s"],
                    "trafficAware": True, "trafficStale": False, "trafficDelaySeconds": 45,
                    "generatedAt": stamp, "freshUntil": stamp + 90000, "expiresAt": stamp + 600000,
                    "revision": "synthetic-central-route", "retryAfterMs": 90000,
                    "attribution": "Routing © TomTom", "reason": "traffic-aware",
                    "route": {"code": "Ok", "routes": [{
                "geometry": {"coordinates": [[126.21, 6.95], [126.213, 6.952], [126.21707, 6.95012]]},
                "duration": 300, "distance": 1250,
                "legs": [{"steps": [
                    {"name": "Sample Road", "instruction": "Continue on Sample Road", "distance": 1250, "duration": 300,
                     "maneuver": {"type": "depart", "location": [126.21, 6.95]}},
                    {"name": "", "distance": 0, "duration": 0,
                     "maneuver": {"type": "arrive", "location": [126.21707, 6.95012]}}
                ]}]
                    }]},
                }
                response = {"routing": routing_snapshot}
            elif (response.get("trip", {}).get("id") == routing_snapshot["tripId"]
                  and response["trip"]["s"] == routing_snapshot["stage"] and response["trip"].get("live")):
                response["trip"]["routing"] = routing_snapshot
            route.fulfill(response=upstream, json=response)

        ctx.route(url + "/api/pilot", routing_api)
        get(p)
        assert p.locator("#dock [aria-label=Messages]").is_visible()
        assert d.locator("#dock [aria-label=Messages]").is_visible()
        d.click("#dock [aria-label=Profile]")
        other_login = d.get_by_role("link", name="Sign in as Passenger in a new tab")
        assert other_login.is_visible()
        assert other_login.get_attribute("href") == "/?login=1&profile=passenger"
        assert other_login.get_attribute("rel") == "noopener noreferrer"
        d.click("#close")
        p.click("#dock [aria-label=Messages]")
        p.fill("#sheet input", "Waiting by the gate")
        chat_action(p)
        p.get_by_text("Waiting by the gate", exact=False).wait_for()
        get(d)
        badge = d.locator("#dock [data-messages] [data-unread]")
        badge.wait_for(state="visible")
        assert badge.inner_text() == "1"
        d.click("#dock [aria-label=Messages]")
        badge.wait_for(state="hidden")
        d.get_by_text("Waiting by the gate", exact=False).wait_for()
        d.fill("#sheet input", "I see you")
        chat_action(d)
        d.get_by_text("I see you", exact=False).wait_for()
        chat_action(d, share=True)
        d.get_by_text("Stop sharing my number").wait_for()
        get(p)
        p.get_by_text("I see you", exact=False).wait_for()
        assert p.locator("#sheet a").count() == 2
        assert not d.locator("#sheet a").count()
        for client in [p, d]:
            client.click("#close")
        for scheme in ["tel", "sms"]:
            assert p.locator(f'#selectionActions a[href^="{scheme}:"]').get_attribute("href") == scheme + ":+63" + mobile[1:]
        dk = d.evaluate("token")
        pk = p.evaluate("token")
        ride = d.evaluate("t.trip.id")
        for client in [p,d]:
            client.bring_to_front()
            client.get_by_role("button", name="SOS", exact=True).click()
            dialog = client.get_by_role("dialog", name="Ride safety")
            assert dialog.locator("a").get_attribute("href") == "tel:911"
            dialog.locator("[data-send]").click()
            dialog.get_by_text("Server received your SOS", exact=False).wait_for()
            dialog.locator("[data-close]").click()
        a.bring_to_front()
        a.locator("#admin-section").select_option("Safety")
        a.get_by_text(f"{2+index*2} open alerts",exact=True).wait_for()
        a.get_by_role("button", name="Acknowledge").first.click()
        a.get_by_role("button", name="Resolve",exact=True).first.wait_for()
        a.locator("#admin-section").select_option("Compliance")
        a.get_by_text(f"{2+index*2} recorded",exact=False).wait_for()
        sid = secrets.token_hex(16)
        # Exercise the browser location provider, including WebKit timestamp units.
        ctx.set_geolocation({"latitude": 6.95, "longitude": 126.21, "accuracy": 15})
        d.bring_to_front()
        d.click("#startGps")
        d.wait_for_function("() => !!sharing?.sent")
        get(d)
        d.locator(".mw-navstatus").filter(has_text="Route preview").wait_for()
        assert "Mati Baywalk" in d.locator(".mw-instruction").inner_text()
        assert "No road ETA" in d.locator(".mw-distance").inner_text()
        d.locator(".mw-options > summary").click()
        d.get_by_text("Road route", exact=True).click()
        assert not routes
        d.get_by_text("Load route", exact=True).click()
        d.locator(".mw-instruction").filter(has_text="Sample Road").wait_for()
        assert "5 min" in d.locator(".mw-distance").inner_text()
        assert routes == [dict(op="route", role="driver", id=ride, s=2, consent=True, reason="start")]
        assert "TomTom traffic ETA" in d.locator(".mw-traffic-status").inner_text()
        assert "1 min delay at last update" in d.locator(".mw-traffic-status").inner_text()
        get(d)
        get(p)
        assert p.evaluate("t.trip.routing.revision") == d.evaluate("t.trip.routing.revision") == "synthetic-central-route"
        assert "5 min" in p.locator(".mw-distance").inner_text()
        assert "TomTom traffic ETA" in p.locator(".mw-traffic-status").inner_text()
        assert p.locator(".mw-road").is_hidden()
        assert not provider_requests, provider_requests
        assert len(routes) == 1, "Passenger map must consume the shared route without requesting the provider"
        ctx.unroute(url + "/api/pilot", routing_api)
        live = api(pk, op="get", role="passenger")["trip"]["live"]
        assert abs(live["time"] - now()) < 30000 and live["pos"] == [6.95, 126.21]
        with d.expect_response(
            lambda r: r.request.method == "POST"
            and r.request.post_data_json.get("op") == "liveStop"
        ) as stopped:
            d.click("#startGps")
        assert stopped.value.ok
        # Native Android LiveService omits role.
        args = dict(id=ride, sid=sid)
        api(pk, 409, op="liveStart", **args)
        api(dk, op="liveStart", **args)
        api(dk, op="liveFix", pos=[6.95, 126.21], accuracy=15, time=now(), **args)
        assert api(pk, op="get", role="passenger")["trip"]["live"]["accuracy"] == 15
        api(dk, op="liveStop", **args)
        assert "live" not in api(pk, op="get", role="passenger")["trip"]
        a.locator("#admin-section").select_option("Rides")
        a.get_by_text("Refresh", exact=True).click()
        a.locator("section").filter(has_text="Accepted").first.wait_for()
        for s in [3, 4, 5]:
            step(d, s)
            if s == 4:
                # Check the passenger UI, not only the API, during On trip.
                api(dk, op="liveStart", **args)
                get(p)
                assert "Getting a GPS fix" in p.inner_text("#liveStatus")
                api(dk, op="liveCheck", weak=True, **args)
                get(p)
                assert "too imprecise" in p.inner_text("#liveStatus")
                assert not p.evaluate("t.trip.live || t.trip.sid")
                api(dk, op="liveFix", pos=[6.95,126.21], accuracy=12, time=now(), **args)
                get(p)
                assert "Live GPS" in p.inner_text("#liveStatus")
                assert p.locator("#map .vehicle-dot").count() == 1
                assert p.locator("#centerCar").is_visible()
                api(dk, op="liveStop", **args)
                get(p)
                assert p.locator("#map .vehicle-dot").count() == 0
                assert "No live location" in p.inner_text("#liveStatus")
                if name == "webkit":
                    # Desktop Chromium driver to mobile WebKit passenger.
                    desktop_binary = os.environ.get("MW_CHROME")
                    desktop = pw.chromium.launch(**({"executable_path": desktop_binary} if desktop_binary else {}))
                    try:
                        pc = desktop.new_context(
                            permissions=["geolocation"],
                            geolocation={"latitude":6.95,"longitude":126.21,"accuracy":450})
                        pc.route("https://**/*", lambda r: r.abort())
                        pc.add_init_script("sessionStorage.setItem('mwPilot:driver','"+dk+"')")
                        driver_tab = pc.new_page()
                        driver_tab.on("dialog", lambda dialog: dialog.accept())
                        driver_tab.goto(url+"/driver/")
                        driver_tab.click("#startGps")
                        driver_tab.locator("#liveStatus").filter(has_text="too imprecise").wait_for()
                        p.bring_to_front()
                        p.locator("#liveStatus").filter(has_text="too imprecise").wait_for(timeout=15000)
                        assert not p.locator("#map .vehicle-dot").count()
                        pc.set_geolocation({"latitude":6.95,"longitude":126.21,"accuracy":15})
                        driver_tab.locator("#liveStatus").filter(has_text="Sharing GPS").wait_for()
                        p.locator("#liveStatus").filter(has_text="Live GPS").wait_for(timeout=15000)
                        assert p.locator("#map .vehicle-dot").count() == 1
                        with driver_tab.expect_response(lambda r: r.request.method=="POST"
                                and r.request.post_data_json.get("op")=="liveStop"):
                            driver_tab.click("#startGps")
                        p.locator("#liveStatus").filter(has_text="No live location").wait_for(timeout=15000)
                        assert not p.locator("#map .vehicle-dot").count()
                        print("Desktop to WebKit GPS recovery PASS",flush=True)
                    finally:
                        desktop.close()
            if s == 5:
                assert not d.locator(".mw-guide").count()
            else:
                guide = d.locator(".mw-guide").text_content()
                assert ("At pickup" if s == 3 else "On trip") in guide
                assert "Mati Public Market" in guide and "Sample Road" not in guide
        get(p)
        p.wait_for_selector("#pay canvas")
        assert p.evaluate("t.trip.qr.length") == 33
        go(p)
        p.wait_for_function("() => !!t.trip.offered")
        # Move before settlement. A new booking must use the new fix.
        ctx.set_geolocation({"latitude": 6.95126, "longitude": 126.21101, "accuracy": 11})
        get(d)
        go(d)
        d.wait_for_function("() => !t.trip")
        api(dk, 409, role="driver", op="confirmPayment", id=ride)
        get(p)
        p.wait_for_function("() => !t.trip")
        p.locator('#sheet[data-page="complete"] #close').click()
        d.locator("#dock [aria-label=Earnings]").click()
        assert "Net" in d.locator(".journey").first.inner_text()
        d.click("#close")
        p.click('#dock [aria-label=History]')
        p.get_by_role('button', name='View Receipt', exact=True).first.click()
        assert ride in p.locator(".paper").text_content()
        p.click("#close")
        p.click("#messagesTab")
        p.get_by_text("No active chat").wait_for()
        assert not p.locator("#sheet input, #sheet a, #rideChat").count()
        p.click("#close")
        p.get_by_role("button", name="Rate your last ride", exact=True).click()
        p.get_by_text("5/5", exact=False).click()
        p.wait_for_function("() => t.history[0].stars===5")
        p.locator("#dock [aria-label=Profile]").click()
        assert "Pat" in p.locator(".identity").inner_text()
        p.locator(".links button").first.click()
        assert "Completed" in p.locator(".journey").inner_text()
        p.get_by_text("View Receipt", exact=True).click()
        paper = p.locator(".paper").text_content()
        for value in [ride, "Pat", "Mika", "PHT", "Mati Baywalk", "Mati Public Market", "₱100", "Confirmed"]:
            assert value in paper, value
        assert "Extra pickup fee" not in paper
        assert p.evaluate("document.querySelector('#sheet').scrollWidth <= document.querySelector('#sheet').clientWidth")
        with p.expect_download() as download:
            p.get_by_text("Download", exact=True).click()
        assert ride in download.value.path().read_text()
        p.get_by_text("← Ride history", exact=True).click()
        p.click("#close")
        go(d)
        d.wait_for_function("() => !t.online")
        a.bring_to_front()
        a.locator("#admin-section").select_option("Drivers")
        a.locator("[data-driver-presence]").filter(has_text="Mika · Offline").wait_for(timeout=25000)
        p.bring_to_front()
        # A fresh booking restores GPS, even after a manually selected pickup.
        p.wait_for_function("() => draft?.[0]===6.95126 && draft?.[1]===126.21101")
        review(p)
        p.wait_for_function("() => document.querySelector('#rideDetails').dataset.availability==='empty'")
        assert not p.locator("#rdVehicleDetails").is_visible()
        assert not p.locator("#rdPhoto").is_visible()
        assert p.locator("#rdBook").is_disabled()
        assert p.locator("#rdRefresh").is_visible()
        p.click("#rdBack")
        if d.locator("#driverOptions:not([open])").count():
            d.locator("#driverOptions > summary").click()
        if d.locator("#driverFixedLocation:not([open])").count():
            d.locator("#driverFixedLocation > summary").click()
        d.select_option("#zone", "4")
        d.locator("#manualOnline").click()
        d.wait_for_function("() => t.online")
        p.click("#pastDrivers")
        p.get_by_text("Save as favorite").click()
        p.get_by_text("Remove favorite").wait_for()
        p.get_by_text("View driver & vehicle").click()
        p.wait_for_function("() => confirmedCar?.far")
        p.click("#rdBook")
        p.wait_for_function("() => t.trip?.s===1")
        assert p.evaluate("t.trip.pin[0]===6.95126 && t.trip.pin[1]===126.21101 && t.trip.fare===70")
        get(d)
        d.get_by_text("Propose extra pickup fee").click()
        d.wait_for_function("() => t.trip?.extra===20")
        get(p)
        p.get_by_text("Approve total", exact=False).click()
        p.wait_for_function("() => t.trip?.fare===70+20 && t.trip.s===2")
        with p.expect_request(lambda r: r.url.endswith("/api/pilot")
                              and r.method == "POST"
                              and r.post_data_json.get("op") == "cancel"):
            # Keep the real confirmation and submit after an in-flight poll.
            # Checking idle and clicking in one task avoids the UI's explicit
            # "Syncing. Please tap again." path between these two operations.
            p.wait_for_function("""() => {
                const action = document.querySelector('#cancel')
                if (busy || !action?.isConnected || action.disabled || action.hidden) return false
                action.click()
                return true
            }""")
            p.get_by_text("Confirm cancellation",exact=True).click()
        p.wait_for_function("() => !t.trip")
        p.locator("#dock [aria-label=History]").click()
        assert not p.locator(".journey").first.get_by_text("View Receipt").count()
        p.locator(".filters").get_by_text("Completed").click()
        assert p.locator(".journey").count() == 1 and p.locator(".journey .badge").count()
        p.locator(".filters").get_by_text("Cancelled").click()
        assert p.locator(".journey").count() == 1 and not p.locator(".journey button").count()
        p.locator(".filters").get_by_text("All").click()
        assert p.locator(".journey").count() == 2
        p.click("#close")
        # Complete a second long pickup to exercise the approved surcharge.
        paid = api(pk, op="request", role="passenger", a=0, b=1, v=0, n=1,
                   method="Cash", target=api(pk, op="previous", role="passenger")["drivers"][0]["ref"])["trip"]["id"]
        api(dk, role="driver", op="proposePickup", id=paid, amount=20)
        api(pk, role="passenger", op="approvePickup", id=paid, amount=20)
        for stage in (2, 3, 4):
            api(dk, role="driver", op="advance", id=paid, s=stage)
        api(pk, role="passenger", op="offerPayment", id=paid)
        api(dk, role="driver", op="confirmPayment", id=paid)
        get(p)
        p.locator("#dock [aria-label=History]").click()
        p.get_by_text("View Receipt", exact=True).first.click()
        text = p.locator(".paper").text_content()
        for item in (paid, "Base fare₱100", "Extra pickup fee₱20", "Total paid₱120", "Cash"):
            assert item in text, item
        p.click("#close")
        d.bring_to_front()
        get(d)
        d.locator("#dock").get_by_role("button", name="Wallet", exact=True).click()
        for label, expression in (("gross","money(fees(t.history))"),("commission","money(costs(t.history))"),("net","money(fees(t.history)-costs(t.history))")):
            assert d.locator(f'[data-wallet-amount="{label}"]').inner_text() == d.evaluate(expression)
        d.click("#close")
        d.locator("#dock").get_by_role("button", name="Earnings", exact=True).click()
        assert d.locator("#sheet").get_attribute("data-page") == "earnings"
        assert d.locator("[data-wallet-amount=net]").inner_text() == d.evaluate("money(fees(t.history)-costs(t.history))")
        d.click("#close")
        assert (
            ctx.request.post(
                url + "/admin/placements",
                headers={"Authorization": "Bearer " + dk},
                data={"op": "list"},
            ).status
            == 403
        )
        # Stop polling before deliberately revoking this page’s session via API.
        p.close()
        api(pk, op="logout", role="passenger")
        api(pk, 401, op="get", role="passenger")
        a.locator("#admin-section").select_option("Wallet")
        a.get_by_text("Refresh", exact=True).click()
        a.locator("section").filter(has_text="Ride commission").first.wait_for()
        a.get_by_text("Lock", exact=True).click()
        a.wait_for_selector("#key")
        # Same credentials on both profiles. Check the real chooser, cross-page
        # handoff, old token revocation and password-free return.
        shared = ctx.new_page()
        shared.set_default_timeout(10000)
        shared.on("pageerror", lambda e: errors.append(str(e)))
        shared.goto(url + "/passenger/?login=1")
        shared.wait_for_url(url + "/?login=1")
        assert shared.locator("#roleBox").is_hidden()
        shared.get_by_role("radio", name="Passenger", exact=True).check()
        assert shared.locator("#signinProfile input:checked").input_value() == "passenger"
        shared.get_by_role("radio", name="Auto", exact=True).check()
        shared.click("#switchAuth")
        shared.select_option("#accountRole", "driver")
        assert shared.locator("#carChoice").is_visible()
        shared.select_option("#accountRole", "passenger")
        assert shared.locator("#carChoice").is_hidden()
        shared.click("#switchAuth")
        shared.fill("#mobile", mobile)
        shared.fill("#pass", secret)
        shared.click("#enter")
        shared.get_by_text("I want to drive", exact=True).click()
        shared.wait_for_url(url + "/driver/")
        shared.click("#dock [aria-label=Profile]")
        previous = shared.evaluate("token")
        shared.get_by_text("Switch to Passenger", exact=True).click()
        shared.wait_for_url(url + "/")
        api(previous, 401, op="get", role="driver")
        shared.click("#dock [aria-label=Profile]")
        shared.get_by_text("Switch to Driver", exact=True).click()
        shared.wait_for_url(url + "/driver/")
        shared.locator("#dock [aria-label=Profile]").wait_for()
        assert not shared.evaluate("t.online")
        shared.close()
        # A fresh public registration must never enter synthetic document review.
        fresh = browser.new_page(viewport={"width": 375, "height": 812})
        fresh.goto(url + "/join/")
        fresh.locator('a[href="/driver/?signup=1"]').click()
        fresh.fill("#display", "Alex")
        fresh.fill("#mobile", "0910000000" + str(index))
        fresh.select_option("#carChoice", index=0)
        for field in ["#pass", "#repeat"]:
            fresh.fill(field, secret)
        fresh.click("#enter")
        fresh.get_by_text("Driver registration saved", exact=True).wait_for()
        assert not fresh.locator("#app").is_visible()
        assert "sample" not in fresh.locator("#pending").inner_text().lower()
        fresh.reload()
        fresh.get_by_text("Driver registration saved", exact=True).wait_for()
        # Previously registered drivers can apply on the same login. Only
        # generated local fixtures are used for this private review.
        fresh.on("pageerror", lambda e: errors.append(str(e)))
        reviewer = page("admin")
        reviewer.locator("#admin-section").select_option("Drivers")
        row = reviewer.locator(".adminRecord").filter(has_text="Alex").filter(has_text="registered")
        row.get_by_text("Request verification", exact=True).first.click()
        fresh.bring_to_front()
        fresh.get_by_text("Verification requested", exact=True).wait_for(timeout=20000)
        fresh.get_by_text("Complete verification", exact=True).click()
        form = fresh.locator(".verifyForm")
        def fits_phone():
            assert fresh.evaluate("document.documentElement.scrollWidth <= innerWidth")
            assert form.locator('[aria-current="step"]').count() == 1

        def next_step():
            fits_phone()
            form.get_by_role("button", name="Continue", exact=True).click()

        fresh.set_viewport_size({"width": 320, "height": 680})
        next_step()
        assert form.locator('[name=name][aria-invalid=true]').is_visible()
        form.locator('[name=name]').fill("Local Synthetic")
        form.locator('[name=type][value=Motorcycle]').check()
        form.locator('[name=ownership]').select_option("Borrowed")
        assert form.locator('[name=authority]').count() == 1
        form.locator('[name=permitChoice]').select_option("Not applicable")
        assert form.locator('[name=permitUntil]').count() == 0
        form.locator('[name=type][value=Pedicab]').check()
        assert form.locator('[name=permitUntil]').count() == 1
        form.locator('[name=power]').select_option("Pedal only")
        form.locator('[name=ownership]').select_option("Owned")
        assert form.locator('[name=authority], [name=license]').count() == 0
        form.locator("summary").click()
        assert form.locator("li").filter(has_text="Photo ID").is_visible()
        next_step()
        for field, value in dict(body="T-84"+str(index),make="Local",model="Fixture"+str(index),year="2024",color="Green").items():
            form.locator('[name="'+field+'"]').fill(value)
        next_step()
        assert form.locator('input[type=file]').count()==5
        proof = str(Path(__file__).resolve().parents[1] / "web/passenger/cityride.webp")
        for attachment in form.locator('input[type=file]').all():
            attachment.set_input_files(proof)
        form.get_by_text("5 of 5 photos ready",exact=True).wait_for()
        form.get_by_role("button",name="Remove Recent face photo").click()
        assert form.get_by_text("4 of 5 photos ready",exact=True).is_visible()
        form.locator('[name=portrait]').set_input_files(proof)
        form.get_by_text("5 of 5 photos ready",exact=True).wait_for()
        fits_phone()
        form.locator('[name=permitUntil]').fill("2020-05-30")
        form.get_by_text("Review details",exact=True).click()
        assert form.locator('[name=permitUntil][aria-invalid=true]').is_visible()
        form.locator('[name=permitUntil]').fill("2035-05-30")
        form.get_by_text("Review details",exact=True).click()
        fits_phone()
        assert form.get_by_text("Fixture"+str(index),exact=True).is_visible()
        form.get_by_text("Submit for review",exact=True).click()
        assert form.locator('[name=consent][aria-invalid=true]').is_visible()
        form.locator('[name=consent]').check()
        form.get_by_role("button",name="Edit vehicle").click()
        form.locator('[name=color]').fill("Dark green")
        fresh.set_viewport_size({"width": 375, "height": 812})
        next_step()
        assert form.locator(".reviewPreview img:visible").count() == 5
        form.get_by_text("Review details",exact=True).click()
        assert not form.locator('[name=consent]').is_checked()
        assert form.get_by_text("Dark green",exact=True).is_visible()
        form.locator('[name=consent]').check()
        with fresh.expect_response(lambda r:r.url.endswith('/api/pilot/verification')) as submitted:
            form.get_by_text("Submit for review", exact=True).click()
        assert submitted.value.ok, submitted.value.text()[:120]
        fresh.get_by_text("Under review",exact=True).wait_for()
        assert not fresh.locator("#app").is_visible()
        reviewer.bring_to_front()
        reviewer.get_by_text("Refresh",exact=True).click()
        review = reviewer.locator('[data-disclosure^="driver-application-"]').filter(has_text="Fixture"+str(index))
        review.locator("summary").first.click()
        assert "Local Synthetic" not in reviewer.locator("body").inner_text()
        review.get_by_text("Open private documents",exact=True).click()
        field = review.locator("dl.reviewFields > div").filter(has=reviewer.get_by_text("Legal name", exact=True))
        field.locator("dd").wait_for()
        assert field.locator("dd").inner_text() == "Local Synthetic"
        approve = review.get_by_text("Approve driver",exact=True)
        assert approve.is_disabled()
        attestation = review.locator('.reviewConfirm input[type=checkbox]')
        assert attestation.is_disabled()
        assert approve.is_disabled()
        docs = review.locator("[data-private-review] details")
        assert docs.count() == 5
        for doc in docs.all():
            doc.locator("summary").click()
            doc.locator("summary").filter(has_text="✓").wait_for()
        assert attestation.is_enabled() and approve.is_disabled()
        attestation.check()
        assert approve.is_enabled()
        approve.click()
        reviewer.locator(".adminRecord").filter(has_text="Fixture"+str(index)).filter(has_text="approved").first.wait_for()
        fresh.bring_to_front()
        get(fresh)
        fresh.wait_for_selector("#app")
        assert fresh.evaluate("() => !t.online && t.check.vehicle.number.startsWith('T-84') && t.check.privateReview")
        reviewer.close()
        fresh.close()
        assert not errors, errors
        print(name, "central PASS")
    except Exception:
        print(errors)
        for pg in ctx.pages:
            print(pg.url, pg.locator("body").inner_text()[-380:])
        raise
    finally:
        browser.close()


with sync_playwright() as pw:
    for index, name in enumerate(sys.argv[1:] or ["chromium", "webkit"]):
        run(getattr(pw, name), name, index)
