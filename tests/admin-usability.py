"""Super Admin usability regressions with synthetic accounts and strict CSP.

Run after ``npm run build``. Uses the production frontend and the existing
admin-routing fixture server; it does not contact production or mutate users.
"""

import importlib.util
import json
import os
import sys
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


spec = importlib.util.spec_from_file_location(
    "admin_routing_fixtures", Path(__file__).with_name("admin-routing.py")
)
fixtures = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixtures)

SECTIONS = [
    "Overview", "Accounts", "Account Recovery", "Drivers", "Rides", "Wallet", "Revenue",
    "Sponsored", "Routing & usage", "Fares & tariffs", "Coverage", "Activity", "Simulation", "Safety", "Compliance",
]
WIDTHS = [320, 390, 768, 1280]
HOSTILE = '<img src=x onerror="window.injected=true">'
LONG = "Reference" + "x" * 90


def sample_report(measured_at):
    result = fixtures.report(fixtures.usage(measured_at=measured_at))
    result["serviceArea"] = {"rev": 0, "paused": [], "barangays": [
        {"id": 1102509002, "name": "Bobon"}, {"id": 1102509012, "name": "Don Salvador Lopez, Sr."}]}
    result["active"] = 25
    result["tariffPolicies"]["usePilot"] = True
    result["tariffPolicies"]["active"] = [
        {"model": "road", "vehicle": vehicle, "baseCents": 6500,
         "includedMeters": 0, "perKmCents": 1500, "thresholdMeters": 200000,
         "laterKmCents": 1500, "minuteCents": 200,
         "authority": "Synthetic verified fare reference " + LONG}
        for vehicle in [0, 1]
    ] + [{"vehicle": 2, "fuelCents": 6950, "basis": "passenger",
          "rounding": "prorate", "authority": "Synthetic pedicab tariff",
          "fuelSource": "Synthetic fuel-price reference " + LONG,
          "sourceWeek": "2026-12-01", "automatic": False}]
    result["discoveryPolicy"] = {"maxActivePerVehicle": 5}
    result["sponsorshipCapacity"] = [
        {"vehicle": vehicle, "activeCount": 0, "maxActive": 5,
         "pendingCount": 0, "capacityAvailable": True}
        for vehicle in range(3)
    ]
    for index in range(25):
        driver_id, ride_id = f"{index + 1:032x}", f"{index + 501:032x}"
        name = f"Person {index:02d}"
        result["accounts"].append({
            "id": driver_id, "name": name, "role": "driver", "disabled": False,
            "rev": 0,
        })
        result["drivers"].append({
            "id": driver_id, "name": name, "vehicle": index % 3,
            "online": index % 2 == 0, "balance": 10000, "rev": 0,
            "votes": 0, "rating": 0,
            "check": {"state": "pending", "revision": 1,
                      "vehicle": {"model": "Test vehicle"},
                      "fields": {"Name": name, "Reference": HOSTILE + LONG}},
        })
        result["rides"].append({
            "id": ride_id, "p": driver_id, "d": driver_id, "s": 1,
            "rev": 0, "fare": 125, "method": "Cash", "extra": 0,
            "expires": measured_at + 30000,
        })
        result["wallet"].append({
            "driver": driver_id, "reason": "Admin test credit", "delta": 500,
            "balance": 10000, "at": measured_at, "event": ride_id,
        })
        result["events"].append({
            "action": "signin", "actor": driver_id, "target": driver_id,
            "at": measured_at,
            "detail": "{invalid JSON" if index == 0 else json.dumps({
                "reference": HOSTILE + LONG, "note": name,
            }),
        })
    return result


def finance_report():
    return {"summary": [], "rows": [], "drivers": [], "pending": [],
            "offers": [], "discrepancies": [], "rate": 10, "rev": 0,
            "enabled": False, "ready": False, "pass": 0}


def navigate(page, section, wait_for_read=True):
    chooser = page.locator("#admin-section")
    if chooser.is_visible():
        chooser.select_option(section)
    else:
        page.locator(f'[data-admin-tab="{section}"]').click()
    if wait_for_read:
        fixtures.idle(page)
    expect(page.locator(f'[data-admin-tab="{section}"]')).to_have_attribute("aria-current", "page")
    expect(page.locator("#admin-section")).to_have_value(section)
    if section == "Revenue":
        page.locator(".revPanel h2").wait_for()
        expect(page.locator(".revPanel")).to_have_attribute("aria-busy", "false")
    elif section == "Simulation":
        page.locator(".sim h2").wait_for()


