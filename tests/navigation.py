"""Local navigation/voice/layout checks; all GPS, speech and service traffic is synthetic."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import unquote, urlsplit
import os, struct, subprocess, sys, time, zlib

from playwright.sync_api import sync_playwright
from navigation_recovery import exercise_cached_route_retry, exercise_gps_waiting_retry

ROOT = Path(__file__).resolve().parents[1]
SPEECH = """() => {
    window.tts={messages:[],records:[],cancels:0,active:null,fail:false};
    window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:{
        getVoices:()=>[{lang:'en-PH',name:'Synthetic local voice',localService:true}],
        cancel(){tts.cancels++;tts.active=null;},
        speak(utterance){
            if(tts.fail)throw Error('Synthetic unavailable voice');
            tts.messages.push(utterance.text);tts.records.push(utterance);
            tts.active=utterance;utterance.onstart?.();
        },
        resume(){},addEventListener(){},removeEventListener(){}
    }});
    window.testHidden=false;
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>testHidden});
}"""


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


def routing_payload(start, end, trip_id, stage, now, revision=1, provider="tomtom"):
    url = "https://fixture.invalid/" + ";".join(",".join(str(v) for v in [p[1], p[0]]) for p in [start, end])
    return {"status": "ready", "tripId": trip_id, "stage": stage,
            "route": payload(url), "provider": provider, "trafficAware": provider == "tomtom",
            "trafficDelaySeconds": 30 if provider == "tomtom" else 0,
            "trafficSections": [{"startPointIndex": 1, "endPointIndex": 2, "magnitudeOfDelay": 2}]
                if provider == "tomtom" else None,
            "generatedAt": now, "freshUntil": now + 90000, "expiresAt": now + 600000,
            "revision": str(revision), "attribution": "© TomTom" if provider == "tomtom" else "OSRM"}


def run(engine, name, base):
    binary = os.environ.get("MW_CHROME" if name == "chromium" else "MW_WEBKIT")
    launch = {"executable_path": binary} if binary else {}
    browser = engine.launch(**launch)
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    context.add_init_script("(" + SPEECH + ")()")
    context.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
    routes, held, errors = [], [], []
    mode = {"value": "ok"}
    current_position = [6.95, 126.21]

    def route_response(route):
        request = route.request.post_data_json
        routes.append(request)
        assert request["op"] == "route" and request["role"] == "driver" and request["consent"] is True
        assert "pos" not in request and "origin" not in request, "Provider endpoints come from the centralized trip"
        result = {"routing": routing_payload(current_position, [6.95012,126.21707] if request["s"] == 2 else [6.9568,126.20755],
                                            request["id"], request["s"], page.evaluate("testNow"), len(routes))}
        mode["last"] = result["routing"]
        if mode["value"] == "hold":
            held.append((route, result))
        elif mode["value"] == "fail":
            route.fulfill(status=503, body="Unavailable")
        else:
            route.fulfill(json=result)

    context.route(base + "/api/navigation-test", route_response)
    context.route(base + "/navigation.html", lambda route: route.fulfill(
        content_type="text/html",
        body="""<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
        <style>body{margin:0;background:#101112;padding:12px}#mapStage{height:620px}#map{height:100%}</style>
        <div id="mapStage" class="mw-mapstage"><div id="map"><div class="credit">© OpenStreetMap contributors</div></div></div>
        <script src="/leaf.js"></script><script src="/coverage.js"></script><script src="/streets.js"></script></html>"""))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(getattr(error, "stack", str(error))))
    page.set_default_timeout(5000)
    try:
        page.goto(base + "/navigation.html")
        page.evaluate("""() => {
            window.testNow=Date.now();
            Date.now=()=>testNow;
            window.startAllowed=false;window.startCalls=0;
            window.testRoute=(payload,{signal}={})=>fetch('/api/navigation-test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal}).then(response=>{if(!response.ok)throw Error('Unavailable');return response.json()});
            window.view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:testRoute,
                onStartNavigation:async()=>{startCalls++;return startAllowed;}});
            window.trip={id:'navigation-test',s:2,a:0,b:1,v:0,origin:[6.95,126.21]};
            view.guide(trip);view.show(0,1,null,false,true);
        }""")

        def fix(position, accuracy=15, advance=2000):
            current_position[:] = position
            page.evaluate("""arg=>{
                testNow+=arg.advance;
                view.track({pos:arg.position,accuracy:arg.accuracy,at:testNow,remaining:30000},0);
            }""", {"position": position, "accuracy": accuracy, "advance": advance})

        def road_control():
            if page.locator(".mw-options").get_attribute("open") is None:
                page.locator(".mw-options > summary").click()
            page.locator(".mw-road").click()

        def spoken():
            return page.evaluate("tts.messages.filter(text=>text!=='Voice guidance on.')")

        assert page.locator(".mw-stage").text_content() == "To pickup"
        assert page.locator(".mw-dot").count() == 2
        assert page.locator("a[href*='waze.com'],.mw-waze").count() == 0
        assert not routes and not spoken()
        page.locator(".mw-start").click()
        page.wait_for_function("() => startCalls===1")
        assert page.locator(".mw-consent").is_hidden()
        assert not routes and not spoken(), "Declining GPS cannot start route guidance"
        if page.locator(".mw-voice").get_attribute("aria-pressed") == "true":
            page.locator(".mw-voice").click()
        fix([6.95, 126.21])
        road_control()
        assert "current position is sent again" in page.locator(".mw-consent").inner_text()
        page.get_by_text("Not now", exact=True).click()
        assert not routes
        road_control()
        page.get_by_text("Load route", exact=True).click()
        page.locator(".mw-instruction").filter(has_text="Turn left onto Market Road").wait_for()
        assert len(routes) == 1 and not spoken(), "Loading a route must not enable voice automatically"
        assert "4 min" in page.locator(".mw-distance").inner_text()
        assert page.locator(".mw-steps li").count() == 3
        assert page.evaluate("document.querySelector('.mw-guide').scrollWidth <= document.querySelector('.mw-guide').clientWidth")
        assert page.locator("#map").bounding_box()["height"] >= 400
        assert page.locator(".mw-recenter").get_attribute("aria-pressed") == "true"
        assert page.locator(".leaflet-control-zoom-in").is_visible()
        assert page.locator(".mw-traffic-segment").count() == 1
        assert page.locator(".mw-traffic-status").get_attribute("data-traffic") == "moderate"
        assert page.locator(".mw-signal").inner_text() == "Moderate traffic"
        assert page.locator(".mw-navfooter .mw-traffic-status").is_visible()
        assert page.locator(".mw-incident").count() == 1
        page.get_by_role("button", name="Drive view").click()
        assert page.locator(".mw-drive").get_attribute("aria-pressed") == "true"
        assert page.locator(".mw-drive-window").get_attribute("data-drive-view") == "route"
        assert page.locator(".mw-drive-window").get_attribute("data-pitch") == "on"
        assert "Route up" in page.locator(".mw-drive-status").inner_text()
        assert page.locator("#map").evaluate("e=>getComputedStyle(e).transform.startsWith('matrix3d')")
        page.evaluate("""() => {
            testNow+=500;
            view.track({pos:[6.95,126.21],accuracy:15,heading:90,at:testNow,remaining:30000},0);
        }""")
        assert page.locator(".mw-drive-window").get_attribute("data-drive-view") == "heading"
        assert page.locator(".mw-drive-status").inner_text() == "Heading up"
        assert page.evaluate("document.querySelector('.mw-drive-window').style.getPropertyValue('--mw-drive-angle')") == "-90deg"
        assert page.locator(".mw-drive-window > .credit").is_visible()
        assert page.locator(".leaflet-control-zoom-in").is_hidden()
        assert page.locator(".mw-traffic-segment").count() == 1
        assert len(routes) == 1, "Changing perspective cannot request a new route"
        page.get_by_role("button", name="Map view").click()
        assert page.locator(".mw-drive-window").count() == 0
        assert page.locator("#map .credit").is_visible()
        assert page.locator(".leaflet-control-zoom-in").is_visible()
        # Speech is opt-in; identical GPS polls cannot repeat a direction.
        page.locator(".mw-voice").click()
        assert page.locator(".mw-voice").get_attribute("aria-pressed") == "true"
        assert len(spoken()) == 1 and "turn left" in spoken()[-1].lower()
        page.evaluate("for(let i=0;i<4;i++)view.guide(trip)")
        fix([6.95, 126.21])
        assert len(spoken()) == 1
        page.locator(".mw-repeat").click()
        assert len(spoken()) == 2
        page.evaluate("tts.records.at(-2).onerror?.({error:'interrupted'})")
        assert page.locator(".mw-voice").get_attribute("aria-pressed") == "true"
        # Crossing a cue boundary cancels the old spoken distance even before
        # the anti-chatter interval permits the next announcement.
        fix([6.95, 126.213], advance=500)
        assert page.evaluate("tts.active===null")
        assert len(spoken()) == 2
        fix([6.95, 126.213], advance=1500)
        assert len(spoken()) == 3
        page.get_by_role("button", name="Overview").click()
        assert page.locator(".mw-recenter").get_attribute("aria-pressed") == "false"
        page.locator(".mw-recenter").click()
        assert page.locator(".mw-recenter").get_attribute("aria-pressed") == "true"

        # Hidden pages and fixes that expire cancel speech immediately.
        before = len(spoken())
        page.evaluate("testHidden=true;document.dispatchEvent(new Event('visibilitychange'))")
        assert page.evaluate("tts.active===null")
        fix([6.95, 126.213])
        assert len(spoken()) == before
        page.evaluate("testHidden=false;document.dispatchEvent(new Event('visibilitychange'))")
        page.evaluate("testNow+=31000;view.guide(trip)")
        assert page.evaluate("tts.active===null")
        assert page.locator(".mw-repeat").is_disabled()

        # Stopping GPS preserves the route without presenting it as live.
        page.evaluate("view.track(null)")
        assert page.locator(".mw-navstatus").inner_text() == "GPS paused"
        assert page.locator(".mw-steps li").count() == 3
        assert "GPS" in page.locator(".mw-instruction").inner_text()
        assert page.evaluate("tts.active===null")

        # A poor fix cannot trigger a reroute.
        before = len(spoken())
        fix([6.954, 126.212], accuracy=100, advance=20000)
        assert page.locator(".mw-navstatus").inner_text() == "Weak GPS"
        assert len(routes) == 1 and len(spoken()) == before
        # Two accurate off-route fixes do trigger a consented, throttled update.
        fix([6.954, 126.212])
        assert len(routes) == 1 and page.evaluate("tts.active===null")
        fix([6.9541, 126.212])
        page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Guidance ready'")
        assert len(routes) == 2

        # Provider failure leaves the previously loaded route available.
        mode["value"] = "fail"
        fix([6.959, 126.211], advance=40000)
        fix([6.9591, 126.211])
        page.locator(".mw-navnotice").filter(has_text="Could not refresh").wait_for(state="attached")
        assert len(routes) == 3 and page.locator(".mw-steps li").count() == 3
        assert page.evaluate("tts.active===null")
        before = len(spoken())
        context.set_offline(True)
        page.locator(".mw-navstatus").filter(has_text="Offline").wait_for()
        assert "Loaded route kept" in page.locator(".mw-navnotice").text_content()
        assert page.locator(".mw-steps li").count() == 3
        fix([6.9592, 126.211])
        assert len(spoken()) == before and page.evaluate("tts.active===null")

        # Repeated provider failures must recover after reconnecting. Advance
        # the synthetic clock while offline so no real backoff wait is needed.
        def wait_for_route_count(expected):
            deadline = time.monotonic() + 5
            while len(routes) < expected and time.monotonic() < deadline:
                page.wait_for_timeout(20)
            assert len(routes) == expected
            page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent!=='Rerouting'")

        for delay in (61000, 121000):
            context.set_offline(True)
            fix([6.9592, 126.211], advance=delay)
            expected = len(routes) + 1
            context.set_offline(False)
            wait_for_route_count(expected)
        assert len(routes) == 5, "The first three failures were exercised"
        context.set_offline(True)
        fix([6.9592, 126.211], advance=241000, accuracy=100)
        mode["value"] = "ok"
        context.set_offline(False)
        page.wait_for_timeout(50)
        assert len(routes) == 5, "Reconnect cannot route using weak GPS"
        page.evaluate("testHidden=true;document.dispatchEvent(new Event('visibilitychange'))")
        fix([6.9592, 126.211])
        page.wait_for_timeout(50)
        assert len(routes) == 5, "Hidden pages cannot restart recovery"
        page.evaluate("testNow+=31000;testHidden=false;document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_timeout(50)
        assert len(routes) == 5, "Resume cannot route using an expired GPS fix"
        fix([6.9592, 126.211])
        wait_for_route_count(6)
        assert page.locator(".mw-navstatus").inner_text() == "Guidance ready"
        assert page.locator(".mw-steps li").count() == 3

        # A late result cannot leak from pickup to the next leg.
        page.evaluate("view.guide(null)")
        context.set_offline(False)
        mode["value"] = "hold"
        page.evaluate("testNow+=40000;view.guide(trip);view.show(0,1,null,false,true)")
        fix([6.95, 126.21])
        road_control()
        page.get_by_text("Load route", exact=True).click()
        page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Loading route'")
        page.wait_for_timeout(40)
        assert len(held) == 1
        page.evaluate("trip={...trip,s:3};view.guide(trip)")
        try:
            pending, result = held.pop()
            pending.fulfill(json=result)
        except Exception:
            pass  # Chromium may already have cancelled the intercepted request.
        assert "At pickup" in page.locator(".mw-stage").text_content()
        assert "Start trip" in page.locator(".mw-instruction").inner_text()
        assert not page.locator(".mw-steps").is_visible()
        assert page.evaluate("tts.active===null")
        page.evaluate("trip={...trip,s:4};view.guide(trip)")
        assert "On trip" in page.locator(".mw-stage").text_content()
        page.evaluate("view.guide(null)")
        assert not page.locator(".mw-guide").count()
        assert not page.locator(".vehicle-dot").count()
        assert page.evaluate("tts.active===null")
        # Native WebViews use their speech bridge instead of an external app.
        mode["value"] = "ok"
        page.evaluate("""() => {
            testNow+=40000;
            window.nativeSpeech=[];window.nativeStops=0;
            window.Mati={voiceAvailable:()=>true,speak:(text,rideId,stage)=>{
                    nativeSpeech.push({text,rideId,stage});return true;},
                stopSpeaking:()=>nativeStops++};
            view.guide(trip);view.show(0,1,null,false,true);
        }""")
        fix([6.95, 126.21])
        road_control()
        page.get_by_text("Load route", exact=True).click()
        page.locator(".mw-instruction").filter(has_text="Turn left onto Market Road").wait_for()
        page.locator(".mw-voice").click()
        assert page.evaluate("nativeSpeech.some(cue=>cue.text.toLowerCase().includes('turn left'))")
        assert page.evaluate("nativeSpeech.every(cue=>cue.rideId===trip.id && cue.stage===trip.s)"), "Native speech must remain scoped to the current trip and leg"
        page.evaluate("view.guide(null)")
        assert page.evaluate("nativeStops>0")
        # A device speech failure is shown as unavailable, and a delayed GPS
        # acceptance cannot open routing consent for a different trip leg.
        page.evaluate("""() => {
            delete window.Mati;view.destroy();
            view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:testRoute,
                onStartNavigation:()=>new Promise(resolve=>window.resolveStart=resolve)});
            trip={...trip,s:2};view.guide(trip);view.show(0,1,null,false,true);tts.fail=true;
        }""")
        page.locator(".mw-voice").click()
        assert page.locator(".mw-voice").get_attribute("aria-pressed") == "false"
        assert page.locator(".mw-voice-status").is_visible()
        assert not page.locator(".mw-repeat").is_enabled()
        page.evaluate("tts.fail=false")
        page.locator(".mw-start").click()
        page.wait_for_function("() => typeof resolveStart==='function'")
        page.evaluate("trip={...trip,s:3};view.guide(trip);resolveStart(true)")
        assert page.locator(".mw-consent").is_hidden()
        assert "At pickup" in page.locator(".mw-stage").text_content()
        assert page.evaluate("tts.active===null")
        # A failed provider must not stay under a generic waiting message.
        page.evaluate("""() => {
            view.destroy();testNow+=40000;
            view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:async()=>({
                status:'unavailable',reason:'provider-request-rejected',retryAfterMs:30000})});
            trip={...trip,s:2,routing:null};view.guide(trip);view.show(0,1,null,false,true)
        }""")
        fix([6.95,126.21])
        road_control()
        page.get_by_text("Load route", exact=True).click()
        page.locator(".mw-flow-detail").filter(has_text="Provider could not route").wait_for()
        assert page.locator(".mw-start").is_disabled()
        assert "Retry in" in page.locator(".mw-flow-detail").inner_text()
        # A visible driver refreshes after 90 seconds of movement, or five
        # minutes stopped in traffic. Neither path repeats the same voice cue.
        page.evaluate("""() => {
            view.destroy();testNow+=40000;
            view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:testRoute});
            trip={...trip,s:2};view.guide(trip);view.show(0,1,null,false,true);
        }""")
        fix([6.95,126.21])
        road_control()
        page.get_by_text("Load route", exact=True).click()
        page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Guidance ready'")
        page.locator(".mw-voice").click()
        voice_count = len(spoken())
        initial = len(routes)
        fix([6.95,126.21], advance=91000)
        assert "Traffic update pending" in page.locator(".mw-traffic-status").inner_text()
        assert page.locator(".mw-incident").count() == 0
        assert page.locator(".mw-traffic-segment").count() == 0, "Stale incident colors must be removed"
        page.wait_for_timeout(50)
        assert len(routes) == initial, "Stationary refresh must wait for the five-minute interval"
        fix([6.95,126.21], advance=211000)
        page.wait_for_function("() => document.querySelector('.mw-traffic-status').textContent.includes('TomTom traffic ETA')")
        assert len(routes) == initial + 1 and routes[-1]["reason"] == "refresh"
        assert len(spoken()) == voice_count, "Traffic updates must not repeat an unchanged upcoming maneuver"
        fix([6.95,126.2104], advance=91000)
        page.wait_for_function("() => document.querySelector('.mw-traffic-status').textContent.includes('TomTom traffic ETA')")
        assert len(routes) == initial + 2 and routes[-1]["reason"] == "refresh"
        assert len(spoken()) == voice_count
        assert "delay at last update" in page.locator(".mw-traffic-status").inner_text()
        # The service may keep the same route while protecting its allowance.
        # Its notice and retry delay still apply to that unchanged revision.
        page.evaluate("""state=>{
            trip.routing={...state,reason:'free-limit-protected',retryAfterMs:300000};view.guide(trip);
        }""", mode["last"])
        notice = page.locator(".mw-navnotice").text_content()
        assert "Routing allowance protected" in notice, notice
        fix([6.95,126.211], advance=91000)
        page.wait_for_timeout(50)
        assert len(routes) == initial + 2, "The shared route's server retry delay must be honored"
        page.evaluate("testHidden=true;document.dispatchEvent(new Event('visibilitychange'))")
        fix([6.95,126.211], advance=301000)
        page.wait_for_timeout(50)
        assert len(routes) == initial + 2, "Hidden driver pages must not refresh routes"
        page.evaluate("testHidden=false;testNow+=610000;view.guide(trip)")
        assert page.locator(".mw-steps").is_hidden()
        assert page.locator(".mw-repeat").is_disabled()
        assert "expired" in page.locator(".mw-navnotice").text_content()
        page.evaluate("""() => {
            delete window.Mati;view.destroy();
            view=streets(document.querySelector('#map'),()=>{},()=>{});
            view.guide(trip);view.show(0,1,null,false,true);
        }""")
        assert page.locator(".mw-road").get_attribute("hidden") is not None, "Routing must be disabled without an authenticated transport"
        assert not page.locator("a[href*='waze.com'],.mw-waze").count()
        assert not errors, errors
        print(name, "navigation and voice PASS")
        exercise_cached_route_retry(browser, name, base, routing_payload)
        exercise_gps_waiting_retry(browser, name, base, routing_payload)
        exercise_basemap_recovery(browser, name, base)
        exercise_traffic_source_suspension(browser, name, base)
        exercise_native_bridge(browser, name, base)
        exercise_traffic_and_alternatives(browser, name, base)
        exercise_route_policy_retirement(browser, name, base)
        exercise_layout(browser, name, base)
    finally:
        browser.close()


def exercise_route_policy_retirement(browser, name, base):
    """Retired routes lose geometry, speech and alternatives, then recover safely."""
    for passenger in [False, True]:
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script("(" + SPEECH + ")()")
        ctx.route("https://**", lambda route: route.abort())
        ctx.route(base + "/route-policy.html", lambda route: route.fulfill(content_type="text/html", body="""
            <!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
            <style>#mapStage{height:620px}#map{height:100%}</style>
            <div id="mapStage" class="mw-mapstage"><div id="map"><div class="credit">Map data attribution</div></div></div>
            <script src="/leaf.js"></script><script src="/coverage.js"></script><script src="/streets.js"></script></html>"""))
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        try:
            page.goto(base + "/route-policy.html")
            now = page.evaluate("Date.now()")
            ready = routing_payload([6.95, 126.21], [6.9568, 126.20755], "policy-fixture", 4, now)
            ready.update({"trafficDelaySeconds": 0, "trafficSections": [], "routePolicyVersion": 1})
            ready["alternatives"] = [
                {"index": index, "route": ready["route"], "duration": 240 + index * 60,
                 "distance": 1000, "label": "Synthetic route " + str(index + 1)}
                for index in range(2)
            ]
            ready["selectedIndex"] = 0
            page.evaluate("""({ready,passenger,now})=>{
                window.policyReady=ready;window.policyPassenger=passenger;window.policyNow=now;Date.now=()=>policyNow;
                window.policyTrip={id:'policy-fixture',s:4,a:0,b:1,v:0,routing:ready};
                window.view=streets(document.querySelector('#map'),()=>{},()=>{},{passenger,
                    requestRoute:async()=>({routing:{status:'waiting',reason:'route-refresh-required'}}),
                    selectRoute:async()=>({routing:ready})});
                view.guide(policyTrip,passenger);view.show(0,1,null,passenger,true);
                view.track({pos:[6.95,126.21],accuracy:10,at:now,remaining:30000},4);
            }""", {"ready": ready, "passenger": passenger, "now": now})
            # A ready route exposes the step control, but its enclosing route
            # details must be opened before asserting browser visibility.
            assert page.locator(".mw-steps").evaluate("node => !node.hidden")
            page.locator(".mw-options > summary").click()
            assert page.locator(".mw-steps").is_visible()
            assert page.locator(".mw-traffic-status").get_attribute("data-traffic") == "unknown"
            assert page.locator(".mw-signal").inner_text() == "No reported delay"
            assert page.locator('path[stroke="#229bff"]').count() > 0
            assert page.locator('path[stroke="#22c55e"]').count() == 0
            if not passenger:
                assert page.locator(".mw-alt-pill:visible").count() == 2
            for reason, notice in [("route-refresh-required", "fresh road check"), ("no-valid-route", "No accessible road route")]:
                cancels = page.evaluate("tts.cancels")
                page.evaluate("""reason=>{
                    window.policyPrevious=policyTrip.routing;policyNow+=1000;
                    policyTrip.routing={status:'waiting',tripId:policyTrip.id,stage:4,route:null,reason,invalidatedAt:policyNow};
                    view.guide(policyTrip,policyPassenger);
                }""", reason)
                assert page.locator(".mw-steps").is_hidden()
                assert page.locator(".mw-repeat").is_hidden()
                if not passenger:
                    assert page.locator(".mw-repeat").is_disabled()
                assert page.locator(".mw-alt-pill:visible").count() == 0
                assert page.locator(".mw-alt-route").count() == 0
                assert page.locator('path[stroke="#229bff"]').count() == 0
                assert "No road ETA" in page.locator(".mw-distance").inner_text()
                # The detailed notice is inside navigation options; the same
                # explanation must also be visible on the map card.
                assert notice in page.locator(".mw-navnotice").text_content()
                visible_notice = page.locator(".mw-flow-detail")
                assert visible_notice.is_visible()
                assert notice in visible_notice.inner_text(), (name, passenger, reason, visible_notice.inner_text())
                assert page.evaluate("tts.cancels") > cancels
                # Neither a reviewed v1 response nor a legacy/older unseen poll
                # can restore geometry after the server's invalidation event.
                for replay in ["reviewed", "legacy", "older-unseen"]:
                    page.evaluate("""replay=>{
                        const old={...policyPrevious};
                        if(replay==='legacy')delete old.routePolicyVersion;
                        if(replay==='older-unseen'){old.revision='late-other';old.generatedAt=policyNow-1;}
                        policyTrip.routing=old;view.guide(policyTrip,policyPassenger);
                    }""", replay)
                    assert page.locator(".mw-steps").is_hidden(), replay
                    assert page.locator('path[stroke="#229bff"]').count() == 0, replay
                # A newly checked route restores guidance through the same API.
                page.evaluate("""()=>{
                    policyNow+=1000;
                    policyTrip.routing={...policyReady,routePolicyVersion:1,revision:'checked-'+policyNow,
                        generatedAt:policyNow,freshUntil:policyNow+90000,expiresAt:policyNow+600000};
                    view.guide(policyTrip,policyPassenger);
                }""")
                assert page.locator(".mw-steps").is_visible()
                assert page.locator('path[stroke="#229bff"]').count() > 0
            assert not errors, errors
        finally:
            ctx.close()
    print(name, "route safety retirement, neutral traffic and checked recovery PASS")


def exercise_preview_sync(page, passenger):
    """Hold the rendered WebGL frame still while changing Leaflet's viewport."""
    page.evaluate("""passenger => {
        const original=L.map;
        L.map=(...args)=>window.gestureMap=original(...args);
        try {
            window.view=streets(document.querySelector('#map'),()=>{},()=>{},
                {passenger,mapProvider:'openfreemap',mapResource:async()=>{throw Error('unexpected request')}});
        } finally { L.map=original }
        window.showPins=(point,force)=>view.show(0,passenger?1:null,point,passenger,force);
        showPins([6.95012,126.21707],true);
        view.guide(null,true);
    }""", passenger)
    page.wait_for_function("() => document.querySelector('.mw-booking-map')?.style.visibility==='visible'", timeout=25000)
    errors = page.evaluate("""passenger => {
        const m=gestureMap,canvas=testVector.getCanvas(),pins=[];
        m.eachLayer(layer=>{if(layer instanceof L.Marker&&layer.options.opacity!==0)pins.push(layer)});
        if(pins.length!==(passenger?2:1))
            throw Error('Missing preview markers');
        const samples=pins.map(pin=>{
            const p=pin.getLatLng(),q=testVector.project([p.lng,p.lat]);
            return {pin,x:q.x/canvas.clientWidth,y:q.y/canvas.clientHeight};
        });
        function distance(){
            const r=canvas.getBoundingClientRect();
            return Math.max(...samples.map(({pin,x,y})=>{
                const b=pin.getElement().getBoundingClientRect();
                return Math.hypot(b.left+b.width/2-r.left-r.width*x,b.top+b.height/2-r.top-r.height*y);
            }));
        }
        const errors=[distance()];
        m.fire('dragstart');
        m.panBy([56,-78],{animate:false});
        errors.push(distance());
        m.setZoom(m.getZoom()-1,{animate:false});
        errors.push(distance());
        const center=m.getCenter(),zoom=m.getZoom();
        showPins([6.95015,126.21709]);
        if(!m.getCenter().equals(center)||m.getZoom()!==zoom)throw Error('GPS refresh reset manual view');
        showPins([6.95015,126.21709],true);
        if(m.getCenter().equals(center))throw Error('Fit pins did not recenter');
        m.setZoom(3,{animate:false});
        if(m.getZoom()<12||m.getBounds().contains([7.07,125.61]))throw Error('Regional zoom allowed');
        const path=document.querySelector('.mw-city-boundary');
        const covered=p=>{
            const q=m.latLngToLayerPoint(p);
            return path.isPointInFill(new DOMPoint(q.x,q.y));
        };
        if(covered([6.95012,126.21707])||!covered([6.89,126.21]))
            throw Error('City boundary must expose Mati and mask the bay');
        m.panTo([7.45,125.81],{animate:false});
        if(!m.options.maxBounds.contains(m.getCenter()))throw Error('Panned outside Mati');
        if(passenger){
            const south=[6.339374,126.198637];
            showPins(south,true);
            if(!m.getBounds().contains(south)||!m.getBounds().contains([6.9568,126.20755]))
                throw Error('Long Mati journey cropped');
            showPins([6.95012,126.21707],true);
            if(m.getMinZoom()!==12)throw Error('Local zoom floor was not restored');
        }
        return errors;
    }""", passenger)
    assert max(errors) < 2.5, (passenger, errors)
    page.evaluate("view.destroy()")
    assert page.locator(".mw-booking-map").count() == 0


