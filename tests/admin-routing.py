"""Synthetic routing-monitor and production-CSP checks. No live accounts or APIs.

Uses the built Pages headers and real frontend scripts; only API data and map
tile bytes are fixtures. Run after npm run build.
"""
import base64
import fnmatch
import os
import struct
import sys
import time
import zlib
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1] / "out/pages"
NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
STAMP = int(NOW.timestamp() * 1000)
UNLOCK = "synthetic-admin-unlock-only"
SESSION = "synthetic-short-admin-session"
HIDDEN_PROVIDER_KEY = "synthetic-provider-value-must-never-be-rendered"
HOSTILE = '<img src=x onerror="window.injected=true">'


def png():
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"\x00\xeb\xff\x68\xff")) + chunk(b"IEND", b"")


PNG = png()
HEADERS = []
for line in (ROOT / "_headers").read_text().splitlines():
    if line.startswith("/"):
        HEADERS.append((line.strip(), []))
    elif line.strip():
        name, value = line.strip().split(":", 1)
        HEADERS[-1][1].append((name, value.strip()))


class PagesHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def end_headers(self):
        path = urlsplit(self.path).path
        for pattern, values in HEADERS:
            if fnmatch.fnmatchcase(path, pattern):
                # Matching Pages rules can impose more than one CSP. Preserve
                # separate policies instead of accidentally relaxing the admin.
                for name, value in values:
                    self.send_header(name, value)
        super().end_headers()


def usage(mode="ready", today=120, measured_at=STAMP):
    daily = [{"date": (NOW - timedelta(days=i)).date().isoformat(),
              "used": today if i == 0 else i * 3, "success": max(0, (today if i == 0 else i * 3) - 1),
              "failures": 1} for i in range(31)]
    record = {"provider": "tomtom", "dailyLimit": 600, "monthlyLimit": 18000,
              "dailyUsed": today, "monthlyUsed": 1200, "rollingUsed": 1400,
              "externalReserve": 100, "dailyRemaining": 600 - today, "monthlyRemaining": 16500,
              "success": 1180, "failures": 20, "percent": 8, "cooldownUntil": 0, "reason": "", "daily": daily}
    other = {**record, "provider": "osrm", "dailyUsed": 0, "monthlyUsed": 0, "rollingUsed": 0,
             "externalReserve": 0, "dailyRemaining": 600, "monthlyRemaining": 18000,
             "success": 0, "failures": 0, "percent": 0, "daily": []}
    result = {"storageReady": True, "enabled": True, "primaryConfigured": True,
              "tomtomConfigured": True, "orsConfigured": False,
              "geoapifyConfigured": False, "valhallaConfigured": False,
              "fallbackConfigured": False, "providers": [record, other], "generatedAt": measured_at,
              "day": NOW.date().isoformat(), "month": "2026-12", "timezone": "UTC", "alerts": [],
              # Unknown provider fields must never be dumped into the UI.
              "TOMTOM_API_KEY": HIDDEN_PROVIDER_KEY}
    if mode == "exhausted":
        record.update(dailyUsed=600, dailyRemaining=0, monthlyUsed=18000, monthlyRemaining=0, percent=100)
        result["alerts"] = [{"provider": "tomtom", "level": "protected", "message": "Provider calls paused at the free-plan safety limit"}]
    elif mode == "daily-exhausted":
        record.update(dailyUsed=600, dailyRemaining=0)
    elif mode == "monthly-exhausted":
        record.update(monthlyUsed=17900, rollingUsed=17900, monthlyRemaining=0, percent=100)
    elif mode == "monthly-tight":
        record.update(monthlyUsed=17875, rollingUsed=17875, monthlyRemaining=25, percent=100)
    elif mode == "unconfigured":
        result.update(primaryConfigured=False, tomtomConfigured=False)
    elif mode == "storage":
        result.update(storageReady=False, providers=[], reason="Usage storage unavailable")
    elif mode == "paused":
        result["enabled"] = False
    elif mode == "configuration":
        record.update(cooldownUntil=measured_at + 600000, reason="provider-configuration-required")
    elif mode == "provider-unavailable":
        record.update(cooldownUntil=measured_at + 30000, reason="provider-unavailable")
    elif mode == "missing-numeric":
        del record["dailyRemaining"]
    elif mode == "cooldown":
        record.update(cooldownUntil=measured_at + 600000, reason=HOSTILE)
        result["alerts"] = [{"provider": "tomtom", "level": "warning", "message": HOSTILE}]
    elif mode == "ors-only":
        result.update(primaryConfigured=True, tomtomConfigured=False, orsConfigured=True)
        result["providers"].append({**record, "provider": "ors", "dailyUsed": 45,
            "dailyLimit": 900, "dailyRemaining": 855,
            "daily": [{"date": NOW.date().isoformat(), "used": 45, "success": 44, "failures": 1}]})
        result["alerts"] = [{"provider": "ors", "level": "notice", "message": "Synthetic ORS warning"}]
    elif mode in ["valhalla-first", "valhalla-exhausted"]:
        result.update(orsConfigured=True, valhallaConfigured=True)
        result["providers"].extend([{**record, "provider": "ors"}, {**record, "provider": "valhalla"}])
        if mode == "valhalla-exhausted":
            result["providers"][-1].update(dailyUsed=600, dailyRemaining=0)
    return result


