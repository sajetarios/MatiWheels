"""Exercise the real passenger/driver web clients against the isolated pilot."""
from pathlib import Path
import os,sys,threading,shutil
from playwright.sync_api import sync_playwright
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'pilot'))
from service import server

def exercise(engine,name):
    host=server(0)
    threading.Thread(target=host.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{host.server_port}'
    kwargs={'executable_path':os.environ['MW_CHROME']} if name=='chromium' and 'MW_CHROME' in os.environ else {}
    browser=engine.launch(**kwargs)
    ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True,is_mobile=True)
    ctx.route('https://tile.openstreetmap.org/**',lambda r:r.abort())
    errors=[]
    def page(role,user=None):
        pg=ctx.new_page()
        pg.on('pageerror',lambda e:errors.append(str(e)))
        pg.set_default_timeout(6500)
        def handle(dialog):
            if dialog.type=='prompt':dialog.accept('30')
            else:dialog.accept()
        pg.on('dialog',handle)
        pg.goto(base+'/'+role+'/')
        if user is not None:
            pg.click('#existing')
            pg.fill('#mobile','0900000000'+user)
            pg.fill('#pass',host.test_password)
            pg.click('#enter')
            pg.wait_for_selector('#app')
        return pg
    def refresh(pg):pg.evaluate("async()=>{if(!busy)await call('get')}")
    def contains(pg,sel,word):pg.locator(sel).filter(has_text=word).first.wait_for()
    def capture(pg,label):
        if os.getenv('MW_SHOTS'):pg.screenshot(path=os.environ['MW_SHOTS']+'/'+name+label+'.png')
    try:
        d=page('driver','2')
        d.click('#go');contains(d,'#go','Go online')
        d.get_by_text('Add vehicle photo',exact=True).click()
        # Exercise real JPEG conversion with a local test image only.
        d.locator('input[type=file]').set_input_files(str(Path(__file__).resolve().parents[1]/'web/passenger/cityride.webp'))
        d.get_by_text('Share vehicle photo',exact=True).click()
        contains(d,'#verified','Manage vehicle photo')
        d.click('#go');contains(d,'#go','Go offline')
        d.get_by_text('Wallet',exact=True).click()
        d.get_by_text('Request sponsored placement',exact=False).click()
        d.wait_for_function("t.ad?.state==='pending'")
        admin=page('admin')
        admin.fill('#key',host.admin_key)
        admin.get_by_text('Review requests').click()
        admin.get_by_text('Approve',exact=True).click()
        contains(admin,'aside','Sponsored until')
        p=page('passenger','0')
        contains(p,'#suggestion','Sponsored')
        p.wait_for_function("document.querySelector('#rideImage').naturalWidth>0")
        contains(p,'#choices','Top rated')
        capture(p,'home')
        p.click('#go');p.click('#go');p.click('#go');contains(p,'#rdBook','Request Noel')
        contains(p,'#driverInfo','Sponsored')
        assert not host.pilot.trips
        p.wait_for_function("document.querySelector('#rdPhoto').naturalWidth>0")
        capture(p,'details')
        p.click('#rdBook');p.wait_for_function('t.trip?.s===1')
        assert list(host.pilot.trips.values())[0]['d']=='2'
        p.click('#cancel');p.get_by_text('Confirm cancellation',exact=True).click();p.wait_for_function('!t.trip')
        admin.get_by_text('Revoke',exact=True).click();admin.get_by_text('Revoke',exact=True).wait_for(state='hidden')
        p.click('#pastDrivers');contains(p,'#body','Offline')
        p.fill('input[type=search]','Rico')
        p.get_by_text('Set as preferred').first.click()
        contains(p,'#body','♥ Rico')
        p.get_by_text('Preview this driver').click()
        contains(p,'#driverInfo','Over 5 km')
        contains(p,'#rdBook','Request Rico')
        assert not p.is_visible('#rdPhoto')
        p.click('#rdBook');p.wait_for_function('t.trip?.s===1')
        driver=page('driver','3')
        driver.get_by_text('Propose extra pickup fee').click()
        driver.wait_for_function('t.trip?.extra===30')
        refresh(p);contains(p,'#selectionActions','Approve total')
        p.wait_for_timeout(220);capture(p,'pending')
        assert p.evaluate('t.trip.s===1 && t.trip.fare===100')
        p.get_by_text('Approve total',exact=False).click()
        p.wait_for_function('t.trip.s===2 && t.trip.fare===130')
        refresh(driver)
        for stage in [3,4,5]:
            driver.click('#go');driver.wait_for_function('t.trip.s==='+str(stage))
        refresh(p);p.click('#go');p.wait_for_function('!!t.trip.offered')
        refresh(driver);driver.click('#go');driver.wait_for_function('!t.trip')
        refresh(p);p.wait_for_function('!t.trip')
        p.click('#sheet[data-page=complete] #close')
        p.get_by_text('Rate completed ride',exact=False).click()
        p.get_by_text('5/5',exact=False).click()
        p.wait_for_function('t.history[0].stars===5')
        assert p.evaluate('t.history[0].fare===130')
        assert not errors,errors
        print(name,'PASS · photo upload, admin, previews, direct request, preference, fee, trip, settlement, rating')
    except Exception:
        print('Page errors:',errors)
        for pg in ctx.pages:print(pg.url,pg.locator('body').inner_text()[-420:])
        raise
    finally:
        browser.close();host.shutdown();host.server_close()
with sync_playwright() as pw:
    for name in sys.argv[1:] or ['chromium','webkit']:exercise(getattr(pw,name),name)