def exercise_basemap_recovery(browser, name, base):
    """Real Leaflet/MapLibre assets; synthetic tiles never contact a provider."""
    vector_tile = subprocess.check_output(["node", "--input-type=module", "-e", """
        import {fromGeojsonVt} from '@maplibre/vt-pbf';
        const features=[
            {id:1,type:3,tags:{},geometry:[[[0,0],[4096,0],[4096,4096],[0,4096],[0,0]]]},
            {id:2,type:2,tags:{},geometry:[[[0,2048],[4096,2048]]]},
            {id:3,type:2,tags:{},geometry:[[[2048,0],[2048,4096]]]}
        ];
        process.stdout.write(Buffer.from(fromGeojsonVt({fixture:{features}},{version:2,extent:4096})));
    """], cwd=ROOT)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    errors, provider_requests = [], []
    mode = {"style": "fail"}
    def archive_resource(route):
        path = urlsplit(route.request.url).path
        if mode.get("archive") != "live" and path.endswith(".pbf"):
            route.fulfill(status=503, body="Synthetic archive outage")
        else:
            route.fulfill(path=ROOT / "out/pages" / path.lstrip("/"))
    ctx.route(base + "/mati/**", archive_resource)

    def renderer_asset(route):
        filename = urlsplit(route.request.url).path.rsplit("/", 1)[-1]
        assert filename in ("maplibre-gl-csp.js", "maplibre-gl-csp-worker.js", "maplibre-gl.css")
        content = (ROOT / "node_modules" / "maplibre-gl" / "dist" / filename).read_bytes()
        if filename == "maplibre-gl-csp.js":
            content += b"\n;const FixtureMap=maplibregl.Map;maplibregl.Map=class extends FixtureMap{constructor(options){super(options);window.testVector=this;window.testMapErrors=[];this.on('error',event=>testMapErrors.push(event.error?.message))}};"
        route.fulfill(content_type="text/css" if filename.endswith("css") else "application/javascript", body=content)

    def map_provider(route):
        provider_requests.append(route.request.url)
        if urlsplit(route.request.url).path == "/styles/liberty":
            if mode["style"] == "fail":
                route.fulfill(status=503, body="Synthetic map outage")
            else:
                route.fulfill(json={"version": 8, "sources": {"fixture": {"type": "vector",
                    "tiles": ["https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf"]}},
                    "layers": [
                        {"id": "fixture-land", "type": "fill", "source": "fixture", "source-layer": "fixture",
                         "filter": ["==", ["geometry-type"], "Polygon"], "paint": {"fill-color": "#b9d3be"}},
                        {"id": "fixture-roads", "type": "line", "source": "fixture", "source-layer": "fixture",
                         "filter": ["==", ["geometry-type"], "LineString"],
                         "paint": {"line-color": "#fafafa", "line-width": 12}}]})
        else:
            assert urlsplit(route.request.url).path.startswith("/fixture/")
            if urlsplit(route.request.url).query == "missing=1":
                route.fulfill(status=404, body="Synthetic missing vector tile")
            else:
                route.fulfill(content_type="application/x-protobuf", body=vector_tile)

    ctx.route(base + "/maplibre-5.24.2/**", renderer_asset)
    ctx.route("https://tiles.openfreemap.org/**", map_provider)
    ctx.route(base + "/basemap-test.html", lambda route: route.fulfill(content_type="text/html", body="""
        <!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
        <style>body{margin:0;padding:10px;background:#101112}#mapStage{height:760px}</style>
        <div id="mapStage" class="mw-mapstage"><div id="map"><div class="credit">© OpenStreetMap contributors</div></div></div>
        <script src="/leaf.js"></script><script src="/vector-map.js"></script><script src="/coverage.js"></script><script src="/streets.js"></script>
        </html>"""))
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(base + "/basemap-test.html")
    state = routing_payload([6.95,126.21], [6.9568,126.20755], "synthetic-map", 4, page.evaluate("Date.now()"))
    page.evaluate("""routing => {
        window.view=streets(document.querySelector('#map'),()=>{},()=>{}, {requestRoute:async()=>({status:'unavailable'})});
        view.guide({id:'synthetic-map',s:4,a:0,b:1,v:0,origin:[6.95,126.21],vectorMap:true,routing});
        view.show(0,1,null,false,true);
        view.track({pos:[6.95,126.21],accuracy:10,heading:90,at:Date.now(),remaining:30000},0);
    }""", state)
    page.wait_for_function("() => [...document.querySelectorAll('.leaflet-tile')].some(tile=>tile.complete&&tile.naturalWidth===256)")
    page.locator(".mw-map-health").filter(has_text="Retry").wait_for(timeout=20000)
    assert page.locator("#mapStage").get_attribute("data-vector") is None
    page.get_by_role("button", name="Drive view").click()
    assert page.locator(".mw-drive-window").get_attribute("data-drive-view") == "heading"
    assert page.locator(".mw-drive-window .leaflet-tile-loaded").first.is_visible()
    assert page.locator(".mw-map-health").is_visible(), "Map recovery must be reachable in driving view"
    assert page.locator(".mw-drive-window > .credit").is_visible()

    mode["style"] = "ok"
    page.locator(".mw-map-health").click()
    page.wait_for_function("""() => document.querySelector('#mapStage').dataset.vector==='on' ||
        (!document.querySelector('.mw-map-health').disabled&&document.querySelector('.mw-map-health').textContent.includes('Retry'))""", timeout=20000)
    if page.locator("#mapStage").get_attribute("data-vector") == "on":
        assert any("/fixture/" in url for url in provider_requests), "Only loaded map tiles can replace Leaflet"
        assert page.locator(".mw-vector canvas").is_visible(), page.evaluate("testMapErrors")
        assert page.locator(".mw-vector").bounding_box()["height"] > 300
        assert page.locator(".mw-vector-credit").is_visible()
        assert page.evaluate("!!testVector.getLayer('mw-city-mask')")
        assert page.locator(".mw-dim-toggle").is_visible()
        assert page.locator(".leaflet-tile").count() == 0
        page.wait_for_function("() => testVector.queryRenderedFeatures({layers:['fixture-roads']}).length>0")
        page.wait_for_function("() => testVector.queryRenderedFeatures({layers:['mw-line']}).length>0")
        assert not page.evaluate("testMapErrors"), page.evaluate("testMapErrors")
        page.evaluate("testVector.fire('error',{sourceId:'fixture',error:Error('Synthetic lost street tiles')})")
        page.locator(".mw-map-health").filter(has_text="Retry").wait_for()
        page.wait_for_function("() => [...document.querySelectorAll('.leaflet-tile')].some(tile=>tile.complete&&tile.naturalWidth===256)")
        assert page.locator("#mapStage").get_attribute("data-vector") is None
        assert page.locator(".mw-vector").count() == 0
        page.locator(".mw-map-health").click()
        page.wait_for_function("() => document.querySelector('#mapStage').dataset.vector==='on'", timeout=20000)
        # MapLibre settles missing vector tiles without a source error. Sustained
        # empty content must still restore the fallback after a bounded grace.
        page.evaluate("testVector.getSource('fixture').setTiles(['https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.pbf?missing=1'])")
        page.locator(".mw-map-health").filter(has_text="Retry").wait_for(timeout=20000)
        assert page.locator("#mapStage").get_attribute("data-vector") is None
        assert page.locator(".mw-vector").count() == 0
        assert any(url.endswith("?missing=1") for url in provider_requests)
        page.locator(".mw-map-health").click()
        page.wait_for_function("() => document.querySelector('#mapStage').dataset.vector==='on'", timeout=20000)
        page.evaluate("testVector.fire('webglcontextlost')")
        page.locator(".mw-map-health").filter(has_text="3D unavailable").wait_for()
        assert page.locator(".mw-vector").count() == 0
        mode["archive"] = "live"
        page.locator(".mw-map-health").click()
        page.wait_for_function("() => document.querySelector('#mapStage').dataset.provider==='pmtiles'", timeout=20000)
        page.wait_for_function("() => testVector.queryRenderedFeatures({layers:['roads']}).length>0")
        assert not page.evaluate("testMapErrors"), page.evaluate("testMapErrors")
        print(name, "Mati streets, 3D basemap handoff, source/context-loss fallback and retry PASS")
    else:
        assert "3D unavailable" in page.locator(".mw-map-health").text_content(), "A supported renderer must load synthetic tiles"
        assert page.locator(".leaflet-tile-loaded").first.is_visible()
        print(name, "WebGL unavailable: visible street-map fallback and retry PASS")
    supported = page.locator("#mapStage").get_attribute("data-vector") == "on"
    page.evaluate("view.destroy()")
    if supported:
        mode["archive"] = "fail"
        for passenger in (False, True):
            exercise_preview_sync(page, passenger)
    assert page.locator(".mw-vector,.mw-map-health,.mw-dim-toggle").count() == 0
    assert not errors, errors
    ctx.close()


