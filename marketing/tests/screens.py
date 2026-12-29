from playwright.sync_api import sync_playwright
from pathlib import Path

with sync_playwright() as engines:
    for engine in (engines.chromium, engines.webkit):
        browser = engine.launch()
        page = browser.new_page(reduced_motion="reduce")
        defaults = dict(schema=1, checkedAt=1800000000000, groupPercent=5, roads=[None,None], fuelCents=6950)
        data = dict(defaults)
        def serve_rates(route):
            if data:
                route.fulfill(json=data)
            else:
                route.fulfill(status=503)
        page.route("**/api/fare-rates", serve_rates)
        for width, height in [(320,568),(390,844),(430,932),(844,390),(768,1024),(1024,768),(1041,810),(1366,768),(1920,1080)]:
            page.set_viewport_size(dict(width=width, height=height))
            for route in ["/","/mati-city-fare-calculator/","/mati-to-dahican-beach/","/mati-city-car-motorcycle/","/privacy/","/getting-around-mati-city/","/mati-city-pedicab/","/sleeping-dinosaur-mati/","/mati-baywalk/","/subangan-museum/","/pujada-island/","/waniban-island/","/404.html"]:
                page.goto("http://127.0.0.1:8090"+route)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (engine.name, width, route)
                if route not in ("/","/privacy/","/404.html"):
                    assert page.locator(".shore").evaluate("img=>img.naturalWidth>0")
                    href = "#fares" if route == "/mati-city-fare-calculator/" else f"/mati-city-fare-calculator/?guide={route.strip('/')}#fares"
                    assert page.locator(".fare-link").get_attribute("href")==href
                    assert not page.locator(".shore").get_attribute("src").endswith(".svg")
                    assert page.locator(".beach-photo a[rel=license]").count()==1
                    page.locator(".phrases summary").nth(1).click()
                    assert page.locator(".phrases details p").nth(1).is_visible()
                if route != "/": continue
                panel=page.locator(".ride-show.ready canvas")
                panel.wait_for(state="visible",timeout=8000)
                assert page.locator(".ride-cover video").count()==0
                assert page.locator(".ride-cover :is(.ride-bar,.hero-note,.platform,button)").count()==0
                assert page.locator('.ride-cover h1').evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (engine.name,width,"headline")
                assert page.locator('.ride-actions').evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                assert panel.evaluate("e=>e.getBoundingClientRect().height>150")
                assert page.locator(".ride-copy").evaluate("""el=>{
                    const a=el.getBoundingClientRect(), b=document.querySelector('.ride-show').getBoundingClientRect()
                    return a.right<=b.left+1 || a.bottom<=b.top+1
                }""")
                assert page.locator(".ride-actions a").count()==2
                assert len(page.evaluate("performance.getEntriesByType('resource').filter(e=>e.name.includes('/assets/mw-'))"))==3
                if page.locator(".menu-toggle").is_visible():
                    page.locator(".menu-toggle").click()
                    page.locator(".apk-nav").click(trial=True,timeout=2500)
                    page.keyboard.press("Escape")
                    assert not page.locator(".navigation").is_visible()
                page.locator(".ride-actions a[data-android]").click(trial=True,timeout=2500)
                page.locator(".ride-actions a[href*='signup']").click(trial=True,timeout=2500)
                page.locator("#install summary").click()
                assert page.locator("#install").evaluate("el=>el.open")
                assert page.locator(".motor-image img").evaluate("i=>i.naturalWidth>0")
                cards=page.locator("#travel-guides .trip-card")
                assert cards.count()==10
                for link in cards.all():
                    link.scroll_into_view_if_needed()
                    photo = link.locator("img")
                    page.wait_for_function("img => img.complete && img.naturalWidth > 0", arg=photo.element_handle(),timeout=6000)
                    photo.evaluate("img=>img.decode()")
                    assert link.bounding_box()["height"]>=220
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                if width in (390,1366):
                    for link in cards.all():
                        dest=link.get_attribute("href")
                        link.click()
                        page.wait_for_url("http://127.0.0.1:8090"+dest)
                        assert page.locator(".shore").count()==1
                        page.go_back()
        page.emulate_media(reduced_motion="no-preference")
        for width,height in [(390,844),(1366,768)]:
            page.set_viewport_size(dict(width=width,height=height))
            page.goto("http://127.0.0.1:8090/")
            page.locator(".ride-show.ready").wait_for()
            initial=page.locator(".ride-show canvas").evaluate("c=>c.toDataURL()")
            page.wait_for_function("first=>document.querySelector('.ride-show canvas').toDataURL()!==first",arg=initial,polling=500,timeout=10000)
        page.emulate_media(reduced_motion="reduce")
        page.goto("http://127.0.0.1:8090/#fares")
        page.set_viewport_size(dict(width=390, height=844))
        assert page.locator("#percent").count()==0
        for n, total in [(1,"170.00"),(4,"170.00"),(5,"204.00"),(6,"204.00"),(7,"323.00"),(10,"355.30"),(24,"775.20")]:
            page.fill("#people",str(n))
            assert page.inner_text(".sum")=="₱"+total
        page.fill("#people","10")
        page.click("#groupInputs summary")
        page.fill("#large","0")
        assert page.inner_text(".sum")=="₱484.50"
        page.fill("#small","0")
        assert "Too few" in page.inner_text("#invoice")
        page.click("#reset")
        page.fill("#distance","0")
        assert not page.locator(".sum").count()
        page.click("#reset")
        page.click("#math summary")
        page.fill("#distance","1")
        assert page.inner_text(".sum")=="₱110.00"
        assert "₱110.00" in page.inner_text("#formula")
        page.select_option("#variant","1")
        assert page.inner_text(".sum")=="₱132.00"
        page.locator(".mw-options button").nth(1).click()
        assert page.inner_text(".sum")=="₱20.00"
        assert "per seat" in page.inner_text("#formula")
        assert not page.locator("#minutes").is_visible()
        page.select_option("#variant","1")
        assert page.inner_text(".sum")=="₱100.00"
        page.locator(".fare-types button").nth(2).click()
        assert page.inner_text(".sum")=="₱50.00"
        assert page.locator("#people").is_disabled() or not page.locator("#people").is_editable()
        assert page.locator(".mw-options button").nth(2).get_attribute("aria-pressed")=="true"
        page.fill("#distance","8")
        assert page.inner_text(".sum")=="₱115.00"
        page.locator(".fare-types button").nth(0).click()
        page.click("#reset")
        page.click('[data-count="10"]')
        assert page.inner_text(".sum")=="₱355.30"
        assert not page.locator("#compare").is_visible()
        for i in (1,2,0):
            page.locator(".mw-options button").nth(i).click()
            assert page.locator(".mw-slide").nth(i).is_visible()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        # Reload through the same refresh path used after connectivity resumes.
        def sync_rates(expected):
            page.evaluate("window.dispatchEvent(new Event('online'))")
            page.wait_for_function("t=>document.querySelector('.sum')?.textContent===t",arg=expected,timeout=5000)
        page.fill("#people","10")
        page.locator("#invoice").scroll_into_view_if_needed()
        data["groupPercent"]=0
        sync_rates("₱374.00")
        data["groupPercent"]=10
        data["roads"]=[dict(vehicle=0,model="road",baseCents=7000,includedMeters=1000,perKmCents=1000,thresholdMeters=3000,laterKmCents=2000,minuteCents=100),
                       dict(vehicle=1,model="road",baseCents=6000,includedMeters=2000,perKmCents=1000,thresholdMeters=7000,laterKmCents=1500,minuteCents=100)]
        data["fuelCents"]=8500
        sync_rates("₱287.10")
        page.locator(".fare-types button").nth(1).click()
        assert page.inner_text(".sum")=="₱28.00"
        assert "₱4.00/km" in page.locator("#formula").text_content()
        page.locator(".fare-types button").nth(2).click()
        assert page.locator("#minutes").is_visible()
        assert page.inner_text(".sum")=="₱105.00"
        data.clear()
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_selector("#retryRates")
        assert not page.locator(".sum").count()
        data.update(defaults)
        page.click("#retryRates")
        assert page.inner_text(".sum")=="₱80.00"
        page.goto("http://127.0.0.1:8090/mati-city-fare-calculator/")
        page.fill("#minutes","15")
        page.locator("#fares").scroll_into_view_if_needed()
        page.fill("#distance","1")
        for i,expected in [(0,"₱110.00"),(1,"₱20.00"),(2,"₱50.00"),(0,"₱110.00")]:
            page.locator(".fare-types button").nth(i).click()
            page.wait_for_function("v=>document.querySelector('.sum')?.textContent===v",arg=expected,timeout=5000)
        for slug, (km, minutes, ride, fare) in {"getting-around-mati-city":[1.57,3,0,"₱94.55"],"mati-baywalk":[1.73,3,0,"₱96.95"],"mati-city-car-motorcycle":[8.69,13,2,"₱125.35"],"mati-city-pedicab":[1.53,3,1,"₱20.00"],"mati-to-dahican-beach":[12.61,18,0,"₱290.15"],"pujada-island":[20.95,29,0,"₱437.25"],"sleeping-dinosaur-mati":[9.78,10,0,"₱231.70"],"subangan-museum":[7.16,11,0,"₱194.40"],"waniban-island":[27.11,36,0,"₱543.65"]}.items():
            page.goto(f"http://127.0.0.1:8090/mati-city-fare-calculator/?guide={slug}#fares")
            assert page.input_value("#terminalRoute")==slug
            assert float(page.input_value("#distance"))==km
            assert int(page.input_value("#minutes"))==minutes
            assert page.locator(".fare-types button").nth(ride).get_attribute("aria-pressed")=="true"
            page.wait_for_function("v=>document.querySelector('.sum')?.textContent===v",arg=fare,timeout=5000)
        page.select_option("#terminalRoute","mati-baywalk")
        assert page.input_value("#distance")=="1.73"
        # Preview a dated, approved listing with two photos and a weekly rate.
        from urllib.parse import urlparse,parse_qs
        def directory(route):
            q=parse_qs(urlparse(route.request.url).query)
            if 'photo' in q:
                route.fulfill(path=str(Path(__file__).resolve().parents[1]/'assets/car.webp'))
                return
            car=dict(id='a'*32,model='Test SUV',pickup='Dahican',rate=1500,seats=7,gearbox='Automatic',
                     catalog=dict(features=['Bluetooth'],weekly=9000,deposit=2000,count=2,body='SUV',fuel='Diesel'))
            route.fulfill(json=dict(start=q.get('start',[None])[0],end=q.get('end',[None])[0],
                hosts=[dict(name='Mati Cars',kind='company',area='Mati',description='Test listing',cars=[car])]))
        page.route('**/api/rental-directory*',directory)
        page.goto('http://127.0.0.1:8090/#rentals')
        page.locator('#fleetList article').wait_for()
        for width in [320,390,430,1024,1440]:
            page.set_viewport_size(dict(width=width,height=812))
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.set_viewport_size(dict(width=390,height=844))
        page.fill('#rentalDates [name=start]','2099-04-01')
        page.fill('#rentalDates [name=end]','2099-04-08')
        page.get_by_role('button',name='Check availability').click()
        page.get_by_text('₱10,500 total for 8 days').wait_for()
        page.get_by_label('Minimum seats').select_option('8')
        assert page.locator('#fleetList article').count()==0
        page.get_by_label('Minimum seats').select_option('7')
        page.get_by_label('View photo 2 of 2').click()
        assert 'slot=1' in page.locator('.catalogImage img').get_attribute('src')
        page.get_by_role('button',name='Select car').click()
        assert '₱10,500' in page.inner_text('#rentalReview')
        assert '2099-04-01.2099-04-08' in page.locator('#rentalReview a').get_attribute('href')
        print(engine.name,'catalog passed')
        browser.close()
