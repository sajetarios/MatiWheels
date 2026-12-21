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
            for route in ["/","/mati-city-fare-calculator/","/mati-to-dahican-beach/","/mati-city-car-motorcycle/","/privacy/","/getting-around-mati-city/","/mati-city-pedicab/","/404.html"]:
                page.goto("http://127.0.0.1:8090"+route)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (engine.name, width, route)
                if route not in ("/","/privacy/","/404.html"):
                    assert page.locator(".shore").evaluate("img=>img.naturalWidth>0")
                    href = "#fares" if route == "/mati-city-fare-calculator/" else "/mati-city-fare-calculator/"
                    assert page.locator(".fare-link").get_attribute("href")==href
                    assert page.locator(".beach-photo a[rel=license]").count()==1
                    page.locator(".phrases summary").nth(1).click()
                    assert page.locator(".phrases details p").nth(1).is_visible()
                if route != "/": continue
                panel=page.locator(".ride-show.ready canvas")
                panel.wait_for(state="visible",timeout=8000)
                assert page.locator(".ride-cover video").count()==0
                assert page.locator('.ride-bar [aria-label="Play slideshow"]').is_visible()
                assert page.locator('.ride-cover h1').evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (engine.name,width,"headline")
                assert page.locator('.ride-bar').evaluate("e=>e.scrollWidth<=e.clientWidth+1"), (engine.name,width,"controls")
                assert panel.evaluate("e=>e.getBoundingClientRect().height>150")
                assert page.locator(".ride-copy").evaluate("""el=>{
                    const a=el.getBoundingClientRect(), b=document.querySelector('.ride-show').getBoundingClientRect()
                    return a.right<=b.left+1 || a.bottom<=b.top+1
                }""")
                for name in ["Sedan","Red BaoBao","Raider","Our rides"]:
                    page.locator('.ride-bar [aria-label="Next ride"]').click()
                    assert page.locator(".ride-bar a span").text_content()==name
                    assert page.locator(".ride-bar").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
                assert len(page.evaluate("performance.getEntriesByType('resource').filter(e=>e.name.includes('/assets/mw-'))"))==3
                if page.locator(".menu-toggle").is_visible():
                    page.locator(".menu-toggle").click()
                    page.locator(".apk-nav").click(trial=True,timeout=2500)
                    page.keyboard.press("Escape")
                    assert not page.locator(".navigation").is_visible()
                page.locator(".ride-actions a[data-android]").click(trial=True,timeout=2500)
                page.locator(".platform a[href='#install']").click()
                assert page.locator("#install").evaluate("el=>el.open")
                assert page.locator(".motor-image img").evaluate("i=>i.naturalWidth>0")
                cards=page.locator("#travel-guides .trip-card")
                assert cards.count()==5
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
            page.wait_for_function("document.querySelector('.ride-bar a span').textContent==='Sedan'",timeout=10000)
            page.locator('.ride-bar [aria-label="Pause slideshow"]').click()
            page.locator('.ride-bar [aria-label="Previous ride"]').click()
            assert page.locator(".ride-bar a span").text_content()=="Our rides"
            page.locator('.ride-bar [aria-label="Play slideshow"]').click()
            assert page.locator('.ride-bar [aria-label="Pause slideshow"]').is_visible()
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
        page.locator("#fares").scroll_into_view_if_needed()
        page.fill("#distance","1")
        for i,expected in [(0,"₱110.00"),(1,"₱20.00"),(2,"₱50.00"),(0,"₱110.00")]:
            page.locator(".fare-types button").nth(i).click()
            page.wait_for_function("v=>document.querySelector('.sum')?.textContent===v",arg=expected,timeout=5000)
        browser.close()
