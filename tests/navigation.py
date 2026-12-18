"""Real Leaflet navigation lifecycle; all map/routing traffic is intercepted."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote, urlsplit
import os, sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def payload(url):
    coordinates = unquote(urlsplit(url).path.rsplit("/", 1)[-1])
    start, end = [[float(v) for v in item.split(",")] for item in coordinates.split(";")]
    corner = [end[0], start[1]]
    return {"code": "Ok", "routes": [{
        "distance": 1000, "duration": 240,
        "geometry": {"coordinates": [start, corner, end]},
        "legs": [{"steps": [
            {"name": "Bay Road", "distance": 600, "duration": 144,
             "maneuver": {"type": "depart", "location": start}},
            {"name": "Market Road", "distance": 400, "duration": 96,
             "maneuver": {"type": "turn", "modifier": "left", "location": corner}},
            {"name": "", "distance": 0, "duration": 0,
             "maneuver": {"type": "arrive", "location": end}}
        ]}]
    }]}


def run(engine, name, base):
    launch = {"executable_path": os.environ["MW_CHROME"]} if name == "chromium" and "MW_CHROME" in os.environ else {}
    browser = engine.launch(**launch)
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    context.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
    routes, held, errors = [], [], []
    mode = {"value": "ok"}

    def route_response(route):
        routes.append(route.request.url)
        if mode["value"] == "hold":
            held.append(route)
        elif mode["value"] == "fail":
            route.fulfill(status=503, body="Unavailable")
        else:
            route.fulfill(json=payload(route.request.url))

    context.route("https://router.project-osrm.org/**", route_response)
    context.route(base + "/navigation.html", lambda route: route.fulfill(
        content_type="text/html",
        body="""<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
        <style>body{margin:0;background:#101112;padding:12px}#map{height:350px}</style>
        <div id="map"><div class="credit">© OpenStreetMap contributors</div></div>
        <script src="/leaf.js"></script><script src="/streets.js"></script></html>"""))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)
    try:
        page.goto(base + "/navigation.html")
        page.evaluate("""() => {
            window.testNow=Date.now();
            Date.now=()=>testNow;
            window.view=streets(document.querySelector('#map'),()=>{},()=>{},{testMode:true});
            window.trip={id:'navigation-test',s:2,a:0,b:1,v:0,origin:[6.95,126.21]};
            view.guide(trip);view.show(0,1,null,false,true);
        }""")

        def fix(position, accuracy=15, advance=2000):
            page.evaluate("""arg=>{
                testNow+=arg.advance;
                view.track({pos:arg.position,accuracy:arg.accuracy,at:testNow,remaining:30000},0);
            }""", {"position": position, "accuracy": accuracy, "advance": advance})

        assert page.locator(".mw-stage").text_content() == "01 / To pickup"
        assert page.locator(".mw-dot").count() == 2
        assert "126.21707" in unquote(page.locator(".mw-waze").get_attribute("href"))
        assert not routes
        fix([6.95, 126.21])
        page.get_by_text("Road route", exact=True).click()
        assert "current position is sent again" in page.locator(".mw-consent").inner_text()
        page.get_by_text("Not now", exact=True).click()
        assert not routes
        page.get_by_text("Road route", exact=True).click()
        page.get_by_text("Load route", exact=True).click()
        page.locator(".mw-instruction").filter(has_text="Turn left onto Market Road").wait_for()
        assert len(routes) == 1
        assert "4 min" in page.locator(".mw-distance").inner_text()
        assert page.locator(".mw-steps li").count() == 3
        assert page.evaluate("document.querySelector('.mw-guide').scrollWidth <= document.querySelector('.mw-guide').clientWidth")
        assert page.locator("#map").bounding_box()["height"] >= 250
        page.get_by_text("Overview", exact=True).click()
        assert page.locator(".mw-recenter").get_attribute("aria-pressed") == "false"
        page.get_by_text("Recenter", exact=True).click()
        assert page.locator(".mw-recenter").get_attribute("aria-pressed") == "true"

        # Stopping GPS preserves the route without presenting it as live.
        page.evaluate("view.track(null)")
        assert page.locator(".mw-navstatus").inner_text() == "GPS paused"
        assert page.locator(".mw-steps li").count() == 3
        assert "GPS" in page.locator(".mw-instruction").inner_text()

        # A poor fix cannot trigger a reroute.
        fix([6.954, 126.212], accuracy=100, advance=20000)
        assert page.locator(".mw-navstatus").inner_text() == "Weak GPS"
        assert len(routes) == 1
        # Two accurate off-route fixes do trigger a consented, throttled update.
        fix([6.954, 126.212])
        assert len(routes) == 1
        fix([6.9541, 126.212])
        page.wait_for_function("document.querySelector('.mw-navstatus').textContent==='Guidance ready'")
        assert len(routes) == 2

        # Provider failure leaves the previously loaded route available.
        mode["value"] = "fail"
        fix([6.959, 126.211], advance=20000)
        fix([6.9591, 126.211])
        page.locator(".mw-navnotice").filter(has_text="Could not refresh").wait_for()
        assert len(routes) == 3 and page.locator(".mw-steps li").count() == 3
        context.set_offline(True)
        page.locator(".mw-navstatus").filter(has_text="Offline").wait_for()
        assert "Loaded route kept" in page.locator(".mw-navnotice").inner_text()
        assert page.locator(".mw-steps li").count() == 3

        # A late result cannot leak from pickup to the next leg.
        page.evaluate("view.guide(null)")
        context.set_offline(False)
        mode["value"] = "hold"
        page.evaluate("testNow+=40000;view.guide(trip);view.show(0,1,null,false,true)")
        fix([6.95, 126.21])
        page.get_by_text("Road route", exact=True).click()
        page.get_by_text("Load route", exact=True).click()
        page.wait_for_function("document.querySelector('.mw-navstatus').textContent==='Loading route'")
        page.wait_for_timeout(40)
        assert len(held) == 1
        page.evaluate("trip={...trip,s:3};view.guide(trip)")
        try:
            held.pop().fulfill(json=payload(routes[-1]))
        except Exception:
            pass  # Chromium may already have cancelled the intercepted request.
        assert "At pickup" in page.locator(".mw-stage").text_content()
        assert "Start trip" in page.locator(".mw-instruction").inner_text()
        assert not page.locator(".mw-steps").is_visible()
        assert "6.9568,126.20755" in unquote(page.locator(".mw-waze").get_attribute("href"))
        page.evaluate("trip={...trip,s:4};view.guide(trip)")
        assert "On trip" in page.locator(".mw-stage").text_content()
        page.evaluate("window.nativeNavigationCalls=0;window.Mati={navigate:()=>nativeNavigationCalls++}")
        page.locator(".mw-waze").click()
        assert page.evaluate("nativeNavigationCalls") == 1
        page.evaluate("view.guide(null)")
        assert not page.locator(".mw-guide").count()
        assert not page.locator(".vehicle-dot").count()
        page.evaluate("""() => {
            view.destroy();
            view=streets(document.querySelector('#map'),()=>{},()=>{});
            view.guide(trip);view.show(0,1,null,false,true);
        }""")
        assert not page.locator(".mw-road").is_visible(), "Public demo must be disabled outside explicit test mode"
        assert page.locator(".mw-waze").is_visible()
        assert not errors, errors
        print(name, "navigation PASS")
    finally:
        browser.close()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "web")))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            for browser_name in sys.argv[1:] or ["chromium", "webkit"]:
                run(getattr(playwright, browser_name), browser_name, "http://127.0.0.1:" + str(server.server_port))
    finally:
        server.shutdown()