def report(value, passengers=8, closed=2):
    activity = [{"date": (NOW - timedelta(days=i)).date().isoformat(),
                 "settled": closed if i == 0 else (1 if i == 8 and closed else 0),
                 "cancelled": 1 if i == 1 and closed else 0} for i in range(13, -1, -1)]
    recent = [["settled1", 6, 100, 1000, "Cash", 25, 5, STAMP],
              ["cancel01", 7, 0, 0, None, 0, None, STAMP - 86400000]] if closed else []
    return {"drivers": [], "accounts": [], "rides": [], "wallet": [], "events": [],
            "passengers": passengers, "active": 0, "rate": 10, "rev": 0,
            "totals": [3, 240, 2400], "recent": recent, "routingUsage": value,
            "generatedAt": STAMP, "rideActivity": activity,
            "tariffPolicies":{"active":[],"drafts":[],"history":[]}}


def no_overflow(page, width):
    # WebKit can acknowledge device metrics before mobile layout has resized.
    # Observe the requested viewport and stable bounds before asserting; read
    # both overflow conditions together so they cannot mix two resize states.
    height = page.viewport_size["height"]
    deadline = time.monotonic() + 10
    snapshot, stable = None, 0
    while time.monotonic() < deadline:
        previous = snapshot
        snapshot = page.evaluate("""() => ({
            viewport: [innerWidth, innerHeight, document.documentElement.clientWidth],
            scrollWidth: document.documentElement.scrollWidth,
            bounds: Array.from(document.querySelectorAll('body,header,main,.adminOverview,.overviewPanel,.rideChart,.routingDashboard,.routingProviders,.routingProvider,.routingHistory,.routingChart,.routingChartScale,.routingChartDates,.tariffManagement,.tariffPreview,.tariffTier'))
                .map(el=>{const rect=el.getBoundingClientRect();return {
                    element:el.tagName+'.'+el.className,left:rect.left,right:rect.right
                }})
        })""")
        ready = snapshot["viewport"] == [width, height, width]
        stable = stable + 1 if ready and snapshot == previous else (1 if ready else 0)
        if stable >= 3:
            break
        page.wait_for_timeout(20)
    else:
        raise AssertionError(("Viewport did not settle", width, height, snapshot))
    overflow = [rect["element"] for rect in snapshot["bounds"]
                if rect["right"] > snapshot["viewport"][0] + 1 or rect["left"] < -1]
    assert snapshot["scrollWidth"] <= snapshot["viewport"][0] + 1, (width, overflow, snapshot)
    assert not overflow, (width, overflow, snapshot)


def until(page, predicate):
    # Repeated debugger evaluation/locator checks work with strict CSP. The
    # WebKit implementation of wait_for_function can require unsafe-eval.
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if predicate():
            return
        page.wait_for_timeout(20)
    raise AssertionError("Timed out waiting for the synthetic UI operation")


def idle(page):
    until(page, lambda: page.evaluate("!busy"))


def navigate(page, section):
    picker = page.locator("#admin-section")
    if picker.is_visible():
        picker.select_option(section)
    else:
        page.locator(f'[data-admin-tab="{section}"]').click()
    idle(page)
    expect(page.locator(f'[data-admin-tab="{section}"]')).to_have_attribute("aria-current", "page")
    expect(page.locator("#admin-section")).to_have_value(section)


def expand(details):
    if details.get_attribute("open") is None:
        details.locator(":scope > summary").click()
    expect(details).to_have_attribute("open", "")


def reveal_routing_details(page):
    # Inactive services and monthly diagnostics are intentionally collapsed in
    # the compact UI. Open them through their controls before checking values.
    if page.locator(".routingInactive").count():
        expand(page.locator(".routingInactive"))
    for details in page.locator(".routingBudgetDetail").all():
        expand(details)