def exercise_traffic_source_suspension(browser, name, base):
    """Installed MapLibre, real source removal and synthetic traffic requests only."""
    def png_chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    png = (b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)) +
           png_chunk(b"IDAT", zlib.compress(b"\x00\x40\x99\x70\xff")) + png_chunk(b"IEND", b""))
    for provider in ("openfreemap", "tomtom"):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page, requests, errors, unexpected = ctx.new_page(), [], [], []
        mode = {"limited": False}
        page.on("pageerror", lambda error: errors.append(str(error)))
        ctx.route("https://**", lambda route: (unexpected.append(route.request.url), route.abort()))
        def renderer_asset(route):
            filename = urlsplit(route.request.url).path.rsplit("/", 1)[-1]
            assert filename in ("maplibre-gl-csp.js", "maplibre-gl-csp-worker.js", "maplibre-gl.css")
            content = (ROOT / "node_modules/maplibre-gl/dist" / filename).read_bytes()
            if filename == "maplibre-gl-csp.js":
                content += b"""\n;const TrafficFixtureMap=maplibregl.Map;
                    maplibregl.Map=class extends TrafficFixtureMap{constructor(options){super(options);
                    window.trafficMap=this;this.on('error',event=>trafficMapErrors.push({source:event.sourceId,message:event.error?.message}));
                    this.on('sourcedata',event=>{if(event.sourceId===trafficSourceId&&event.tile?.state==='loaded')trafficDecoded++})}};"""
            route.fulfill(content_type="text/css" if filename.endswith("css") else "application/javascript", body=content)
        def basemap_resource(route):
            if urlsplit(route.request.url).path == "/styles/liberty":
                route.fulfill(json={"version": 8, "sources": {"fixture-streets": {"type": "raster", "tileSize": 512,
                    "tiles": ["https://tiles.openfreemap.org/fixture/{z}/{x}/{y}.png"]}},
                    "layers": [{"id": "fixture-streets", "type": "raster", "source": "fixture-streets"}]})
            else:
                assert urlsplit(route.request.url).path.startswith("/fixture/")
                route.fulfill(content_type="image/png", body=png)
        def traffic_resource(route):
            raw = route.request.post_data
            assert raw.startswith("https://api.tomtom.com/maps/orbis/")
            is_flow = "/traffic/" in raw
            if is_flow:
                requests.append(raw)
            if is_flow and mode["limited"]:
                route.fulfill(status=429, body="Synthetic allowance reached")
            else:
                route.fulfill(content_type="image/png", headers={"Cache-Control": "private, no-store"}, body=png)
        ctx.route(base + "/maplibre-5.24.2/**", renderer_asset)
        ctx.route("https://tiles.openfreemap.org/**", basemap_resource)
        ctx.route(base + "/traffic-suspension-resource", traffic_resource)
        ctx.route(base + "/traffic-suspension.html", lambda route: route.fulfill(content_type="text/html", body="""
            <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
            <style>body{margin:0}#trafficStage{height:760px}#trafficLeaflet{height:100%}</style>
            <div id="trafficStage" class="mw-mapstage"><div id="trafficLeaflet"></div></div>
            <script src="/leaf.js"></script><script src="/vector-map.js"></script>"""))
        try:
            page.goto(base + "/traffic-suspension.html")
            page.evaluate("""provider=>{
                window.trafficMapErrors=[];window.trafficStates=[];window.trafficHeld=[];window.trafficDecoded=0;
                window.trafficHold=false;window.trafficSourceId=provider==='tomtom'?'fixture-flow':'mw-traffic-flow';
                window.trafficLeaf=L.map('trafficLeaflet',{zoomControl:false}).setView([6.95,126.21],16);
                const fallback=L.gridLayer();fallback.createTile=()=>{const tile=document.createElement('canvas');tile.width=tile.height=256;return tile};fallback.addTo(trafficLeaf);
                const style={version:8,sources:{
                    'fixture-streets':{type:'raster',tileSize:512,tiles:['https://api.tomtom.com/maps/orbis/display/raster/tile/{z}/{x}/{y}']},
                    'fixture-flow':{type:'raster',tileSize:512,tiles:['https://api.tomtom.com/maps/orbis/traffic/flow/raster/tile/{z}/{x}/{y}']}},
                    layers:[{id:'fixture-streets',type:'raster',source:'fixture-streets'},{id:'fixture-flow',type:'raster',source:'fixture-flow'}]};
                const request=async(raw,signal)=>{
                    if(raw==='style')return new Promise(resolve=>{window.finishTrafficStyle=()=>resolve({json:async()=>style})});
                    const response=await fetch('/traffic-suspension-resource',{method:'POST',body:raw,signal});
                    if(!response.ok)throw Error(response.status+' synthetic tile failure');
                    if(raw.includes('/traffic/')&&trafficHold){
                        const data=await response.arrayBuffer();
                        return {headers:response.headers,arrayBuffer:()=>new Promise(resolve=>trafficHeld.push({signal,finish:()=>resolve(data)}))};
                    }
                    return response;
                };
                window.trafficMount=mwVectorMap(document.querySelector('#trafficStage'),trafficLeaf,fallback,request,
                    {provider,trafficOverlay:true,trafficEnabled:provider==='tomtom',onTrafficState:state=>trafficStates.push(state)});
                trafficMount.update({drive:false,start:[6.95,126.21],end:[6.96,126.22],points:[[6.95,126.21],[6.96,126.22]],angle:0});
            }""", provider)
            if provider == "tomtom":
                page.wait_for_function("() => typeof finishTrafficStyle==='function'")
                page.evaluate("trafficMount.setTraffic(false);finishTrafficStyle()")
            page.wait_for_function("""() => document.querySelector('#trafficStage').dataset.vector==='on'||
                document.querySelector('.mw-map-health').textContent.includes('3D unavailable')""", timeout=20000)
            if page.locator("#trafficStage").get_attribute("data-vector") != "on":
                assert "3D unavailable" in page.locator(".mw-map-health").text_content()
                print(name, provider, "traffic source suspension NOT RUN: WebGL unavailable (fallback is not renderer evidence)")
                continue
            assert not requests, "Initial OFF (including delayed style completion) must not request traffic"
            assert page.evaluate("!trafficMap.getSource(trafficSourceId)&&!!trafficMap.getSource('fixture-streets')")
            page.evaluate("trafficMount.setTraffic(true)")
            page.wait_for_function("() => trafficDecoded>0&&trafficStates.at(-1)?.active===true")
            page.wait_for_function("() => trafficMap.loaded()")
            page.evaluate("trafficHold=true;trafficLeaf.panTo([6.99,126.26],{animate:false})")
            page.wait_for_function("() => trafficHeld.length>0")
            page.evaluate("trafficMount.setTraffic(false)")
            assert page.evaluate("!trafficMap.getSource(trafficSourceId)&&trafficHeld.every(item=>item.signal.aborted)")
            off_count = len(requests)
            page.evaluate("trafficLeaf.panTo([6.93,126.18],{animate:false})")
            page.wait_for_timeout(350)
            assert len(requests) == off_count, "Panning with traffic OFF must not start new traffic requests"
            assert page.locator("#trafficStage").get_attribute("data-vector") == "on"
            assert page.evaluate("!!trafficMap.getSource('fixture-streets')&&!!trafficMap.getSource('mw-path')")
            page.evaluate("trafficHold=false;trafficMount.setTraffic(true)")
            page.wait_for_function("() => trafficStates.at(-1)?.active===true&&trafficMap.loaded()")
            assert len(requests) > off_count, "An eligible ON reloads actual installed renderer tiles"
            page.evaluate("trafficHeld.splice(0).forEach(item=>item.finish())")
            page.wait_for_timeout(150)
            assert not page.evaluate("trafficMapErrors"), page.evaluate("trafficMapErrors")
            assert page.evaluate("trafficStates.at(-1).active&&!trafficStates.at(-1).limited")
            mode["limited"] = True
            page.evaluate("trafficLeaf.panTo([6.97,126.30],{animate:false})")
            page.wait_for_function("() => trafficStates.at(-1)?.limited===true&&!trafficMap.getSource(trafficSourceId)")
            limit_count = len(requests)
            page.evaluate("trafficMount.setTraffic(false);trafficMount.setTraffic(true);trafficLeaf.panTo([6.92,126.29],{animate:false})")
            page.wait_for_timeout(350)
            assert len(requests) == limit_count, "A terminal allowance error blocks ON and pan requests"
            assert page.evaluate("!trafficMap.getSource(trafficSourceId)&&!trafficStates.at(-1).active&&trafficStates.at(-1).limited")
            assert page.locator("#trafficStage").get_attribute("data-vector") == "on"
            assert page.evaluate("!!trafficMap.getSource('fixture-streets')&&!!trafficMap.getSource('mw-path')")
            assert all("429" in item["message"] for item in page.evaluate("trafficMapErrors")), page.evaluate("trafficMapErrors")
            assert not errors, errors
            assert not unexpected, unexpected
            print(name, provider, "actual MapLibre traffic initial-OFF, OFF/pan/ON, late cancellation and 429/pan PASS")
        finally:
            if not page.is_closed():
                page.evaluate("window.trafficMount?.remove();window.trafficLeaf?.remove()")
            ctx.close()


