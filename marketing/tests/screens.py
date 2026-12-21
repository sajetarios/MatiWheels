from playwright.sync_api import sync_playwright
from pathlib import Path

with sync_playwright() as engines:
    for engine in (engines.chromium, engines.webkit):
        browser = engine.launch()
        page = browser.new_page(reduced_motion="reduce")
        for width, height in [(320,568),(390,844),(430,932),(844,390),(768,1024),(1024,768),(1041,810),(1366,768),(1920,1080)]:
            page.set_viewport_size(dict(width=width, height=height))
            for route in ["/","/privacy/","/getting-around-mati-city/","/mati-city-pedicab/","/404.html"]:
                page.goto("http://127.0.0.1:8090"+route)
                assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), (engine.name, width, route)
                if route != "/": continue
                if page.locator(".menu-toggle").is_visible():
                    page.locator(".menu-toggle").click()
                    page.locator(".apk-nav").click(trial=True,timeout=2500)
                    page.keyboard.press("Escape")
                    assert not page.locator(".navigation").is_visible()
                page.locator(".hero-actions a[download]").click(trial=True,timeout=2500)
                page.locator(".platform a[href='#install']").click()
                assert page.locator("#install").evaluate("el=>el.open")
                assert page.locator(".motor-image img").evaluate("i=>i.naturalWidth>0")
        browser.close()
