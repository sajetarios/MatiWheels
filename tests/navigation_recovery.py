"""Isolated retry checks using real navigation code and synthetic route/GPS data."""


def exercise_cached_route_retry(browser, name, base, routing_payload):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    errors = []
    # The only network reads are local application assets. Routing responses
    # and GPS fixes below are fixtures; even map tiles never reach a provider.
    context.route("https://**", lambda route: route.abort())
    context.route(base + "/navigation-recovery.html", lambda route: route.fulfill(
        content_type="text/html", body="""
        <!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
        <style>body{margin:0}#mapStage{height:620px}#map{height:100%}</style>
        <div id="mapStage" class="mw-mapstage"><div id="map"><div class="credit">Synthetic test</div></div></div>
        <script src="/leaf.js"></script><script src="/coverage.js"></script><script src="/streets.js"></script>
        </html>"""))
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.clock.install(time=1700000000)
        page.goto(base + "/navigation-recovery.html")
        page.clock.pause_at(1700000010)
        now = page.evaluate("Date.now()")
        start, off_route, end = [6.95, 126.21], [6.9592, 126.211], [6.9568, 126.20755]
        initial = routing_payload(start, end, "cached-retry", 4, now, 1)
        recovered = routing_payload(off_route, end, "cached-retry", 4, now, 3)
        page.evaluate("""data => {
            window.initialRoute=data.initial;window.recoveredRoute=data.recovered;
            window.routeCalls=[];window.recoverRoute=false;
            window.trip={id:'cached-retry',s:4,a:0,b:1,v:0,origin:data.start};
            window.view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:async()=>{
                routeCalls.push(Date.now());
                if(routeCalls.length===1)return initialRoute;
                if(!recoverRoute)return {...initialRoute,reason:'provider-unavailable',retryAfterMs:30000};
                const now=Date.now();
                return {...recoveredRoute,generatedAt:now,freshUntil:now+90000,expiresAt:now+600000};
            }});
            view.guide(trip);view.show(0,1,null,false,true);
            view.track({pos:data.start,accuracy:10,at:Date.now(),remaining:30000},0);
            document.querySelector('.mw-road').click();
            document.querySelector('.mw-load').click();
        }""", {"initial": initial, "recovered": recovered, "start": start})
        page.clock.run_for(1)
        assert page.evaluate("routeCalls.length") == 1

        def fix(position):
            page.evaluate("""position => view.track({pos:position,accuracy:10,
                speed:position[0]===6.95?0:5,at:Date.now(),remaining:30000},0)""", position)

        def advance_with_gps(milliseconds, position):
            while milliseconds:
                fix(position)
                step = min(milliseconds, 10000)
                page.clock.run_for(step)
                milliseconds -= step

        advance_with_gps(35000, start)
        fix(off_route)
        page.clock.run_for(1)
        fix(off_route)
        page.clock.run_for(1)
        assert page.evaluate("routeCalls.length") == 2
        assert page.locator(".mw-steps li").count() == 3, "A failed refresh retains the loaded route"
        assert "Routing service unavailable" in page.locator(".mw-navnotice").text_content()

        # GPS remains current, but a drawable retained route is still a failed
        # refresh. It must back off for 60 seconds instead of retrying after 30.
        advance_with_gps(55000, off_route)
        assert page.evaluate("routeCalls.length") == 2, "Retained-ready failures must apply failure backoff"
        fix(off_route)
        page.evaluate("""() => {
            trip.routing={...initialRoute,reason:'provider-unavailable',retryAfterMs:15000};
            view.guide(trip);
            recoverRoute=true;
        }""")
        # Polling now extends the deadline from 60 to 70 seconds. No further
        # GPS event is sent: the earlier timer must re-arm itself when it wakes.
        page.clock.run_for(5000)
        assert page.evaluate("routeCalls.length") == 2, "The polling cooldown must win over the earlier timer"
        page.clock.run_for(10001)
        assert page.evaluate("routeCalls.length") == 3, "A later polling deadline must not strand the retry"
        assert page.evaluate("routeCalls[2]-routeCalls[1]") >= 70000
        assert page.locator(".mw-navstatus").inner_text() == "Guidance ready"
        assert page.locator(".mw-steps li").count() == 3
        assert not errors, errors
        page.evaluate("view.destroy()")
        print(name, "retained-route failure backoff and polling-deadline recovery PASS")
    finally:
        context.close()


def exercise_gps_waiting_retry(browser, name, base, routing_payload):
    """A pre-provider GPS wait must not inherit a minute of provider backoff."""
    context = browser.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
    context.route("https://**", lambda route: route.abort())
    context.route(base + "/gps-waiting.html", lambda route: route.fulfill(content_type="text/html",body="""
      <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/leaf.css"><link rel="stylesheet" href="/map.css">
      <style>body{margin:0}#stage{height:620px}#map{height:100%}</style>
      <div id="stage" class="mw-mapstage"><div id="map"><div class="credit"></div></div></div>
      <script src="/leaf.js"></script><script src="/coverage.js"></script><script src="/streets.js"></script>"""))
    page = context.new_page()
    try:
        page.clock.install(time=1700000000)
        page.goto(base + "/gps-waiting.html")
        page.clock.pause_at(1700000010)
        now=page.evaluate("Date.now()")
        start,end,off=[6.95,126.21],[6.9568,126.20755],[6.9504,126.2102]
        initial=routing_payload(start,end,"gps-waiting",4,now,1)
        recovered=routing_payload(off,end,"gps-waiting",4,now,2)
        page.evaluate("""data=>{
            window.calls=[];
            window.view=streets(document.querySelector('#map'),()=>{},()=>{},{requestRoute:async()=>{
                calls.push(Date.now());
                if(calls.length===1||calls.length===3)return {status:'waiting',reason:'fresh-gps-required',retryAfterMs:2000};
                const route=calls.length===2?data.initial:data.recovered,now=Date.now();
                return {...route,generatedAt:now,freshUntil:now+90000,expiresAt:now+600000};
            }});
            view.guide({id:'gps-waiting',s:4,a:0,b:1,v:0,origin:data.start});
            view.track({pos:data.start,accuracy:5,at:Date.now(),remaining:30000},0);
            document.querySelector('.mw-road').click();document.querySelector('.mw-load').click();
        }""",{"initial":initial,"recovered":recovered,"start":start})
        page.clock.run_for(1)
        assert page.evaluate("calls.length") == 1
        page.clock.run_for(2998)
        assert page.evaluate("calls.length") == 1
        page.clock.run_for(2)
        assert page.evaluate("calls.length") == 2
        assert page.evaluate("calls[1]-calls[0]") == 3000
        assert page.locator('.mw-navstatus').text_content() == 'Guidance ready'
        page.clock.run_for(3001)
        page.evaluate("p=>view.track({pos:p,accuracy:5,speed:5,at:Date.now(),remaining:30000},0)",off)
        page.clock.run_for(1)
        page.evaluate("p=>view.track({pos:p,accuracy:5,speed:5,at:Date.now(),remaining:30000},0)",off)
        page.clock.run_for(1)
        assert page.evaluate("calls.length") == 3
        page.clock.run_for(2998)
        assert page.evaluate("calls.length") == 3
        page.clock.run_for(2)
        assert page.evaluate("calls.length") == 4
        assert page.evaluate("calls[3]-calls[2]") == 3000
        assert page.locator('.mw-navstatus').text_content() == 'Guidance ready'
        page.evaluate("view.destroy()")
        print(name,"brief GPS upload wait retries pickup/start and off-route guidance within 3 s PASS")
    finally:
        context.close()
