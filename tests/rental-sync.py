"""Run with python tests/rental-sync.py. Simulate another client's updates."""
from pathlib import Path
import os
from shutil import which
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which("chromium"))
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.set_default_timeout(4000)
    page.set_content('<html data-role="passenger"><body><dialog id="sheet"><div id="body"></div></dialog></body></html>')
    page.add_style_tag(path=str(root / "web/portal-theme.css"))
    page.clock.install()
    page.add_script_tag(path=str(root / "web/journey.js"))
    page.add_script_tag(path=str(root / "web/rentals.js"))
    page.evaluate("""() => {
      window.token='test';
      window.$=id=>document.getElementById(id);
      window.sheet=()=>{$('sheet').showModal();return $('body')};
      window.add=(box,title,fn)=>{
        const el=part(box,fn?'button':'p','',title);el.onclick=fn;return el;
      };
      window.calls=0;
      window.store={today:'2099-01-01',cars:[{model:'Vios',area:'Mati',seats:5,
        gearbox:'Automatic',rate:1500,busy:[],windows:[['2099-01-01','2099-01-10']]}],bookings:[]};
      window.fleetAPI=async()=>{calls++;return structuredClone(store)};
      openRentals();
    }""")
    first = page.get_by_label("First day")
    page.locator('.mw-cal-grid button[data-date="2099-01-03"]').click()
    page.locator('.mw-cal-grid button[data-date="2099-01-05"]').click()
    expect(first).to_have_value("2099-01-03")
    expect(page.get_by_label("Last day")).to_have_value("2099-01-05")
    assert page.locator('.mw-cal-range').count() == 3
    if os.environ.get("MW_REFERENCE_SHOTS"):
        shots=Path(os.environ["MW_REFERENCE_SHOTS"]); shots.mkdir(parents=True,exist_ok=True)
        page.locator('.mw-rental-calendar').screenshot(path=str(shots/"rental-calendar.png"))
    page.get_by_label("Last day").fill("2099-01-03")
    first.fill("2099-01-03")
    reserve = page.get_by_text("Request reservation")
    expect(reserve).to_be_visible()
    page.evaluate("store.cars[0].busy=[['2099-01-03','2099-01-04']]")
    page.clock.fast_forward(15100)
    expect(reserve).to_have_count(0)
    expect(first).to_have_value("2099-01-03")
    page.evaluate("store.cars[0].busy=[]")
    page.clock.fast_forward(15100)
    expect(reserve).to_be_visible()
    page.get_by_text("Bookings", exact=True).click()
    page.evaluate("""store.bookings=[{id:'a',hosting:true,model:'Vios',area:'Mati',
      partner:'Test',rate:1500,start:'2099-01-03',end:'2099-01-04',state:'pending'}]""")
    page.clock.fast_forward(15100)
    pickup = page.get_by_label("Public meeting point")
    pickup.fill("Plaza, 9 AM")
    page.evaluate("store.bookings.push({...store.bookings[0],id:'b'})")
    page.clock.fast_forward(15100)
    expect(pickup).to_have_count(2)
    expect(pickup.first).to_have_value("Plaza, 9 AM")
    count = page.evaluate("document.querySelector('dialog').close(); calls")
    page.clock.fast_forward(31000)
    assert page.evaluate("calls") == count
    browser.close()