def exercise_native_bridge(browser, name, base):
    """Exercise the actual APK map document with a synthetic Java bridge."""
    for role in ("driver", "passenger"):
        ctx = browser.new_context(viewport={"width": 390, "height": 620}, is_mobile=True, has_touch=True)
        ctx.add_init_script("(" + SPEECH + ")()")
        ctx.add_init_script("""window.nativeRequests=[];window.nativeVoice=[];
            window.Mati={pin(){},note(){},voiceAvailable:()=>true,
                speak:(text,ride,stage)=>{nativeVoice.push({text,ride,stage});return true},stopSpeaking(){}};""" +
            ("Mati.route=(id,payload)=>nativeRequests.push({id,payload:JSON.parse(payload)});" if role == "driver" else ""))
        ctx.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        ctx.route(base + "/native-map.html*", lambda route: route.fulfill(
            content_type="text/html", body=(ROOT / "assets" / "map.html").read_text()))
        page = ctx.new_page()
        def wait_for_native_requests(expected):
            # The APK document intentionally forbids unsafe-eval. Chromium's
            # wait_for_function polling can require it; direct evaluations do
            # not alter the CSP or the behavior under test.
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if page.evaluate("nativeRequests.length") >= expected:
                    break
                page.wait_for_timeout(50)
            assert page.evaluate("nativeRequests.length") == expected
        requests, errors = [], []
        page.on("request", lambda request: requests.append(request) if request.resource_type in ("fetch", "xhr") else None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base + "/native-map.html?role=" + role)
        page.evaluate("""() => {
            window.testNow=Date.now();Date.now=()=>testNow;
            window.trip={id:'native-trip',s:2,a:0,b:1,v:0,origin:[6.95,126.21]};
            map.guide(trip);map.show(0,1,null,false,true);
            map.track({pos:[6.95,126.21],accuracy:12,at:testNow,remaining:30000},0);
        }""")
        state = routing_payload([6.95,126.21], [6.95012,126.21707], "native-trip", 2,
                                page.evaluate("testNow"), "native-shared")
        if role == "driver":
            page.locator(".mw-options > summary").click()
            page.locator(".mw-road").click()
            page.get_by_text("Load route", exact=True).click()
            wait_for_native_requests(1)
            query = page.evaluate("nativeRequests[0]")
            assert query["payload"] == {"op": "route", "role": "driver", "id": "native-trip", "s": 2,
                                         "consent": True, "reason": "start"}
            page.evaluate("data=>mwRouteReply(data.id,{routing:data.state},'')", {"id": query["id"], "state": state})
            assert page.evaluate("pendingRoutes.size===0")
            page.locator(".mw-voice").click()
            assert page.evaluate("nativeVoice.some(cue=>cue.ride==='native-trip'&&cue.stage===2&&cue.text.includes('Market Road'))")
            # Duplicate and obsolete native responses have no remaining waiter.
            page.evaluate("data=>mwRouteReply(data.id,{routing:data.state},'')", {"id": query["id"], "state": state})
        else:
            page.evaluate("state=>{trip.routing=state;map.guide(trip)}", state)
            assert page.locator(".mw-road").is_hidden()
            assert page.locator(".mw-primary-actions").is_hidden()
            assert page.evaluate("typeof Mati.route==='undefined'&&nativeRequests.length===0")
        assert page.locator(".mw-steps li").count() == 3
        assert "TomTom traffic ETA" in page.locator(".mw-traffic-status").inner_text()
        assert page.locator(".mw-traffic-segment").count() == 1
        if role == "driver":
            page.get_by_role("button", name="Drive view").click()
            assert page.locator(".mw-drive").get_attribute("aria-pressed") == "true"
            page.get_by_role("button", name="Overview").click()
            assert page.locator(".mw-drive-window").count() == 0
        else:
            assert page.locator(".mw-drive").count() == 0
        assert page.locator(".mw-distance").inner_text().startswith("4 min")
        if role == "driver":
            page.evaluate("""() => {
                trip={...trip,s:4};map.guide(trip);testNow+=31000;
                map.track({pos:[6.95,126.21],accuracy:12,at:testNow,remaining:30000},0);
            }""")
            wait_for_native_requests(2)
            query = page.evaluate("nativeRequests[1]")
            assert query["payload"]["s"] == 4
            page.evaluate("map.guide(null)")
            assert page.evaluate("pendingRoutes.size===0")
            late = routing_payload([6.95,126.21], [6.9568,126.20755], "native-trip", 4,
                                   page.evaluate("testNow"), "native-late")
            page.evaluate("data=>mwRouteReply(data.id,{routing:data.state},'')", {"id": query["id"], "state": late})
            assert page.locator(".mw-navigation").count() == 0
        else:
            page.evaluate("""() => {
                for(let i=0;i<2;i++){testNow+=301000;map.track({pos:[6.954,126.212],accuracy:12,at:testNow,remaining:30000},0);}
            }""")
            assert page.evaluate("nativeRequests.length===0")
        assert not requests, "Native map traffic must use the authenticated Java bridge"
        assert not errors, errors
        ctx.close()
    print(name, "native route bridge PASS")