def expand_all(details):
    # Locator order visits outer disclosures before nested ones, so each
    # disclosure is opened through the same control the administrator uses.
    for item in details.all():
        if item.get_attribute("open") is None:
            item.locator(":scope > summary").click()
        expect(item).to_have_attribute("open", "")


def refresh(page, requests):
    before = len(requests)
    page.get_by_role("button", name="Refresh", exact=True).click()
    fixtures.until(page, lambda: len(requests) > before)
    fixtures.idle(page)
    if page.locator(".revPanel").count():
        expect(page.locator(".revPanel")).to_have_attribute("aria-busy", "false")


def bounded_layout(page, width, section):
    fixtures.no_overflow(page, width)
    overflow = page.locator(
        "main input,main select,main button,main h2,main h3,"
        ".adminRecord,.adminList,.adminPagination,.revBox,.revBar,.revGrid,.sim"
    ).evaluate_all("""els => els.filter(el => el.getClientRects().length &&
        getComputedStyle(el).visibility !== 'hidden').map(el => ({
            tag: el.tagName, label: el.getAttribute('aria-label') || el.textContent.slice(0,80),
            left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right
        })).filter(el => el.left < -1 || el.right > innerWidth + 1)""")
    assert not overflow, (section, width, overflow)
    assert not page.evaluate("!!window.injected"), "Record content must remain text"
    assert page.locator("main img[src=x]").count() == 0


