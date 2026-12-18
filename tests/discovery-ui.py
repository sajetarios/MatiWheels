"""Synthetic passenger UI regression checks against a local static server only.

Run: python tests/discovery-ui.py
No request reaches a real account, database, map or payment service.
"""
import os
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright

ORIGIN = ""
POLICY = {"periodDays": 30, "minimumRating": 4.8, "minimumRatings": 3}
PASSENGER = {"role": "passenger", "name": "Pat Test", "approved": True,
             "register": False, "history": []}
CAR = {"ref": "paid-test", "driver": "Mika Test", "make": "Toyota", "model": "Vios",
       "year": 2024, "color": "Blue", "seats": 4, "v": 0, "rating": 4.95,
       "votes": 40, "sponsored": True, "monthlyTopRated": True,
       "monthlyRating": 4.95, "monthlyVotes": 20, "status": "Online"}
EARNED = {**CAR, "ref": "earned-test", "driver": "Alex Test", "sponsored": False}


def run(engine, name):
    browser = engine.launch()
    ctx = browser.new_context(viewport={"width": 390, "height": 844},
                              is_mobile=True, has_touch=True)
    ctx.add_init_script("sessionStorage.setItem('mwPilot:passenger','synthetic-old-session')")
    ctx.route("https://tile.openstreetmap.org/**", lambda r: r.abort())
    errors, requests, held, held_previous = [], [], [], []
    mode = {"error": False, "hold": False, "hold_previous": False, "legacy": False}

    def payload(body, auth):
        if auth.endswith("synthetic-new-session"):
            rows = []
        elif mode["legacy"]:
            rows = [{**CAR, "sponsored": False, "monthlyTopRated": False, "badge": "Top rated"}]
        else:
            rows = [CAR, EARNED]
        target = body.get("target")
        available = next((c for c in rows if not target or c["ref"] == target), None)
        return {"available": available, "choices": rows,
                "sponsored": [c for c in rows if c["sponsored"]],
                "monthlyTopRated": [c for c in rows if c["monthlyTopRated"]],
                "discoveryPolicy": POLICY}

    def api(route):
        body = route.request.post_data_json
        auth = route.request.headers.get("authorization", "")
        requests.append(body)
        if body["op"] == "get":
            route.fulfill(json=PASSENGER)
        elif body["op"] == "preview":
            if mode["hold"] and auth.endswith("synthetic-old-session"):
                held.append((route, payload(body, auth)))
            elif mode["error"]:
                route.fulfill(status=503, json={"error": "Synthetic unavailable service"})
            else:
                route.fulfill(json=payload(body, auth))
        elif body["op"] == "previous":
            rows = [] if auth.endswith("synthetic-new-session") else [{**CAR, "link": "old-driver-link", "preferred": True}]
            result = {"drivers": rows}
            if mode["hold_previous"] and auth.endswith("synthetic-old-session"):
                held_previous.append((route, result))
            else:
                route.fulfill(json=result)
        elif body["op"] == "request":
            route.fulfill(json={**PASSENGER, "trip": {**body, "id": "synthetic-ride",
                               "s": 1, "fare": 85, "minutes": 7}})
        else:
            route.fulfill(json=PASSENGER)

    ctx.route(ORIGIN + "/api/pilot", api)
    p = ctx.new_page()
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("dialog", lambda d: d.accept())
    p.goto(ORIGIN + "/passenger/")
    p.locator("#sponsoredDrivers .featuredDriver").wait_for()
    assert p.locator("#sponsoredDrivers .featuredDriver").count() == 1
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 2
    assert "Paid placement" in p.locator("#sponsoredDrivers").inner_text()
    assert "High rating maintained for a full month" in p.locator("#monthlyDrivers").inner_text()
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
    assert "Could not update drivers" in p.locator("#sponsoredDrivers").inner_text()
    mode["error"] = False
    mode["legacy"] = True
    p.evaluate("suggestions(true)")
    assert p.locator("#monthlyDrivers .featuredDriver").count() == 0
    assert "No qualifying driver" in p.locator("#monthlyDrivers").inner_text()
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
    with p.expect_request(lambda r: r.url.endswith("/api/pilot") and r.post_data_json.get("op") == "request") as booking:
        p.click("#rdBook")
    assert booking.value.post_data_json["target"] == "earned-test"
    assert not errors, errors
    print(name + ": visible paid/monthly shelves, mobile layout, stable refresh, error state, legacy rejection, session race and chosen-driver booking passed")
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