def exercise_layout(browser, name, base):
    """Use both actual portal pages, including shared chrome and fixed dock."""
    for role in ("driver", "passenger"):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script("sessionStorage.setItem('mwPilot:" + role + "','synthetic-navigation-session')")
        ctx.add_init_script("(" + SPEECH + ")()")
        if role == "driver":
            ctx.add_init_script("""(() => {
                window.gpsCleared=0;
                Object.defineProperty(navigator,'geolocation',{configurable:true,value:{
                    watchPosition(ok,failed){window.testGPS=ok;window.testGPSError=failed;return 1;},
                    getCurrentPosition(ok){window.freshGPS=ok;},
                    clearWatch(){gpsCleared++;}
                }});
            })()""")
        ctx.route("https://tile.openstreetmap.org/**", lambda route: route.abort())
        road_requests = []
        shared_position = [6.95, 126.21]
        account = {"role": role, "name": "Navigation Test", "approved": True, "register": False,
                   "history": [], "vehicle": 0, "online": True, "balance": 5000, "currentRate": 12,
                   "trip": {"id": "local-layout-trip", "s": 2 if role == "driver" else 4, "a": 0, "b": 1, "v": 0,
                            "n": 1, "fare": 85, "minutes": 7, "rate": 12,
                            "partner": "Local Test Partner", "origin": [6.95, 126.21]}}
        requests = []

        def api(route):
            request = route.request.post_data_json
            requests.append(request)
            if request["op"] == "liveFix":
                shared_position[:] = request["pos"]
            if request["op"] == "route":
                assert role == "driver", "Passenger cannot initiate provider requests"
                assert request["role"] == "driver" and request["consent"] is True
                assert route.request.headers.get("authorization") == "Bearer synthetic-navigation-session"
                road_requests.append(request)
                stop = [6.95012,126.21707] if request["s"] == 2 else [6.9568,126.20755]
                state = routing_payload(shared_position, stop, request["id"], request["s"],
                                        page.evaluate("Date.now()"), len(road_requests))
                account["trip"]["routing"] = state
                route.fulfill(json={"routing": state})
            else:
                route.fulfill(json=account)

        ctx.route(base + "/api/pilot", api)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(getattr(error, "stack", str(error))))
        page.on("dialog", lambda dialog: dialog.accept())
        page.goto(base + "/" + role + "/")
        page.locator("#app").wait_for(state="visible")
        page.locator("#dock [aria-label=Messages]").wait_for()
        assert not page.locator("a[href*='waze.com'],.mw-waze").count()
        if role == "passenger":
            assert "Waiting for a fresh driver location" in page.locator(".mw-traffic-status").inner_text()
            assert page.locator(".mw-stop svg").count() == 2
        for width, height in [(390, 844), (393, 684), (360, 740), (320, 568), (844, 390)]:
            page.set_viewport_size({"width": width, "height": height})
            page.evaluate("scrollTo(0,0);view.resize()")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (name, role, width, "overflow")
            map_box = page.locator("#map").bounding_box()
            assert map_box and map_box["height"] >= height * .55, (name, role, width, map_box)
            assert map_box["width"] <= width
            assert page.locator("#dock [aria-label=Messages]").is_visible()
            shield = page.locator("#mapStage > #safetyShield")
            shield.click(trial=True)
            assert shield.evaluate("""button => {
                const box=button.getBoundingClientRect(), map=button.parentElement.getBoundingClientRect();
                return box.width>=44 && box.height>=44 && box.top>=map.top &&
                    box.right<=map.right && map.right-box.right<18 && box.top-map.top<18 &&
                    [...button.parentElement.querySelectorAll('.mw-navhead,.mw-speed,.mw-dim-toggle,.mw-map-actions')].every(el=>{
                        const r=el.getBoundingClientRect();
                        return !r.width || !r.height || r.right<=box.left || r.left>=box.right || r.bottom<=box.top || r.top>=box.bottom;
                    })
            }"""), (role,width,height,"Shield overlaps navigation")
            assert page.locator("#map .credit").is_visible()
            assert "invert" not in page.locator(".leaflet-tile-pane").evaluate("e=>getComputedStyle(e).filter")
            if width < height:
                main = page.locator("main").bounding_box()
                dock = page.locator("#dock").bounding_box()
                assert main["y"] + main["height"] <= dock["y"], (role, main, dock)
            if role == "driver":
                assert page.locator(".mw-voice").is_visible()
                assert page.locator(".mw-start").is_visible()
                head = page.locator(".mw-navhead").bounding_box()
                footer = page.locator(".mw-navfooter").bounding_box()
                assert head["y"] >= map_box["y"] - 1, (name, width, head, map_box)
                assert footer["y"] >= map_box["y"] + map_box["height"] - 1, (name, width, footer, map_box)
                assert head["width"] <= map_box["width"] - 52
                for selector in (".mw-voice", ".mw-start", ".mw-overview"):
                    assert page.locator(selector).bounding_box()["height"] >= 36
                # The real trip action remains clickable above the fixed dock.
                page.locator("#go").click(trial=True)
            if os.environ.get("MW_NAV_SCREENSHOTS"):
                output = ROOT / "out" / "navigation-qa"
                output.mkdir(parents=True, exist_ok=True)
                page.evaluate("scrollTo(0,0)")
                page.screenshot(path=str(output / f"{name}-{role}-{width}x{height}.png"))
        if role == "driver":
            exercise_local_gps(page, account, requests)
        else:
            page.set_viewport_size({"width":390,"height":740})
            page.evaluate("view.resize()")
            page.evaluate("window.testNow=Date.now();Date.now=()=>testNow")

            def shared_fix(position, advance=4000, accuracy=10):
                timestamp = page.evaluate("ms=>testNow+=ms", advance)
                account["trip"]["live"] = {"at": timestamp, "pos": position, "remaining": 27000, "accuracy": accuracy}
                page.wait_for_function("() => !busy")
                page.evaluate("call('get')")

            # Keep the same test movement on land, north of the Central shoreline.
            shared_fix([6.954,126.21])
            page.wait_for_function("""() => {
                const car=document.querySelector('.vehicle-dot')?.getBoundingClientRect()
                const box=document.querySelector('#map').getBoundingClientRect()
                return car && Math.abs(car.x+car.width/2-box.x-box.width/2)<4 &&
                    Math.abs(car.y+car.height/2-box.y-box.height/2)<4
            }""", timeout=3500)
            assert not road_requests
            assert page.locator(".mw-road").is_hidden()
            assert page.locator(".mw-primary-actions").is_hidden()
            now = page.evaluate("testNow")
            account["trip"]["routing"] = routing_payload([6.954,126.21], [6.9568,126.20755], account["trip"]["id"], 4, now)
            account["trip"]["routing"]["trafficSections"][0]["magnitudeOfDelay"] = 3
            page.wait_for_function("() => !busy")
            page.evaluate("call('get')")
            page.locator(".mw-distance").filter(has_text="4 min").wait_for()
            assert "TomTom traffic ETA" in page.locator(".mw-traffic-status").inner_text()
            assert not road_requests
            assert page.locator(".mw-signal").inner_text() == "Heavy traffic"
            assert page.locator(".mw-navfooter .mw-traffic-status").is_visible()
            assert page.locator(".mw-signal").evaluate("e=>getComputedStyle(e,'::before').backgroundColor") == "rgb(255, 48, 72)"
            assert page.locator(".mw-traffic-segment").get_attribute("stroke") == "#ff3048"
            assert not page.locator(".mw-voice").count()
            shared_fix([6.954,126.209])
            page.locator(".mw-distance").filter(has_not_text="1.0 km").wait_for()
            shared_fix([6.957,126.209], advance=20000, accuracy=80)
            page.locator(".mw-navstatus").filter(has_text="Weak GPS").wait_for()
            assert not road_requests
            shared_fix([6.957,126.209])
            shared_fix([6.9571,126.209])
            page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Off route'")
            assert not road_requests, "Passenger off-route detection must not spend the routing budget"
            now = page.evaluate("testNow")
            account["trip"]["routing"] = routing_payload([6.9571,126.209], [6.9568,126.20755], account["trip"]["id"], 4, now, 2, "osrm")
            page.wait_for_function("() => !busy")
            page.evaluate("call('get')")
            page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Tracking driver'")
            assert "OSRM road estimate · No live traffic" in page.locator(".mw-traffic-status").inner_text()
            assert not road_requests
            account["trip"].pop("live")
            page.wait_for_function("() => !busy")
            page.evaluate("call('get')")
            assert not page.locator(".vehicle-dot").count()
            assert "Last route estimate" in page.locator(".mw-distance").inner_text()
        assert not errors, errors
        ctx.close()
    print(name, "driver/passenger map layouts PASS")