def exercise_width(browser, name, origin, width):
    context = browser.new_context(
        viewport={"width": width, "height": 844},
        is_mobile=width < 768, has_touch=width < 768,
    )
    context.add_init_script("""window.cspViolations=[];
        addEventListener('securitypolicyviolation',e=>cspViolations.push(e.effectiveDirective));""")
    requests, errors, held_reads = [], [], []
    state = {"hold_list": False}
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.clock.install(time=fixtures.NOW)

    def api(route):
        body = route.request.post_data_json
        op = body["op"]
        if op == "safetyCount":
            assert route.request.all_headers().get("authorization") == "Bearer " + fixtures.SESSION
            route.fulfill(json={"count": 0})
            return
        requests.append(body)
        expected = fixtures.UNLOCK if op == "unlock" else fixtures.SESSION
        assert route.request.all_headers().get("authorization") == "Bearer " + expected
        if op == "unlock":
            route.fulfill(json={"token": fixtures.SESSION})
        elif op == "list":
            data = sample_report(page.evaluate("Date.now()"))
            if state["hold_list"]:
                held_reads.append((route, data))
            else:
                route.fulfill(json=data)
        elif op == "routingUsage":
            route.fulfill(json={"routingUsage": fixtures.usage(
                measured_at=page.evaluate("Date.now()"))})
        elif op in ("safety", "compliance"):
            route.fulfill(json={"cases": [], "rides": [], "now": 1800000000000})
        elif op == "recoveryList":
            route.fulfill(json={
                "requests": [{
                    "id": "a" * 32,
                    "referenceNo": "MWR-20261218-ABCDEF",
                    "owner": "1".zfill(32),
                    "accountName": "Person 00 " + HOSTILE,
                    "role": "driver",
                    "mobile": "0917 000 0001",
                    "maskedPhone": "0917 ••• 0001",
                    "accountDisabled": False,
                    "accountVerificationStatus": "Verified driver (approved)",
                    "emailVerified": False,
                    "maskedEmail": "",
                    "identityStatus": "unverified",
                    "identityMethod": "",
                    "identityEvidenceNote": "",
                    "status": "pending",
                    "userReason": "Lost email " + HOSTILE + LONG,
                    "adminRemarks": "",
                    "createdAt": fixtures.STAMP,
                    "updatedAt": fixtures.STAMP,
                }],
                "history": [{
                    "seq": 1,
                    "at": fixtures.STAMP,
                    "actor": "1".zfill(32),
                    "action": "adminRecoveryRequest",
                    "target": "a" * 32,
                    "detail": json.dumps({"referenceNo": "MWR-20261218-ABCDEF", "note": HOSTILE}),
                }],
                "emailUsage": {
                    "provider": "Resend (Free tier · $0/mo)",
                    "configured": False,
                    "sender": "security@matiwheels.com",
                    "state": "unconfigured",
                    "utcDay": "2026-12-18",
                    "utcMonth": "2026-12",
                    "providerLimits": {"daily": 100, "monthly": 3000},
                    "hardLimits": {"daily": 85, "monthly": 2500},
                    "daily": {"sent": 0, "failed": 0, "quotaBlocked": 0, "limit": 85, "remaining": 85, "percent": 0},
                    "monthly": {"sent": 0, "failed": 0, "quotaBlocked": 0, "limit": 2500, "remaining": 2500, "percent": 0},
                    "verifiedEmails": 2,
                    "pendingEmails": 1,
                    "recent": [],
                },
                "generatedAt": fixtures.STAMP,
            })
        elif op == "finance":
            assert body["action"] == "report", "Layout checks must not change financial data"
            route.fulfill(json=finance_report())
        else:
            raise AssertionError("Unexpected admin mutation during usability checks: " + op)

    context.route(origin + "/admin/placements", api)
    response = page.goto(origin + "/admin/")
    assert "script-src 'self'" in response.headers["content-security-policy"]
    page.locator("#key").fill(fixtures.UNLOCK)
    page.get_by_role("button", name="Unlock", exact=True).click()
    page.locator("main nav").wait_for(state="attached")
    fixtures.idle(page)
    if width == 390:
        assert page.evaluate("""() => {
            const luminance = c => {
                const rgb=c.match(/[\\d.]+/g).slice(0,3).map(Number).map(n=>n/255)
                    .map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
                return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
            };
            const check=(text,bg)=>{
                const a=luminance(getComputedStyle(document.querySelector(text)).color);
                const b=luminance(getComputedStyle(document.querySelector(bg)).backgroundColor);
                return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5;
            };
            return check('.overviewTable thead th','.overviewQueue') &&
                check('.queueCount:not(.needsReview)','.queueCount:not(.needsReview)') &&
                check('.adminSession > summary','.adminSession > summary');
        }"""), "Admin light-mode text and status contrast"
    if os.environ.get("MW_REFERENCE_SHOTS") and width in (390, 1440):
        shots=Path(os.environ["MW_REFERENCE_SHOTS"])
        shots.mkdir(parents=True,exist_ok=True)
        page.screenshot(path=str(shots/f"admin-{name}-{width}.png"))
        page.locator("header > .mw-appearance-toggle").click()
        expect(page.locator("html")).to_have_attribute("data-appearance","dark")
        page.screenshot(path=str(shots/f"admin-{name}-dark-{width}.png"))
        page.locator("header > .mw-appearance-toggle").click()
        expect(page.locator("html")).to_have_attribute("data-appearance","light")
    expect(page.locator('#admin-section option[value="Rental owners"]')).to_have_count(1)
    expect(page.locator("#admin-section option")).to_have_count(16)
    expect(page.locator("[data-admin-tab]")).to_have_count(16)
    if width <= 700:
        expect(page.locator("#admin-section")).to_be_visible()
        expect(page.locator(".adminNav")).not_to_be_visible()
    else:
        expect(page.locator(".adminNav")).to_be_visible()
        expect(page.locator("#admin-section")).not_to_be_visible()

    for section in SECTIONS:
        navigate(page, section)
        bounded_layout(page, width, section)
        expect(page.locator(".stats")).to_have_count(1 if section == "Overview" else 0)
        if section == "Overview":
            expect(page.locator(".stats > div")).to_have_count(4)
            expect(page.locator(".stats > div > small:first-child")).to_have_text(
                ["Online drivers", "Active rides", "Needs review", "Settled rides"])
            expect(page.locator(".stats > div > b")).to_have_text(["13", "25", "25", "3"])
        else:
            heading = page.locator("main h2").first
            expect(heading).to_be_visible()
            heading_box = heading.bounding_box()
            assert 0 <= heading_box["y"] and heading_box["y"] + heading_box["height"] < 430, (width, section, "Content starts below the first screen")
            assert page.evaluate("scrollY") < 5, (width, section, "Navigation retained the previous page's scroll")
        if section == "Coverage":
            box = page.get_by_role("checkbox", name="Bobon")
            expect(box).to_be_checked()
            box.uncheck()
            expect(page.get_by_role("button", name="Save coverage")).to_be_enabled()
            page.get_by_role("button", name="Enable all").click()
            expect(box).to_be_checked()
            expect(page.get_by_role("button", name="Save coverage")).to_be_disabled()
        if section in ["Accounts", "Drivers", "Rides", "Wallet", "Activity", "Sponsored"]:
            expect(page.locator(".adminList > .adminRecord")).to_have_count(10)
            pager = page.locator(".adminPagination").first
            pager.get_by_role("button", name="Next page", exact=True).click()
            expect(page.locator(".adminList > .adminRecord")).to_have_count(10)
            pager.get_by_role("button", name="Next page", exact=True).click()
            expect(page.locator(".adminList > .adminRecord")).to_have_count(5)
            expect(pager.get_by_role("button", name="Next page", exact=True)).to_be_disabled()
            bounded_layout(page, width, section + " last page")
            refresh(page, requests)
            expect(page.locator(".adminList > .adminRecord")).to_have_count(5)
            expect(page.locator(".adminPagination")).to_contain_text("Page 3 of 3")
        if section == "Revenue":
            for subtab in ["Summary", "Rates & credits", "Partners & codes", "Ledger"]:
                page.locator(".revPanel").get_by_role("button", name=subtab, exact=True).click()
                bounded_layout(page, width, "Revenue / " + subtab)
                expand_all(page.locator(".revPanel details"))
                bounded_layout(page, width, "Revenue / " + subtab + " expanded")
                if subtab == "Rates & credits":
                    expect(page.get_by_role("button", name="Enable monetization", exact=True)).to_be_disabled()
                    expect(page.locator(".revPanel")).to_contain_text("Online payments need setup.")
                if subtab == "Partners & codes":
                    refresh(page, requests)
                    expect(page.locator(".revTabs").get_by_role("button", name=subtab, exact=True)).to_have_attribute("aria-pressed", "true")
                    expect(page.locator(".revDisclosure").filter(has=page.get_by_text("Create a campaign or code", exact=True))).to_have_attribute("open", "")
            page.locator(".revPanel").get_by_role("button", name="Summary", exact=True).click()
            dates = page.locator('.revPanel input[type="date"]')
            expect(dates).to_have_count(2)
            for date_input in dates.all():
                box = date_input.bounding_box()
                assert box["x"] >= 0 and box["x"] + box["width"] <= width + 1
            dates.nth(0).fill("2026-12-05")
            dates.nth(1).fill("2026-12-16")
            page.get_by_role("button", name="Apply dates", exact=True).click()
            expect(page.locator(".revPanel")).to_have_attribute("aria-busy", "false")
            page.locator(".revTabs").get_by_role("button", name="Ledger", exact=True).click()
            refresh(page, requests)
            expect(page.locator(".revTabs").get_by_role("button", name="Ledger", exact=True)).to_have_attribute("aria-pressed", "true")
            expect(dates.nth(0)).to_have_value("2026-12-05")
            expect(dates.nth(1)).to_have_value("2026-12-16")
            last_finance = next(request for request in reversed(requests) if request["op"] == "finance")
            # Philippine midnight on December 5 through December 17 (exclusive)
            # represents the selected inclusive December 5–16 reporting dates.
            assert last_finance["start"] == 1796400000000 and last_finance["end"] == 1797436800000
        if section in ["Fares & tariffs", "Routing & usage", "Drivers", "Activity", "Sponsored"]:
            # Closed advanced sections must also fit when intentionally opened.
            expand_all(page.locator(".adminContent details:not(.adminSession)"))
            bounded_layout(page, width, section + " expanded")
        if section == "Fares & tariffs":
            page.locator("#roadVehicle").select_option("0")
            page.locator("#roadBase").fill("77")
            page.locator("#roadDistance").fill("6")
            refresh(page, requests)
            expect(page.locator('[data-disclosure="road-editor"]')).to_have_attribute("open", "")
            expect(page.locator("#roadVehicle")).to_have_value("0")
            expect(page.locator("#roadBase")).to_have_value("77")
            expect(page.locator("#roadDistance")).to_have_value("6")
            bounded_layout(page, width, "Fares & tariffs refreshed draft")
        page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")

    navigate(page, "Accounts")
    search = page.get_by_role("searchbox", name="Search accounts", exact=True)
    search.fill("Person 24")
    expect(page.locator(".adminList > .adminRecord")).to_have_count(1)
    expect(page.locator(".adminList > .adminRecord")).to_contain_text("Person 24")
    expect(page.get_by_role("button", name="End sessions", exact=True)).to_be_disabled()
    expect(page.get_by_role("button", name="Disable", exact=True)).to_be_disabled()
    expect(page.get_by_role("button", name="Review ride", exact=True)).to_be_enabled()
    # Blurring the field used to allow the polling redraw to erase its query.
    page.locator("main h2").first.click()
    before = sum(r["op"] == "list" for r in requests)
    page.clock.fast_forward(15001)
    fixtures.until(page, lambda: sum(r["op"] == "list" for r in requests) > before)
    fixtures.idle(page)
    expect(search).to_have_value("Person 24")
    expect(page.locator(".adminList > .adminRecord")).to_have_count(1)
    expect(page.locator(".adminList > .adminRecord")).to_contain_text("Person 24")
    refresh(page, requests)
    expect(search).to_have_value("Person 24")
    expect(page.locator(".adminList > .adminRecord")).to_have_count(1)
    search.fill("no matching person")
    expect(page.locator(".adminList > .adminRecord")).to_have_count(0)
    expect(page.locator(".adminListCount")).to_have_text("No matching records.")
    expect(page.locator(".adminPagination")).not_to_be_visible()

    for section, label in [
        ("Drivers", "Search drivers"), ("Rides", "Search rides"),
        ("Wallet", "Search credits"), ("Activity", "Search activity"),
    ]:
        navigate(page, section)
        search = page.get_by_role("searchbox", name=label, exact=True)
        search.fill("Person 24")
        expect(page.locator(".adminList > .adminRecord")).to_have_count(1)
        expect(page.locator(".adminList > .adminRecord")).to_contain_text("Person 24")
        bounded_layout(page, width, section + " searched")
    navigate(page, "Activity")
    page.get_by_role("searchbox", name="Search activity", exact=True).fill("")
    expect(page.locator(".adminList > .adminRecord")).to_have_count(10)
    # The first event has invalid JSON; neither it nor hostile text in the
    # following events should break the list or become markup.
    first_details = page.locator(".adminList > .adminRecord").first.locator("details")
    expand_all(first_details)
    expect(first_details).to_contain_text("Saved details could not be read. The action record is still available.")
    second_details = page.locator(".adminList > .adminRecord").nth(1).locator("details")
    expand_all(second_details)
    expect(second_details).to_contain_text(HOSTILE)
    bounded_layout(page, width, "Activity malformed and hostile details")

    # A generic report can finish after a different Revenue view has mounted.
    # Its refreshed account data should be retained without replacing the
    # active finance subtab, date range, or host with a fresh Summary screen.
    for same_title, refreshed_passengers in [(False, 73), (True, 74)]:
        navigate(page, "Revenue" if same_title else "Overview")
        state["hold_list"] = True
        if same_title:
            # Deliberately start the generic background-read path while
            # Revenue is mounted. Returning to Revenue then has the same tab
            # name but a different host, exercising the requestMain guard.
            page.evaluate("void run('list')")
        else:
            page.clock.fast_forward(15001)
        fixtures.until(page, lambda: len(held_reads) == 1)
        assert page.evaluate("busy"), "The regression needs an outstanding background read"
        if same_title:
            navigate(page, "Overview", wait_for_read=False)
        navigate(page, "Revenue", wait_for_read=False)
        revenue_host = page.locator(".revPanel").element_handle()
        dates = page.locator('.revDates input[type="date"]')
        dates.nth(0).fill("2026-12-05")
        dates.nth(1).fill("2026-12-16")
        page.get_by_role("button", name="Apply dates", exact=True).click()
        expect(page.locator(".revPanel")).to_have_attribute("aria-busy", "false")
        page.locator(".revTabs").get_by_role("button", name="Ledger", exact=True).click()
        finance_reads = sum(request["op"] == "finance" for request in requests)

        state["hold_list"] = False
        held_route, held_data = held_reads.pop()
        held_data["passengers"] = refreshed_passengers
        held_route.fulfill(json=held_data)
        fixtures.idle(page)
        assert page.evaluate("latestData.passengers") == refreshed_passengers
        assert revenue_host.evaluate("node => node.isConnected && node === document.querySelector('.revPanel')"), "An older list response remounted the current Revenue view"
        expect(page.locator(".revTabs").get_by_role("button", name="Ledger", exact=True)).to_have_attribute("aria-pressed", "true")
        expect(dates.nth(0)).to_have_value("2026-12-05")
        expect(dates.nth(1)).to_have_value("2026-12-16")
        assert sum(request["op"] == "finance" for request in requests) == finance_reads, "A background list result must not silently reload the Revenue report"
        assert not held_reads

    # Service status is read-only: a report that began on Overview must update
    # its displayed snapshot together with freshness, even after navigation.
    # Otherwise new freshness metadata can label cached counters as current.
    navigate(page, "Overview")
    state["hold_list"] = True
    page.evaluate("void run('list')")
    fixtures.until(page, lambda: len(held_reads) == 1)
    navigate(page, "Routing & usage", wait_for_read=False)
    tomtom = page.locator('[data-routing-provider="tomtom"]')
    expect(tomtom.locator(".routingToday b")).to_have_text("480 requests")
    previous_measured = page.locator(".routingMeasured").inner_text()
    page.get_by_label("Usage history service", exact=True).select_option("osrm")
    page.get_by_label("Usage history range", exact=True).select_option("7")
    expand_all(tomtom.locator(".routingBudgetDetail"))
    expand_all(page.locator(".routingBreakdown"))
    expect(page.locator(".routingFreshness")).to_contain_text("Updating usage")

    # Keep the response safely within the real request timeout, while making
    # its server timestamp visibly different from the previously shown one.
    page.clock.fast_forward(2001)
    assert page.evaluate("busy"), "The Overview read must still be pending"
    snapshot = fixtures.usage(today=321, measured_at=page.evaluate("Date.now()"))
    osrm = next(provider for provider in snapshot["providers"] if provider["provider"] == "osrm")
    osrm.update(dailyUsed=17, dailyRemaining=583, monthlyUsed=17, rollingUsed=17,
                monthlyRemaining=17983, success=17,
                daily=[{"date": snapshot["day"], "used": 17, "success": 17, "failures": 0}])
    state["hold_list"] = False
    held_route, held_data = held_reads.pop()
    held_data["routingUsage"] = snapshot
    before_release = len(requests)
    held_route.fulfill(json=held_data)
    fixtures.idle(page)

    expect(tomtom.locator(".routingToday b")).to_have_text("279 requests")
    assert tomtom.locator(".routingToday progress").evaluate("el => [el.value, el.max]") == [321, 600]
    expected_measured = page.evaluate("""at => 'Last measured · ' + new Date(at).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric',
        minute: '2-digit', second: '2-digit'
    }) + ' PHT'""", snapshot["generatedAt"])
    assert expected_measured != previous_measured
    expect(page.locator(".routingMeasured")).to_have_text(expected_measured)
    expect(page.locator(".routingFreshness")).to_contain_text("Usage is up to date")
    expect(page.locator(".routingDashboard.outdated,.routingFreshness.warning,.routingFreshness.pending")).to_have_count(0)
    expect(page.get_by_label("Usage history service", exact=True)).to_have_value("osrm")
    expect(page.get_by_label("Usage history range", exact=True)).to_have_value("7")
    expect(page.locator(".routingHistory h3")).to_have_text("OSRM daily requests")
    expect(page.locator(".routingBreakdown")).to_have_attribute("open", "")
    expect(tomtom.locator(".routingBudgetDetail")).to_have_attribute("open", "")
    expect(page.locator(".routingBreakdown tbody tr")).to_have_count(7)
    expect(page.locator(".routingBreakdown tbody tr").first.locator("td").nth(1)).to_have_text("17")
    assert page.evaluate("latestData.routingUsage.generatedAt") == snapshot["generatedAt"]
    assert len(requests) == before_release, "The completed report should update Service status without another fetch"
    assert not held_reads
    bounded_layout(page, width, "Service status after an Overview read")

    # A poll completing while the user presses Lock must keep the click target.
    lock = page.locator("#lock").element_handle()
    lock.dispatch_event("pointerdown")
    before_lock = len(requests)
    page.evaluate("() => run('list')")
    assert len(requests) > before_lock
    assert lock.evaluate("node => node.isConnected && document.querySelector('#lock') === node")
    lock.dispatch_event("pointerup")

    assert not errors, errors
    assert not page.evaluate("cspViolations"), page.evaluate("cspViolations")
    content = page.locator("body").inner_text()
    assert all(secret not in content for secret in [fixtures.UNLOCK, fixtures.SESSION, fixtures.HIDDEN_PROVIDER_KEY])
    assert not any(r["op"] not in ["unlock", "list", "routingUsage", "finance", "safety", "compliance", "recoveryList"] for r in requests)
    context.close()
    print(name, width, "Super Admin usability PASS", flush=True)