def monitor(browser, name, origin):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script("""window.testHidden=false;window.cspViolations=[];
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>testHidden});
        addEventListener('securitypolicyviolation',e=>cspViolations.push(e.effectiveDirective));""")
    state = {"mode": "ready", "today": 120, "expired": False, "hold": False,
             "failed": False, "measured_at": None, "passengers": 8, "closed": 2}
    requests, held, errors = [], [], []

    def observed_usage():
        # Normal responses are measured when the synthetic request reaches the
        # server. Held responses retain this original time when delivered later.
        measured_at = state["measured_at"]
        if measured_at is None:
            measured_at = page.evaluate("Date.now()")
        return usage(state["mode"], state["today"], measured_at)

    def api(route):
        body = route.request.post_data_json
        op = body["op"]
        requests.append(op)
        expected = UNLOCK if op == "unlock" else SESSION
        assert route.request.all_headers().get("authorization") == "Bearer " + expected
        if op == "finance":
            assert body["action"] == "report"
            assert set(body) == {"op","action","page","offerPage","start","end"}
            route.fulfill(json=dict(summary=[],rows=[],drivers=[],pending=[],offers=[],discrepancies=[],
                                    rate=10,rev=0,enabled=False,ready=False,**{"pass":0}))
            return
        assert body == {"op": op}, "Admin reads must not carry provider credentials or locations"
        if state["expired"] and op != "unlock":
            route.fulfill(status=403, json={"error": "Session expired"})
        elif op == "unlock":
            state["expired"] = False
            route.fulfill(json={"token": SESSION})
        elif op == "list":
            route.fulfill(json=report(observed_usage(), state["passengers"], state["closed"]))
        elif op == "routingUsage":
            value = {"routingUsage": observed_usage()}
            if state["failed"]:
                route.fulfill(status=503, json={"error": "Synthetic usage refresh unavailable"})
            elif state["hold"]:
                held.append((route, value))
            else:
                route.fulfill(json=value)
        elif op == "lock":
            route.fulfill(json={"ok": True})
        else:
            raise AssertionError("Unexpected admin operation: " + op)

    ctx.route(origin + "/admin/placements", api)
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.install(time=NOW)
    response = page.goto(origin + "/admin/")
    assert "script-src 'self'" in response.headers["content-security-policy"]
    page.locator("#key").wait_for(state="visible")
    page.clock.fast_forward(16000)
    assert requests == [] and page.locator("main").inner_text() == ""

    def unlock():
        page.fill("#key", UNLOCK)
        page.get_by_role("button", name="Unlock", exact=True).click()
        page.locator(".adminNav").wait_for(state="attached")
        idle(page)

    def refresh():
        page.get_by_role("button", name="Refresh", exact=True).click()
        idle(page)

    def read_diagnostics(expected_count):
        return {"expected_requests": expected_count, "requests": requests.copy(),
                "held": len(held), **page.evaluate("""() => ({
                    busy, notice: document.querySelector('#notice').textContent,
                    pending: routingReadPending, failed: routingReadFailed
                })""")}

    unlock()
    assert requests == ["unlock", "list"]
    assert page.locator("#key").input_value() == ""
    expect(page.locator(".rideLegend")).to_have_text("2 settled1 cancelled")
    expect(page.locator(".rideBar")).to_have_count(7)
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 900})
        no_overflow(page, width)
    page.get_by_label("Date range").select_option("14")
    expect(page.locator(".rideBar")).to_have_count(14)
    expect(page.locator(".rideLegend")).to_have_text("3 settled1 cancelled")
    page.get_by_text("View daily counts").click()
    expect(page.locator(".overviewDaily tbody tr")).to_have_count(14)
    page.get_by_label("Status", exact=True).select_option("7")
    expect(page.locator(".recentScroll tbody tr")).to_have_count(1)
    expect(page.locator(".recentScroll tbody tr")).to_contain_text("Cancelled")
    state["closed"] = 4
    page.clock.fast_forward(15000)
    expect(page.locator(".rideLegend")).to_have_text("5 settled1 cancelled")
    assert page.locator(".overviewDaily").get_attribute("open") is not None
    expect(page.get_by_label("Date range")).to_have_value("14")
    expect(page.get_by_label("Status", exact=True)).to_have_value("7")
    state["closed"] = 0
    refresh()
    expect(page.get_by_text("No rides closed in this date range.")).to_be_visible()
    expect(page.get_by_text("No closed rides yet.")).to_be_visible()
    page.get_by_role("button", name="Open driver applications").click()
    expect(page.locator('[data-admin-tab="Drivers"]')).to_have_attribute("aria-current", "page")
    state["closed"] = 2
    navigate(page, "Overview")
    page.get_by_label("Status", exact=True).select_option("6")
    expect(page.get_by_text("No closed rides yet.")).to_be_visible()
    refresh()
    expect(page.get_by_text("Includes ₱25 pickup")).to_be_visible()
    initial_list_count = requests.count("list")
    assert page.locator('[data-admin-tab="Rental owners"]').count() == 1
    assert page.locator("[data-admin-tab]").count() == 16
    assert page.locator("#admin-section option").count() == 16
    navigate(page, "Revenue")
    expect(page.get_by_text("Pilot · charges off")).to_be_visible()
    for panel in ["Summary", "Rates & credits", "Partners & codes", "Ledger"]:
        page.get_by_role("button", name=panel, exact=True).click()
        if panel == "Rates & credits":
            expect(page.get_by_role("button", name="Enable monetization")).to_be_disabled()
        for width in [320,390,1280]:
            page.set_viewport_size({"width":width,"height":900})
            no_overflow(page,width)
    before_sim = requests.copy()
    page.set_viewport_size({"width": 320, "height": 844})
    navigate(page, "Simulation")
    page.locator(".sim #role").select_option("watch")
    page.locator(".sim #speed").select_option("10")
    page.locator(".sim #start").click()
    page.clock.fast_forward(35000)
    expect(page.locator(".sim #status")).to_have_text("Ride settled")
    assert "5 stars" in page.locator(".sim #hint").inner_text()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator(".sim #reset").click()
    page.locator(".sim #start").click()
    page.locator(".sim #actions .primary").click()
    page.clock.fast_forward(16000)
    expect(page.locator(".sim #status")).to_have_text("Heading to pickup")
    page.locator(".sim #pause").click()
    page.clock.fast_forward(120000)
    expect(page.locator(".sim #status")).to_have_text("Heading to pickup")
    assert before_sim == requests and not errors, (requests, errors)
    navigate(page, "Overview")
    expect(page.locator(".sim")).to_have_count(0)
    requests_before_tariff = list(requests)
    navigate(page, "Fares & tariffs")
    expect(page.locator(".tariffReference")).not_to_have_attribute("open", "")
    expect(page.locator(".tariffEditor")).not_to_have_attribute("open", "")
    assert page.locator(".tariffMatrix tbody tr").count() == 8
    expand(page.locator('[data-disclosure="fuel-editor"]'))
    page.get_by_label("Authorized vehicle").select_option("2")
    page.get_by_label("Verified fuel price (₱/L)").fill("65")
    page.get_by_label("Charge per").select_option("passenger")
    page.get_by_label("Additional distance",exact=True).select_option("prorate")
    page.get_by_label("Preview passengers").fill("2")
    expect(page.locator(".tariffDraftResult .tariffDraftTotal")).to_have_text("₱52.00")
    page.get_by_text("Edit official rate table",exact=True).click()
    page.locator("#policyTier1-2").fill("25")
    expect(page.locator(".tariffDraftResult .tariffDraftTotal")).to_have_text("₱62.00")
    expect(page.locator(".tariffBreakdown dd").first).to_have_text("₱50.00")
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 900})
        no_overflow(page, width)
    page.locator("#policyTier1-2").fill("20")
    page.get_by_text("Edit official rate table",exact=True).click()
    page.get_by_text("Reference calculator & pilot policy",exact=True).click()
    expect(page.locator(".tariffTotal")).to_have_text("₱26.00")
    page.get_by_label("Fuel price (₱ per liter)").fill("80")
    expect(page.locator(".tariffTotal")).to_have_text("₱28.00")
    page.get_by_label("Trip distance (km)").fill("3.5")
    expect(page.locator(".tariffTotal")).to_have_text("₱22.00")
    page.get_by_label("Fuel price (₱ per liter)").fill("49.99")
    assert "review the official tariff" in page.locator(".tariffResult").inner_text()
    assert page.locator(".tariffTotal").count() == 0
    page.get_by_label("Fuel price (₱ per liter)").fill("65")
    page.get_by_label("Trip distance (km)").fill("5")
    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 900})
        no_overflow(page, width)
    page.clock.fast_forward(15000)
    assert requests == requests_before_tariff, "Tariff simulation must not modify the backend"
    expect(page.locator(".tariffTotal")).to_have_text("₱26.00")
    navigate(page, "Routing & usage")
    page.locator(".routingDashboard").wait_for()
    idle(page)
    reveal_routing_details(page)
    tomtom = page.locator('[data-routing-provider="tomtom"]')
    osrm = page.locator('[data-routing-provider="osrm"]')
    assert tomtom.locator(".routingBadge").inner_text() == "Requests allowed"
    assert osrm.locator(".routingBadge").inner_text() == "Backup off"
    assert osrm.locator(".routingMeter").count() == 0, "An inactive backup must not advertise a usable allowance"
    assert tomtom.locator(".routingToday b").inner_text() == "480 requests"
    assert tomtom.locator(".routingMonth b").inner_text() == "16,500 requests"
    assert tomtom.locator(".routingToday progress").get_attribute("aria-label") == "TomTom Available today"
    assert tomtom.locator(".routingToday progress").evaluate("el=>[el.value,el.max]") == [120, 600]
    assert tomtom.locator(".routingMonth progress").evaluate("el=>[el.value,el.max]") == [1500, 18000]
    assert "one ride can use several" in page.locator(".routingDashboard").inner_text()
    assert "monthly reset does not clear the 31-day limit" in tomtom.locator(".routingBudgetDetail").text_content()
    daily_reset = tomtom.locator(".routingBudgetNote").first.inner_text()
    assert all(text in daily_reset for text in ["Dec 19", "8:00", "PHT", "Other limits still apply"])
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")

    request_count = len(requests)
    for days in [7, 14, 31]:
        page.get_by_label("Usage history range").select_option(str(days))
        assert page.locator(".routingChartBar").count() == days
        assert page.locator(".routingBreakdown tbody tr").count() == days
        dates = page.locator(".routingBreakdown tbody tr td:first-child").all_text_contents()
        assert dates[0] == NOW.date().isoformat()
        assert dates[-1] == (NOW - timedelta(days=days - 1)).date().isoformat()
        assert page.locator(".routingChart svg text").count() == 0, "Chart labels must remain readable HTML rather than shrink with the SVG"
        assert page.locator(".routingChartScale span").all_text_contents() == ["0–600 requests", "Daily limit · 600"]
        axis_dates = page.locator(".routingChartDates time").evaluate_all("els=>els.map(el=>el.dateTime)")
        assert axis_dates == [(NOW - timedelta(days=days - index - 1)).date().isoformat()
                              for index in [0, days // 2, days - 1]]
    assert len(requests) == request_count, "History filtering must reuse measured data"
    page.get_by_label("Usage history range").select_option("7")
    page.locator(".routingBreakdown > summary").click()
    expand(tomtom.locator(".routingBudgetDetail"))
    for offset, focus in enumerate(["history-range", "budget-tomtom", "daily-counts"]):
        control = page.locator('[data-routing-focus="' + focus + '"]')
        control.focus()
        state["today"] = 121 + offset
        page.clock.fast_forward(15000)
        expect(tomtom.locator(".routingToday b")).to_have_text(str(600 - state["today"]) + " requests")
        idle(page)
        assert requests.count("list") == initial_list_count and requests[-1] == "routingUsage"
        assert page.get_by_label("Usage history range").input_value() == "7"
        assert page.locator(".routingBreakdown").get_attribute("open") is not None, "Live refresh must preserve expanded daily counts"
        assert tomtom.locator(".routingBudgetDetail").get_attribute("open") is not None, "Live refresh must preserve expanded budget details"
        expect(control).to_be_focused()

    page.evaluate("testHidden=true")
    request_count = len(requests)
    page.clock.fast_forward(15000)
    assert len(requests) == request_count
    page.evaluate("testHidden=false;document.dispatchEvent(new Event('visibilitychange'))")
    idle(page)
    assert len(requests) == request_count + 1 and requests[-1] == "routingUsage"
    navigate(page, "Activity")
    page.locator(".adminContent h2").wait_for()
    refresh()
    assert requests[-1] == "list"
    navigate(page, "Routing & usage")
    idle(page)
    reveal_routing_details(page)

    for mode, badge in [("exhausted", "Daily limit reached"), ("daily-exhausted", "Daily limit reached"),
                        ("monthly-exhausted", "Monthly safety limit reached"), ("monthly-tight", "Requests allowed"),
                        ("unconfigured", "Key not configured"),
                        ("storage", "Usage storage unavailable"), ("paused", "Paused by operator"),
                        ("configuration", "Key needs attention"), ("provider-unavailable", "Provider temporarily unavailable"),
                        ("missing-numeric", "Usage unavailable"),
                        ("cooldown", "Provider cooldown")]:
        state["mode"] = mode
        refresh()
        reveal_routing_details(page)
        assert tomtom.locator(".routingBadge").inner_text() == badge
        assert osrm.locator(".routingBadge").inner_text() == "Backup off"
        assert osrm.locator(".routingMeter").count() == 0
        if mode == "storage":
            assert page.locator(".routingHistory").count() == 0
            assert "New provider requests stop" in page.locator(".routingSummary").inner_text()
        elif mode in ["exhausted", "daily-exhausted", "monthly-exhausted"]:
            assert tomtom.locator(".routingToday b").inner_text() == "0 requests"
            if mode == "daily-exhausted":
                assert tomtom.locator(".routingMonth b").inner_text() == "16,500 requests"
        elif mode == "monthly-tight":
            assert tomtom.locator(".routingToday b").inner_text() == "25 requests", "Today's usable allowance must respect the remaining monthly/rolling cap"
            assert tomtom.locator(".routingMonth b").inner_text() == "25 requests"
        elif mode == "configuration":
            assert "TomTom rejected the key or its API access" in tomtom.inner_text()
        elif mode == "missing-numeric":
            assert tomtom.locator(".routingMeter").count() == 0, "Missing accounting must not be displayed as zero usage or available capacity"
            assert "History unavailable" in page.locator(".routingChart").inner_text()
        elif mode == "cooldown":
            assert HOSTILE in page.locator(".routingAlert").last.inner_text()
            assert page.locator(".routingDashboard img").count() == 0
            assert not page.evaluate("!!window.injected")

    # Aggregate primaryConfigured may mean ORS or Valhalla. It must never
    # advertise TomTom as ready when TomTom's own key is absent.
    state["mode"] = "ors-only"
    refresh()
    reveal_routing_details(page)
    ors = page.locator('[data-routing-provider="ors"]')
    expect(tomtom.locator(".routingBadge")).to_have_text("Key not configured")
    expect(ors.locator(".routingBadge")).to_have_text("Requests allowed")
    expect(page.locator(".routingSummary h3")).to_have_text("OpenRouteService · Requests allowed")
    expect(page.locator(".routingMode")).to_have_text("Service order: OpenRouteService")
    expect(page.locator(".routingAlert").filter(has_text="Synthetic ORS warning")).to_have_text("OpenRouteService · Synthetic ORS warning")
    page.get_by_label("Usage history service", exact=True).select_option("ors")
    expect(page.locator(".routingHistory h3")).to_have_text("OpenRouteService daily requests")
    expect(page.locator(".routingChartScale span").first).to_have_text("0–900 requests")
    expect(page.locator(".routingBreakdown tbody tr").first.locator("td").nth(1)).to_have_text("45")
    expect(page.locator(".routingChart svg")).to_have_attribute(
        "aria-label", "OpenRouteService requests for the last 7 days. Dates are UTC; the dotted line is the daily safety limit.")

    # The summary should follow the real failover order, then select the next
    # available service if Valhalla reaches its protected allowance.
    state["mode"] = "valhalla-first"
    refresh()
    reveal_routing_details(page)
    expect(page.locator(".routingMode")).to_have_text("Service order: Valhalla → OpenRouteService → TomTom")
    expect(page.locator(".routingSummary h3")).to_have_text("Valhalla · Requests allowed")
    expect(page.locator('[data-routing-provider="valhalla"] .routingProviderHeading small')).to_contain_text("First choice")
    page.get_by_label("Usage history service", exact=True).select_option("valhalla")
    expect(page.locator(".routingHistory h3")).to_have_text("Valhalla daily requests")
    state["mode"] = "valhalla-exhausted"
    refresh()
    expect(page.locator('[data-routing-provider="valhalla"] .routingBadge')).to_have_text("Daily limit reached")
    expect(page.locator(".routingSummary h3")).to_have_text("OpenRouteService · Requests allowed")
    expect(page.locator(".routingSummary")).to_contain_text("OpenRouteService can handle the next route request.")

    # An accepted reading can be close to its 45-second freshness limit while
    # the next request is still inside the separate 12-second request deadline.
    # Age the measurement first; holding a request for 46 seconds would now
    # exercise timeout handling instead of successful-but-stale delivery.
    state.update(mode="ready", measured_at=page.evaluate("Date.now() - 40000"))
    refresh()
    reveal_routing_details(page)
    expect(page.get_by_label("Usage history service", exact=True)).to_have_value("tomtom")
    measured = page.locator(".routingMeasured").inner_text()
    available = tomtom.locator(".routingToday b").inner_text()
    state["hold"] = True
    page.get_by_role("button", name="Refresh", exact=True).click()
    until(page, lambda: bool(held))
    assert held
    expect(page.locator(".routingFreshness")).to_contain_text("Updating usage")
    assert page.locator(".routingDashboard.outdated").count() == 0
    request_count = len(requests)
    page.clock.fast_forward(2000)
    page.evaluate("refreshVisible()")
    assert len(requests) == request_count, ("The polling callback must not start another request while a read is pending", read_diagnostics(request_count))
    assert page.evaluate("busy"), ("The stale-reading scenario must remain inside the 12-second request deadline", read_diagnostics(request_count))
    assert page.locator("#notice").inner_text() == "", ("A duplicate background refresh must not display an error", read_diagnostics(request_count))
    # With a response held, the last confirmed measurement eventually becomes
    # stale even though the app's refresh timer keeps running.
    page.clock.fast_forward(5000)
    until(page, lambda: page.locator(".routingDashboard.outdated").count() == 1)
    expect(page.locator(".routingFreshness")).to_contain_text("Reading is out of date")
    assert tomtom.locator(".routingBadge").inner_text() == "Last check: Requests allowed"
    assert page.locator(".routingMeasured").inner_text() == measured
    assert tomtom.locator(".routingToday b").inner_text() == available
    page.evaluate("refreshVisible()")
    assert len(requests) == request_count, ("A slow request must not spawn overlapping refreshes", read_diagnostics(request_count))
    assert page.evaluate("busy"), ("A stale measurement must not be confused with a timed-out request", read_diagnostics(request_count))
    assert page.locator("#notice").inner_text() == "", ("A pending stale reading must retain its freshness warning without a timeout error", read_diagnostics(request_count))
    state["hold"] = False
    route, value = held.pop()
    route.fulfill(json=value)
    idle(page)
    assert page.locator(".routingDashboard.outdated").count() == 1, "A delayed success must not make an old measurement look fresh"
    expect(page.locator(".routingFreshness")).to_contain_text("Reading is out of date")
    assert tomtom.locator(".routingBadge").inner_text() == "Last check: Requests allowed"
    state["measured_at"] = None
    refresh()
    assert page.locator(".routingDashboard.outdated").count() == 0
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")
    assert page.locator(".routingMeasured").inner_text() != measured

    # A quickly returned but already-old server measurement is also stale.
    state["measured_at"] = page.evaluate("Date.now() - 60000")
    refresh()
    assert page.locator(".routingDashboard.outdated").count() == 1
    expect(page.locator(".routingFreshness")).to_contain_text("Reading is out of date")
    state["measured_at"] = None
    refresh()
    assert page.locator(".routingDashboard.outdated").count() == 0
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")

    # A failed read leaves the measured snapshot intact. Starting a retry must
    # keep the failure warning visible until an actual success replaces it.
    measured = page.locator(".routingMeasured").inner_text()
    state.update(failed=True, today=200)
    refresh()
    assert page.locator("#notice").inner_text() == "Synthetic usage refresh unavailable"
    expect(page.locator(".routingFreshness")).to_contain_text("Update failed")
    assert page.locator(".routingDashboard.outdated").count() == 1
    assert page.locator(".routingMeasured").inner_text() == measured
    assert tomtom.locator(".routingToday b").inner_text() == available
    page.clock.fast_forward(2000)
    idle(page)
    state.update(failed=False, hold=True)
    page.get_by_role("button", name="Refresh", exact=True).click()
    until(page, lambda: bool(held))
    request_count = len(requests)
    page.clock.fast_forward(5000)
    page.evaluate("refreshVisible()")
    assert len(requests) == request_count, ("A background poll must not overlap the pending retry", read_diagnostics(request_count))
    assert page.evaluate("busy"), ("The successful retry must still be pending before the 12-second deadline", read_diagnostics(request_count))
    assert page.locator("#notice").inner_text() == "", ("Starting a retry should clear the old error notice without declaring the reading fresh", read_diagnostics(request_count))
    expect(page.locator(".routingFreshness")).to_contain_text("Update failed")
    expect(page.locator(".routingFreshness")).to_contain_text("Retrying")
    assert page.locator(".routingFreshness.warning.pending").count() == 1
    assert page.locator(".routingDashboard.outdated").count() == 1
    assert tomtom.locator(".routingBadge").inner_text() == "Last check: Requests allowed"
    assert page.locator(".routingMeasured").inner_text() == measured
    assert tomtom.locator(".routingToday b").inner_text() == available
    state["hold"] = False
    route, value = held.pop()
    route.fulfill(json=value)
    idle(page)
    expect(tomtom.locator(".routingToday b")).to_have_text("400 requests")
    assert page.locator(".routingMeasured").inner_text() != measured
    assert page.locator(".routingDashboard.outdated,.routingFreshness.warning,.routingFreshness.pending").count() == 0
    assert tomtom.locator(".routingBadge").inner_text() == "Requests allowed"
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")

    # A request that exceeds the real deadline is a different outcome from an
    # old measurement. Preserve the last confirmed values, release the busy
    # state, tell the administrator how to recover, and allow a fresh retry.
    measured = page.locator(".routingMeasured").inner_text()
    available = tomtom.locator(".routingToday b").inner_text()
    state.update(hold=True, today=240)
    page.get_by_role("button", name="Refresh", exact=True).click()
    until(page, lambda: len(held) == 1)
    request_count = len(requests)
    page.clock.fast_forward(11000)
    assert page.evaluate("busy"), ("A request must remain pending before its 12-second deadline", read_diagnostics(request_count))
    assert page.locator("#notice").inner_text() == "", ("No timeout notice should appear before the deadline", read_diagnostics(request_count))
    expect(page.locator(".routingFreshness")).to_contain_text("Updating usage")
    assert page.locator(".routingMeasured").inner_text() == measured
    assert tomtom.locator(".routingToday b").inner_text() == available
    # Suppress an unrelated scheduled poll at the deadline so it cannot start
    # another request and overwrite the timeout state being asserted. This
    # fixture already models document.hidden for visibility/polling checks.
    page.evaluate("testHidden=true")
    page.clock.fast_forward(1500)
    expect(page.locator("#notice"), "A held read must show the request-timeout recovery message after 12 seconds: " + str(read_diagnostics(request_count))).to_have_text(
        "The update took too long. Use Refresh to try again.")
    idle(page)
    assert len(requests) == request_count, ("Timing out must not itself start another request", read_diagnostics(request_count))
    assert len(held) == 1, "Only the timed-out request should remain in the synthetic server queue"
    timed_out_route, _ = held.pop()
    timed_out_route.abort()
    page.evaluate("testHidden=false;updateRoutingFreshness()")
    expect(page.locator(".routingFreshness")).to_contain_text("Update failed")
    assert page.locator(".routingDashboard.outdated").count() == 1, "A timeout must mark the retained reading as outdated"
    assert page.locator(".routingFreshness.pending").count() == 0, "A timeout must release the pending state"
    assert tomtom.locator(".routingBadge").inner_text() == "Last check: Requests allowed"
    assert page.locator(".routingMeasured").inner_text() == measured, "A timed-out response must not replace the confirmed timestamp"
    assert tomtom.locator(".routingToday b").inner_text() == available, "A timed-out response must not replace the confirmed allowance"
    state["hold"] = False
    refresh()
    assert len(requests) == request_count + 1, ("Refresh must be usable again after a request timeout", read_diagnostics(request_count + 1))
    expect(tomtom.locator(".routingToday b")).to_have_text("360 requests")
    assert page.locator(".routingMeasured").inner_text() != measured
    assert page.locator(".routingDashboard.outdated,.routingFreshness.warning,.routingFreshness.pending").count() == 0
    assert page.locator("#notice").inner_text() == ""
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")

    state["expired"] = True
    refresh()
    page.locator("#key").wait_for(state="visible")
    assert page.locator("main").inner_text() == ""
    request_count = len(requests)
    page.clock.fast_forward(15000)
    assert len(requests) == request_count
    state["passengers"] = 99
    unlock()
    assert requests[-2:] == ["unlock", "list"], "A new admin session must fetch fresh account data"
    assert page.evaluate("latestData.passengers") == 99
    navigate(page, "Overview")
    assert page.locator(".stats > div").count() == 4
    navigate(page, "Routing & usage")
    reveal_routing_details(page)

    for width in [320, 390, 1280]:
        page.set_viewport_size({"width": width, "height": 900})
        no_overflow(page, width)
        columns = page.locator(".routingProviders").evaluate("el=>getComputedStyle(el).gridTemplateColumns.split(' ').length")
        assert columns == (1 if width <= 650 else 2)
        labels = page.locator(".routingChartScale span,.routingChartDates time")
        assert labels.count() == 5
        fonts = labels.evaluate_all("els=>els.map(el=>({text:el.textContent,size:parseFloat(getComputedStyle(el).fontSize)}))")
        assert all(label["size"] >= 14 for label in fonts), (width, fonts)
        assert page.locator(".routingChart svg text").count() == 0
    content = page.locator("body").inner_text()
    assert all(secret not in content for secret in [UNLOCK, SESSION, HIDDEN_PROVIDER_KEY])
    assert page.evaluate("localStorage.length===0 && sessionStorage.length===0")
    assert not page.evaluate("cspViolations"), page.evaluate("cspViolations")
    with page.expect_navigation():
        page.get_by_role("button", name="Lock", exact=True).click()
    page.locator("#key").wait_for(state="visible")
    assert requests[-1] == "lock" and page.locator("main").inner_text() == ""
    request_count = len(requests)
    page.clock.fast_forward(16000)
    assert len(requests) == request_count
    assert not errors, errors
    ctx.close()
    print(name, "admin routing monitor PASS", flush=True)


def role_csp(browser, name, origin):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script("window.cspViolations=[];addEventListener('securitypolicyviolation',e=>cspViolations.push(e.effectiveDirective))")
    outbound, errors = [], []

    def external(route):
        outbound.append(route.request.url)
        route.abort()

    ctx.route("https://**/*", external)
    ctx.route(origin + "/api/pilot", lambda route: route.fulfill(json={"ok": True}))
    for path, role in [("/", "passenger"), ("/driver/", "driver")]:
        page = ctx.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        response = page.goto(origin + path)
        assert "connect-src 'self'" in response.headers["content-security-policy"]
        page.locator("#begin").wait_for(state="visible")
        assert page.evaluate("typeof call==='function' && typeof streets==='function' && !!window.L")
        if role == "passenger":
            assert page.evaluate("typeof passengerHome==='function'")
        page.locator(".showcar img").evaluate("img=>img.decode()")
        assert page.evaluate("async()=>{const r=await fetch('/api/pilot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'get'})});return r.ok&&(await r.json()).ok}")
        encoded = base64.b64encode(PNG).decode()
        assert page.evaluate("""async encoded=>{
            const bytes=Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
            const blob=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
            try {
                for(const src of ['data:image/png;base64,'+encoded,blob]){
                    const image=new Image();image.src=src;await image.decode();
                    if(image.naturalWidth!==1)return false;
                }
                return true;
            }finally{URL.revokeObjectURL(blob)}
        }""", encoded)
        assert not page.evaluate("cspViolations"), page.evaluate("cspViolations")
        assert page.evaluate("""async()=>{const image=new Image();image.src='/mati/14/13936/7874.svg';
            await image.decode();return image.naturalWidth===256}""")
        assert page.evaluate("""async()=>{const img=new Image();img.src='https://tile.openstreetmap.org/0/0/0.png';
            try{await img.decode();return false}catch{return true}}""")
        until(page, lambda: page.evaluate("cspViolations.includes('img-src')"))
        assert not any("tile.openstreetmap.org" in url for url in outbound)
        assert page.evaluate("async()=>{try{await fetch('https://blocked.invalid/routing');return false}catch{return true}}")
        until(page, lambda: page.evaluate("cspViolations.includes('connect-src')"))
        assert not any("blocked.invalid" in url for url in outbound), "The browser must block direct provider connections before network dispatch"
        page.close()
    assert not errors, errors
    ctx.close()
    print(name, "passenger/driver CSP, photos and map tiles PASS", flush=True)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(PagesHandler, directory=str(ROOT)))
    Thread(target=server.serve_forever, daemon=True).start()
    origin = "http://127.0.0.1:" + str(server.server_port)
    try:
        with sync_playwright() as pw:
            for name in sys.argv[1:] or ["chromium", "webkit"]:
                binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
                browser = getattr(pw, name).launch(**({"executable_path": binary} if binary else {}))
                try:
                    monitor(browser, name, origin)
                    role_csp(browser, name, origin)
                finally:
                    browser.close()
    finally:
        server.shutdown()