def exercise_local_gps(page, account, requests):
    """Driver guidance follows local device fixes without waiting for a poll."""
    page.set_viewport_size({"width": 320, "height": 568})
    page.evaluate("scrollTo(0,0);window.testNow=Date.now();Date.now=()=>testNow")
    # A driver can choose Drive view first, before the laptop has a fix.
    page.set_viewport_size({"width": 1366, "height": 768})
    page.evaluate("view.resize()")
    assert page.locator(".mw-stage").text_content() == "To pickup"
    page.get_by_role("button", name="Navigate to pickup").click()
    page.wait_for_function("() => sharing?.started && typeof testGPS === 'function'")
    assert sum(request["op"] == "liveStart" for request in requests) == 1
    assert not any(request["op"] == "route" for request in requests)
    assert not page.locator(".mw-drive-window").count()
    assert page.locator(".mw-stop").count() == 2
    assert page.evaluate("""() => {
        const bounds=document.querySelector("#map").getBoundingClientRect();
        return [...document.querySelectorAll(".mw-stop")].every(marker=>{
            const pin=marker.getBoundingClientRect();
            return pin.top>=bounds.top && pin.bottom<=bounds.bottom && pin.left>=bounds.left && pin.right<=bounds.right;
        });
    }""")
    assert "Waiting for precise GPS" in page.locator(".mw-traffic-status").inner_text()
    page.set_viewport_size({"width": 320, "height": 568})
    assert page.locator(".mw-consent").is_hidden(), "One accepted GPS/provider disclosure must suffice"
    page.set_viewport_size({"width": 390, "height": 844})

    def gps(accuracy=15, age=0):
        page.evaluate("""value=>{
            testNow+=2000;
            testGPS({coords:{latitude:6.95,longitude:126.21,accuracy:value.accuracy,
                heading:90,speed:5},timestamp:testNow-value.age});
        }""", {"accuracy": accuracy, "age": age})

    gps(accuracy=65)
    assert not page.locator(".mw-drive-window").count()
    gps()
    assert page.locator(".mw-drive-window").get_attribute("data-drive-view") == "heading"
    assert page.locator(".mw-speed b").inner_text() == "18"
    assert page.locator(".vehicle-dot").count() == 1
    assert page.evaluate("!t.trip.live && lastPosition === sharing.fix.time"), "Local guidance must not await a server location"
    page.locator(".mw-instruction").filter(has_text="Turn left onto Market Road").wait_for()
    assert next(r for r in requests if r["op"] == "route")["s"] == 2
    ops = [r["op"] for r in requests]
    assert ops.index("liveFix") < ops.index("route"), "Pickup route must use successfully shared GPS"
    assert page.locator(".mw-repeat").is_enabled()
    assert page.evaluate("tts.messages.some(text=>text.toLowerCase().includes('turn left'))")
    page.set_viewport_size({"width": 320, "height": 568})
    page.evaluate("scrollTo(0,0);view.resize()")
    assert page.locator(".mw-instruction").evaluate("""element =>
        getComputedStyle(element).whiteSpace !== 'nowrap' &&
        element.scrollHeight <= element.clientHeight + 1"""), "The short road name must fit the two-line turn card"
    head = page.locator(".mw-navhead").bounding_box()
    footer = page.locator(".mw-navfooter").bounding_box()
    assert head["y"] + head["height"] < footer["y"], "Turn and trip overlays must leave visible road space"
    page.locator("#go").click(trial=True)
    page.set_viewport_size({"width": 390, "height": 844})
    sent = next(request for request in requests if request["op"] == "liveFix")
    assert sent["heading"] == 90 and sent["speed"] == 5, "Measured motion must reach the authorized trip API"
    assert "routeProgress" not in sent and "course" not in sent, "Derived navigation state remains server-controlled"

    # After arrival, starting the ride continues the same consented guidance
    # automatically, including when no fresh watch event accompanies the stage.
    account["trip"]["s"] = 3
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    assert "At pickup" in page.locator(".mw-stage").text_content()
    account["trip"]["s"] = 4
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Guidance ready'")
    assert [r["s"] for r in requests if r["op"] == "route"] == [2,4]
    assert sum(r["op"] == "liveStart" for r in requests) == 1

    # An older server response cannot replace the latest local position.
    local_at = page.evaluate("sharing.fix.time")
    account["trip"]["live"] = {"pos": [6.959, 126.3], "accuracy": 95,
                                "at": local_at - 8000, "remaining": 22000}
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    assert page.evaluate("lastPosition === sharing.fix.time")
    assert page.locator(".mw-navstatus").text_content() == "Guidance ready"
    assert page.locator(".mw-repeat").is_enabled()

    # A weak/expired current local fix pauses guidance. A stored server fix
    # must not silently become the driver's location again while sharing.
    gps(accuracy=150)
    assert not page.locator(".mw-drive-window").count()
    assert page.locator(".mw-navstatus").text_content() == "GPS paused"
    assert page.evaluate("tts.active===null")
    account["trip"]["live"]["at"] = local_at + 1000
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    assert page.locator(".mw-navstatus").text_content() == "GPS paused"
    assert page.locator(".mw-repeat").is_disabled()
    gps()
    assert page.locator(".mw-repeat").is_enabled()
    recovered_at = page.evaluate("sharing.fix.time")
    gps(age=25000)
    assert page.evaluate("sharing.fix.time") == recovered_at, "A reordered observation cannot replace the current good fix"
    assert page.locator(".mw-navstatus").text_content() == "Guidance ready"
    # The current good observation still expires normally when it actually ages.
    page.evaluate("testNow+=25001;refreshLive()")
    assert page.locator(".mw-navstatus").text_content() == "GPS paused"
    assert page.evaluate("tts.active===null")

    # No watch events on a stationary device: only a new reading may be sent.
    page.wait_for_function("() => !sharing.sending")
    page.evaluate("testNow+=16000;sharing.tick()")
    page.evaluate("freshGPS({coords:{latitude:6.95,longitude:126.21,accuracy:12},timestamp:testNow})")
    page.wait_for_function("() => sharing.sent===testNow")
    assert len([r for r in requests if r["op"]=="liveFix"])>=2
    # A silent watch should trigger a fresh local read before the next upload.
    page.evaluate("testNow+=3000;sharing.tick()")
    assert page.evaluate("sharing.pending && sharing.requested===testNow")
    page.evaluate("freshGPS({coords:{latitude:6.95,longitude:126.2101,accuracy:4},timestamp:testNow})")
    assert page.evaluate("lastPosition===testNow && sharing.fix.pos[1]===126.2101")
    # Ordinary sharing remains paced. A confirmed missed turn bypasses that
    # upload timer and delivers the latest fix before asking for a new route.
    before = len(requests)
    page.wait_for_function("() => !sharing.sending")
    page.evaluate("""() => {
        testNow+=4000;sharing.last=testNow;
        testGPS({coords:{latitude:6.9503,longitude:126.2102,accuracy:5,heading:90,speed:5},timestamp:testNow});
        testNow+=1000;sharing.last=testNow;
        testGPS({coords:{latitude:6.95032,longitude:126.21022,accuracy:5,heading:90,speed:5},timestamp:testNow});
    }""")
    page.wait_for_function("() => document.querySelector('.mw-navstatus').textContent==='Guidance ready'")
    pending = requests[before:]
    reroutes = [r for r in pending if r["op"] == "route"]
    assert len(reroutes) == 1 and reroutes[0]["reason"] == "off-route", pending
    route_index = next(i for i,r in enumerate(pending) if r["op"] == "route")
    latest = next(r for r in reversed(pending[:route_index]) if r["op"] == "liveFix")
    assert latest["pos"] == [6.95032,126.21022], "Reroute must not use the previous uploaded road"
    assert latest["time"] == page.evaluate("sharing.fix.time")

    page.evaluate("testGPSError({code:1})")
    page.wait_for_function("() => sharing===null && gpsCleared>0")
    assert any(request["op"] == "liveStop" for request in requests)
    gps()  # A late callback from the stopped watch has no authority.
    assert page.locator(".mw-navstatus").text_content() == "GPS paused"
    assert page.locator(".mw-repeat").is_disabled()
    # The last position can still be present in an in-flight server response
    # after Stop sharing. It must not reactivate driver guidance or speech.
    account["trip"]["live"] = {"pos": [6.95, 126.21], "accuracy": 10,
                                "at": page.evaluate("testNow"), "remaining": 30000}
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    page.evaluate("refreshLive()")
    assert page.evaluate("sharing===null && lastPosition===null && tts.active===null")
    assert page.locator(".mw-navstatus").text_content() == "GPS paused"
    assert page.locator(".mw-repeat").is_disabled()
    assert page.locator("#centerCar").is_hidden()
    account["trip"]["s"] = 5
    page.wait_for_function("() => !busy")
    page.evaluate("call('get')")
    assert not page.locator(".mw-navigation").count()
    assert page.evaluate("!document.body.classList.contains('mw-driver-navigation')")
    assert page.locator("#dock [aria-label=Messages]").is_visible()


