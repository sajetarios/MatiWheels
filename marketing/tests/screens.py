from playwright.sync_api import sync_playwright
from pathlib import Path

with sync_playwright() as engines:
    for engine in (engines.chromium, engines.webkit):
        browser = engine.launch()
        page = browser.new_page(reduced_motion="reduce")
        for width, height in [(320,568),(390,844),(430,932),(844,390),(768,1024),(1024,768),(1041,810),(1366,768),(1920,1080)]:
            page.set_viewport_size(dict(width=width, height=height))
            for route in ["/","/privacy/","/404.html"]:
                page.goto("http://127.0.0.1:8090"+route)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (engine.name, width, route)
                if route != "/": continue
                if page.locator(".menu-toggle").is_visible():
                    page.locator(".menu-toggle").click()
                    page.locator(".apk-nav").click(trial=True,timeout=2500)
                    page.keyboard.press("Escape")
                    assert not page.locator(".navigation").is_visible()
                page.locator(".hero-actions a[data-android]").click(trial=True,timeout=2500)
                page.locator(".platform a[href='#install']").click()
                assert page.locator("#install").evaluate("el=>el.open")
                assert page.locator(".motor-image img").evaluate("i=>i.naturalWidth>0")
        page.goto("http://127.0.0.1:8090/#fares")
        page.set_viewport_size(dict(width=390, height=844))
        assert page.locator("#percent").count()==0
        for n, total in [(1,"26.00"),(4,"104.00"),(5,"130.00"),(6,"204.00"),(7,"323.00"),(10,"355.30"),(24,"775.20")]:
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
        assert "₱204.00" in page.inner_text("#formula")
        for i in (1,2,0):
            page.locator(".mw-options button").nth(i).click()
            assert page.locator(".mw-slide").nth(i).is_visible()
            assert page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        browser.close()
