"""Revenue form and request regressions against the production frontend/CSP.

Run after ``npm run build``. Every account, financial record, and API response
is synthetic. No production service or payment provider is contacted.
Responsive layout is covered separately by admin-usability.py.
"""

import importlib.util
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


def exercise(browser, name, origin):
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True
    )
    context.add_init_script("""window.cspViolations=[];
        addEventListener('securitypolicyviolation',e=>cspViolations.push(e.effectiveDirective));""")
    page = context.new_page()
    page.clock.install(time=fixtures.NOW)
    errors, requests, held, answers = [], [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept(
        answers.pop(0) if dialog.type == "prompt" else ""
    ))
    now = fixtures.STAMP
    drivers = [
        {"id": f"driver-{i:03}", "name": f"Driver {i:03}",
         "balance": 50000 + i, "until": 0}
        for i in range(105)
    ]
    rows = [
        {"event": f"event-{i:03}", "kind": "Advertising",
         "subject": "driver-001", "at": now, "credit": 0, "income": 1000,
         "cost": 0, "cash": 1000, "reference": f"receipt-{i:03}", "matched": None}
        for i in range(120)
    ]
    offers = [
        {"code": f"CODE{i:03}", "label": f"Campaign {i:03}", "kind": "Partner",
         "owner": None, "amount": 1000, "used": 0, "quota": 10,
         "ends": now + 86400000, "active": True}
        for i in range(110)
    ]
    state = {"initial_fail": True, "save_fail": False, "page_fail": False,
             "hold": False, "rate": 10, "enabled": False, "ready": False,
             "pass": 0, "rev": 0, "groupPercent": 7}

    def finance_report(body):
        return {
            "summary": [{"kind": "Advertising", "income": 120000, "cost": 0,
                         "cash": 120000, "credit": 0, "n": len(rows),
                         "unmatched": sum(not row["matched"] for row in rows)}],
            "rows": rows[body["page"] * 100:(body["page"] + 1) * 100],
            "offers": offers[body["offerPage"] * 100:(body["offerPage"] + 1) * 100],
            "drivers": drivers, "pending": [], "discrepancies": [],
            **{key: state[key] for key in ["rate", "enabled", "ready", "pass", "rev", "groupPercent"]},
        }

    def api(route):
        body = route.request.post_data_json
        requests.append(body)
        expected = fixtures.UNLOCK if body["op"] == "unlock" else fixtures.SESSION
        assert route.request.all_headers().get("authorization") == "Bearer " + expected
        if body["op"] == "unlock":
            route.fulfill(json={"token": fixtures.SESSION})
            return
        if body["op"] == "list":
            result = fixtures.report(fixtures.usage(measured_at=page.evaluate("Date.now()")))
            result.update(rate=state["rate"], rev=state["rev"], monetization=state["enabled"],
                          groupPercent=state["groupPercent"])
            route.fulfill(json=result)
            return
        assert body["op"] == "finance", "Unexpected action outside the Revenue fixture"
        action = body["action"]
        if action == "report":
            assert set(body) == {"op", "action", "start", "end", "page", "offerPage"}
            if state["initial_fail"]:
                state["initial_fail"] = False
                route.fulfill(status=503, json={"error": "Synthetic initial failure"})
            elif state["page_fail"] and body["page"] == 1:
                state["page_fail"] = False
                route.fulfill(status=503, json={"error": "Synthetic page failure"})
            elif state["hold"]:
                held.append((route, finance_report(body)))
            else:
                route.fulfill(json=finance_report(body))
            return
        assert action in ["settings", "offer", "match"], "Unexpected financial mutation"
        if state["save_fail"]:
            state["save_fail"] = False
            route.fulfill(status=409, json={"error": "Synthetic save failure"})
            return
        if action == "settings":
            assert body["rev"] == state["rev"]
            assert body["enabled"] is False, "The test must keep real charges off"
            assert isinstance(body["groupPercent"], int) and 0 <= body["groupPercent"] <= 100
            state.update(rate=body["rate"], enabled=body["enabled"],
                         groupPercent=body["groupPercent"], **{"pass": body["pass"]})
            state["rev"] += 1
        elif action == "match":
            row = next(row for row in rows if row["event"] == body["event"])
            assert row["cash"] == body["cents"]
            row["matched"] = body["ref"]
        route.fulfill(json={"ok": True})

    context.route(origin + "/admin/placements", api)
    response = page.goto(origin + "/admin/")
    assert "script-src 'self'" in response.headers["content-security-policy"]
    page.locator("#key").fill(fixtures.UNLOCK)
    page.get_by_role("button", name="Unlock", exact=True).click()
    page.locator("main nav").wait_for(state="attached")
    fixtures.idle(page)

    # The Overview shortcut must initialize the pricing panel, including when
    # its first report fails and is retried. It must not open Summary instead.
    page.get_by_role("button", name="Change commission rate", exact=True).click()
    panel = page.locator(".revPanel")
    notice = panel.locator('[role="status"]')

    def open_disclosure(title):
        summary = panel.get_by_text(title, exact=True)
        details = summary.locator("xpath=..")
        if details.get_attribute("open") is None:
            summary.click()
        expect(details).to_have_attribute("open", "")
        return details

    expect(notice).to_contain_text("Synthetic initial failure")
    panel.get_by_role("button", name="Retry report", exact=True).click()
    expect(panel.get_by_role("button", name="Rates & credits", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(panel.get_by_role("button", name="Retry report", exact=True)).to_be_hidden()
    expect(panel.get_by_role("button", name="Enable monetization", exact=True)).to_be_disabled()
    expect(panel.get_by_text("Online payments need setup.", exact=False)).to_be_visible()

    # Prepaid service balances remain searchable and bounded even with a large
    # driver set. Refresh rereads balances without losing the search or subtab.
    expect(panel.locator(".revDriverList .revRow")).to_have_count(10)
    panel.get_by_label("Find a driver", exact=True).fill("Driver 104")
    expect(panel.locator(".revDriverList .revRow")).to_have_count(1)
    drivers[104]["balance"] = 77777
    page.get_by_role("button", name="Refresh", exact=True).click()
    expect(panel.locator(".revDriverList .revRow")).to_contain_text("₱777.77")
    expect(panel.get_by_label("Find a driver", exact=True)).to_have_value("Driver 104")
    panel.get_by_label("Find a driver", exact=True).fill("")

    open_disclosure("Edit commission, discount & pass price")
    expect(panel.get_by_label("Group Ride discount (%)", exact=True)).to_have_value("7")
    panel.get_by_label("Commission (%)", exact=True).fill("10")
    panel.get_by_label("30-day zero-commission pass (₱)", exact=True).fill("100.001")
    before = len(requests)
    panel.get_by_role("button", name="Save prices", exact=True).click()
    expect(notice).to_contain_text("at most two decimal places")
    assert len(requests) == before, "Invalid decimal values must not be rounded and sent"
    panel.get_by_label("30-day zero-commission pass (₱)", exact=True).fill("499.99")
    panel.get_by_label("Commission (%)", exact=True).fill("12")
    panel.get_by_role("button", name="Save prices", exact=True).click()
    expect(notice).to_have_text("Saved.")
    assert any(body.get("action") == "settings" and body["pass"] == 49999 and
               body["rate"] == 12 and body["enabled"] is False and
               body["groupPercent"] == 7 for body in requests)

    # Saving unrelated prices must preserve the configured Group Ride discount,
    # rather than restoring its default 5%. An explicit edit still reaches the
    # existing settings endpoint and survives the subsequent report refresh.
    open_disclosure("Edit commission, discount & pass price")
    discount = panel.get_by_label("Group Ride discount (%)", exact=True)
    expect(discount).to_have_value("7")
    discount.fill("9")
    panel.get_by_role("button", name="Save prices", exact=True).click()
    expect(notice).to_have_text("Saved.")
    settings = [body for body in requests if body.get("action") == "settings"]
    assert [body["groupPercent"] for body in settings] == [7, 9]
    assert settings[-1]["pass"] == 49999 and settings[-1]["rate"] == 12
    open_disclosure("Edit commission, discount & pass price")
    expect(discount).to_have_value("9")

    panel.get_by_role("button", name="Partners & codes", exact=True).click()
    expect(panel.locator(".revRow")).to_have_count(10)
    create = panel.locator("details.revDisclosure").filter(
        has=page.locator("summary", has_text="Create a campaign or code")
    )
    assert create.get_attribute("open") is None
    open_disclosure("Create a campaign or code")
    panel.get_by_label("Unique code", exact=True).fill("SUMMER")
    panel.get_by_label("Public business name or offer name", exact=True).fill("Summer campaign")
    panel.get_by_label("Advertising price (₱)", exact=True).fill("100.25")
    state["save_fail"] = True
    panel.get_by_role("button", name="Create", exact=True).click()
    expect(notice).to_contain_text("Synthetic save failure")
    expect(create).to_have_attribute("open", "")
    expect(panel.get_by_label("Unique code", exact=True)).to_have_value("SUMMER")
    expect(panel.get_by_label("Advertising price (₱)", exact=True)).to_have_value("100.25")
    panel.get_by_role("button", name="Create", exact=True).click()
    expect(notice).to_have_text("Saved.")
    expect(create).to_have_attribute("open", "")
    assert any(body.get("action") == "offer" and body["code"] == "SUMMER" and
               body["cents"] == 10025 and body["quota"] == 1 for body in requests)
    page.get_by_role("button", name="Refresh", exact=True).click()
    expect(panel).to_have_attribute("aria-busy", "false")
    expect(panel.get_by_role("button", name="Partners & codes", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(create).to_have_attribute("open", "")

    panel.get_by_role("button", name="Ledger", exact=True).click()
    panel.get_by_label("From · PHT", exact=True).fill("2026-12-10")
    panel.get_by_label("Through", exact=True).fill("2026-12-18")
    panel.get_by_role("button", name="Apply dates", exact=True).click()
    expect(panel).to_have_attribute("aria-busy", "false")
    expect(panel.locator(".revRow")).to_have_count(10)
    before = sum(body.get("action") == "report" for body in requests)
    for _ in range(9):
        panel.get_by_role("button", name="Next", exact=True).click()
    expect(panel.get_by_text("Page 10", exact=True)).to_be_visible()
    assert sum(body.get("action") == "report" for body in requests) == before
    state["page_fail"] = True
    panel.get_by_role("button", name="Next", exact=True).click()
    expect(notice).to_contain_text("Synthetic page failure")
    expect(panel.get_by_text("Page 10", exact=True)).to_be_visible()
    panel.get_by_role("button", name="Next", exact=True).click()
    expect(panel.get_by_text("Page 11", exact=True)).to_be_visible()
    expect(panel.locator(".revRow")).to_have_count(10)

    # Invalid reconciliation must not send a mutation; a valid entry must keep
    # the exact signed amount and selected event while refreshing the report.
    before = sum(body.get("action") == "match" for body in requests)
    answers.extend(["STMT-100", "11.00"])
    panel.get_by_role("button", name="Match statement", exact=True).first.click()
    expect(notice).to_contain_text("must match this entry's net cash")
    assert sum(body.get("action") == "match" for body in requests) == before
    answers.extend(["STMT-100", "10.00"])
    panel.get_by_role("button", name="Match statement", exact=True).first.click()
    expect(notice).to_have_text("Saved.")
    assert any(body.get("action") == "match" and body["event"] == "event-100" and
               body["ref"] == "STMT-100" and body["cents"] == 1000 for body in requests)

    # A pending report disables local controls and ignores another global
    # Refresh. The final response preserves the date filter and visible page.
    last_report = next(body for body in reversed(requests) if body.get("action") == "report")
    state["hold"] = True
    page.get_by_role("button", name="Refresh", exact=True).click()
    fixtures.until(page, lambda: len(held) == 1)
    expect(panel).to_have_attribute("aria-busy", "true")
    expect(panel.get_by_role("button", name="Summary", exact=True)).to_be_disabled()
    before = len(requests)
    page.get_by_role("button", name="Refresh", exact=True).click()
    assert len(requests) == before
    state["hold"] = False
    route, result = held.pop()
    route.fulfill(json=result)
    expect(panel).to_have_attribute("aria-busy", "false")
    expect(panel.get_by_role("button", name="Ledger", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(panel.get_by_text("Page 11", exact=True)).to_be_visible()
    expect(panel.get_by_label("From · PHT", exact=True)).to_have_value("2026-12-10")
    assert next(body for body in reversed(requests) if body.get("action") == "report") == last_report
    assert not errors, errors
    assert not page.evaluate("cspViolations"), page.evaluate("cspViolations")
    assert not answers
    context.close()
    print(name, "Revenue mutations, failure recovery and refresh state PASS", flush=True)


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
                    exercise(browser, name, origin)
                finally:
                    browser.close()
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