def exercise_traffic_and_alternatives(browser, name, base):
    """Verify traffic ON/OFF control, 4-level legend, last-updated time, alternative switching, wrong-way rerouting, and off-road stop arrival."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    try:
        html = f"""<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="{base}/leaf.css"><link rel="stylesheet" href="{base}/map.css">
            <style>body{{margin:0}}#stage{{height:760px}}</style>
            <div id="stage" class="mw-mapstage"><div id="map"><div class="credit">Mati test</div></div></div>
            <script src="{base}/leaf.js"></script><script src="{base}/locations.js"></script><script src="{base}/coverage.js"></script><script src="{base}/streets.js"></script>"""
        ctx.route(base + "/test-traffic-alt.html", lambda route: route.fulfill(content_type="text/html", body=html))
        page.goto(base + "/test-traffic-alt.html")
        page.evaluate("""() => {
            window.routeCalls = [];
            window.selectCalls = [];
            window.nowMs = Date.now();
            const fastRoute = {
                code: 'Ok',
                routes: [{
                    distance: 1000, duration: 240,
                    geometry: { coordinates: [[126.21, 6.95], [126.215, 6.95], [126.215, 6.954]] },
                    legs: [{ steps: [
                        { name: 'Quezon St', distance: 500, duration: 120, maneuver: { type: 'depart', modifier: 'straight', location: [126.21, 6.95] } },
                        { name: 'Market Rd', distance: 500, duration: 120, maneuver: { type: 'turn', modifier: 'left', location: [126.215, 6.95] } },
                        { name: '', distance: 0, duration: 0, maneuver: { type: 'arrive', location: [126.215, 6.954] } }
                    ] }]
                }]
            };
            const altRoute = {
                code: 'Ok',
                routes: [{
                    distance: 1400, duration: 360,
                    geometry: { coordinates: [[126.21, 6.95], [126.21, 6.954], [126.215, 6.954]] },
                    legs: [{ steps: [
                        { name: 'Bypass Ave', distance: 700, duration: 180, maneuver: { type: 'depart', modifier: 'straight', location: [126.21, 6.95] } },
                        { name: 'Coastal Rd', distance: 700, duration: 180, maneuver: { type: 'turn', modifier: 'right', location: [126.21, 6.954] } },
                        { name: '', distance: 0, duration: 0, maneuver: { type: 'arrive', location: [126.215, 6.954] } }
                    ] }]
                }]
            };
            const alts = [
                { index: 0, label: 'Via Quezon St', distance: 1000, duration: 240, deltaSeconds: 0, deltaDistance: 0, route: fastRoute },
                { index: 1, label: 'Via Bypass Ave', distance: 1400, duration: 360, deltaSeconds: 120, deltaDistance: 400, route: altRoute }
            ];
            let rev = 1;
            const makeSnap = (idx) => ({
                status: 'ready', tripId: 'alt-trip', stage: 4, provider: 'tomtom',
                trafficAware: true, trafficSource: 'live', trafficOptimized: true,
                trafficDelaySeconds: idx === 0 ? 120 : 0,
                trafficSections: idx === 0 ? [{ startPointIndex: 0, endPointIndex: 1, magnitudeOfDelay: 2 }] : [],
                trafficUpdatedAt: window.nowMs - 2000,
                selectedIndex: idx,
                alternatives: alts,
                route: idx === 0 ? fastRoute : altRoute,
                revision: 'rev-' + (++rev),
                generatedAt: window.nowMs - 2000,
                freshUntil: window.nowMs + 88000,
                expiresAt: window.nowMs + 598000,
                reason: 'traffic-aware'
            });
            window.trip = { id: 'alt-trip', s: 4, a: 0, b: 1, v: 2, routing: makeSnap(0) };
            window.view = streets(document.querySelector('#map'), () => {}, () => {}, {
                passenger: false,
                startIncludesRoutingConsent: true,
                onStartNavigation: async () => true,
                requestRoute: async (payload) => {
                    window.routeCalls.push(payload);
                    window.nowMs += 4000;
                    return { routing: makeSnap(0) };
                },
                selectRoute: async (payload) => {
                    window.selectCalls.push(payload);
                    return { routing: makeSnap(payload.index) };
                }
            });
            window.view.guide(window.trip);
            window.view.show(0, 1, null, false, true);
            window.view.track({ pos: [6.95, 126.21], accuracy: 8, heading: 90, speed: 6, at: window.nowMs, remaining: 30000 }, 2);
        }""")
        # 1. Traffic overlay, timestamp, and alternative pills are visible
        assert page.locator(".mw-traffic-segment").count() == 1
        assert page.locator(".mw-traffic-updated").is_visible()
        assert page.locator(".mw-traffic-updated").inner_text().startswith("Updated ")
        assert "Drop-off ETA" in page.locator(".mw-distance").inner_text()
        assert page.locator(".mw-alt-pill").count() == 2
        assert page.locator(".mw-alt-route").count() == 1

        # 2. Traffic ON/OFF toggle hides/restores road traffic overlays without dropping the route
        toggle = page.locator(".mw-traffic-toggle")
        assert toggle.get_attribute("aria-pressed") == "true"
        toggle.click()
        assert toggle.get_attribute("aria-pressed") == "false"
        assert toggle.inner_text() == "Traffic off"
        assert page.locator(".mw-traffic-segment").count() == 0
        assert "Overlay hidden" in page.locator(".mw-flow-detail").inner_text()
        toggle.click()
        assert toggle.get_attribute("aria-pressed") == "true"
        assert page.locator(".mw-traffic-segment").count() == 1

        # 3. 4-level Traffic Legend popover opens and Escape closes it
        legend_btn = page.locator(".mw-traffic-legend-btn")
        legend_box = page.locator(".mw-traffic-legend-popover")
        assert legend_box.is_hidden()
        legend_btn.click()
        assert legend_box.is_visible()
        legend_text = legend_box.inner_text()
        for word in ("Free-flowing", "Moderate", "Heavy", "Severe"):
            assert word in legend_text, legend_text
        page.keyboard.press("Escape")
        assert legend_box.is_hidden()

        # 4. Alternative route selection switches routes via selectRoute (zero op=route quota)
        page.locator(".mw-alt-pill").nth(1).click()
        page.locator(".mw-instruction").filter(has_text="Turn right onto Coastal Rd").wait_for()
        assert page.evaluate("window.selectCalls.length === 1 && window.selectCalls[0].index === 1")
        assert page.evaluate("window.routeCalls.length === 0"), "Switching alternatives must not request a fresh provider route"
        assert page.locator(".mw-alt-pill").nth(1).get_attribute("aria-pressed") == "true"

        # 5. Wrong-direction travel (facing south on northbound Bypass Ave) triggers automatic rerouting
        page.evaluate("""async () => {
            await window.view.startNavigation();
        }""")
        page.evaluate("""() => {
            window.nowMs += 4000;
            window.view.track({ pos: [6.951, 126.21], accuracy: 8, heading: 0, speed: 6, at: window.nowMs, remaining: 30000 }, 2);
            window.nowMs += 3000;
            window.view.track({ pos: [6.95085, 126.21], accuracy: 8, heading: 180, speed: 6, at: window.nowMs, remaining: 30000 }, 2);
            window.nowMs += 3000;
            window.view.track({ pos: [6.9507, 126.21], accuracy: 8, heading: 180, speed: 6, at: window.nowMs, remaining: 30000 }, 2);
        }""")
        page.wait_for_function("() => window.routeCalls.some(c => c.reason === 'off-route')")
        last_route_call = page.evaluate("window.routeCalls.at(-1)")
        assert last_route_call["heading"] == 180, last_route_call

        # 6. Off-road Mati landmark (Dahican Beach ~271m from road end) still triggers arrival guidance
        page.evaluate("""() => {
            const now = Date.now();
            const dahicanSnap = {
                status: 'ready', tripId: 'dahican-trip', stage: 4, provider: 'tomtom',
                trafficAware: true, trafficSource: 'live', trafficOptimized: true,
                trafficDelaySeconds: 0, trafficSections: [],
                route: { code: 'Ok', routes: [{
                    distance: 400, duration: 60,
                    geometry: { coordinates: [[126.278, 6.926], [126.2809, 6.9255]] },
                    legs: [{ steps: [
                        { name: 'Dahican Rd', distance: 400, duration: 60, maneuver: { type: 'depart', location: [126.278, 6.926] } },
                        { name: '', distance: 0, duration: 0, maneuver: { type: 'arrive', location: [126.2809, 6.9255] } }
                    ] }]
                }] },
                revision: 'dahican-1', generatedAt: now - 1000, freshUntil: now + 89000, expiresAt: now + 599000
            };
            window.view.guide({ id: 'dahican-trip', s: 4, a: 3, b: 4, v: 0, routing: dahicanSnap });
            window.view.show(3, 4, null, false, true);
            window.view.track({ pos: [6.9255, 126.2809], accuracy: 8, at: now + 1000, remaining: 30000 }, 0);
        }""")
        assert "near the drop-off" in page.locator(".mw-instruction").inner_text().lower()
        assert not errors, errors
        print(name, "traffic controls, alternatives, wrong-way reroute and off-road arrival PASS")
    finally:
        ctx.close()


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(ROOT / "web")))
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as playwright:
            for browser_name in sys.argv[1:] or ["chromium", "webkit"]:
                run(getattr(playwright, browser_name), browser_name, "http://127.0.0.1:" + str(server.server_port))
    finally:
        server.shutdown()