def iphone_signin(browser, device):
    """Intercept every request. Use the dedicated admin HTML with synthetic credentials."""
    origin = "https://admin.matiwheels.com"
    html = (Path(__file__).resolve().parents[1] / "out/admin/index.html").read_text()
    html = html.replace('<form id="adminLogin">', '<form id="adminLogin" data-passkey="none">')
    context = browser.new_context(**device, service_workers="block")
    calls = []

    def serve(route):
        req = route.request
        if req.url == origin + "/" and req.method == "GET":
            return route.fulfill(body=html, headers={
                "Content-Type": "text/html; charset=utf-8",
                "Referrer-Policy": "same-origin",
                "Content-Security-Policy": "default-src 'none'; script-src 'self' 'nonce-MW_REQUEST_NONCE'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; form-action 'none'",
            })
        if req.url not in (origin + "/session", origin + "/admin/placements") or req.method != "POST":
            return route.abort()
        op = req.post_data_json["op"]
        if op == "safetyCount":
            return route.fulfill(json={"count": 0})
        calls.append(op)
        headers = req.all_headers()
        assert headers.get("origin") == origin
        assert headers.get("x-mw-browser") == "1"
        expected = fixtures.UNLOCK if op == "unlock" else fixtures.SESSION
        assert req.url == origin + "/session"
        assert "authorization" not in headers
        assert req.post_data_json["sessionProof"] == expected
        if len(calls) in (1, 3):
            return route.abort("failed")
        if op == "unlock":
            return route.fulfill(json={"token": fixtures.SESSION})
        assert op == "list"
        route.fulfill(json=sample_report(fixtures.STAMP))

    try:
        context.route("**/*", serve)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.goto(origin + "/")
        for attempt in range(2):
            page.locator("#key").fill(fixtures.UNLOCK)
            page.get_by_role("button", name="Unlock", exact=True).click()
            if not attempt:
                expect(page.locator("#notice a")).to_have_text("Restart sign-in")
                assert calls == ["unlock"]
                page.locator("#notice a").click()
                page.wait_for_load_state()
        expect(page.locator("#lock")).to_be_visible()
        assert calls == ["unlock", "unlock", "list", "list"]
        print("iPhone 13 WebKit synthetic admin unlock and dashboard recovery passed", flush=True)
    finally:
        context.close()


def main():
    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(fixtures.PagesHandler, directory=str(fixtures.ROOT))
    )
    Thread(target=server.serve_forever, daemon=True).start()
    origin = "http://127.0.0.1:" + str(server.server_port)
    try:
        with sync_playwright() as pw:
            for name in sys.argv[1:] or ["chromium", "webkit"]:
                binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
                browser = getattr(pw, name).launch(**({"executable_path": binary} if binary else {}))
                try:
                    if name == "webkit":
                        iphone_signin(browser, pw.devices["iPhone 13"])
                    for width in WIDTHS:
                        exercise_width(browser, name, origin, width)
                finally:
                    browser.close()
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
