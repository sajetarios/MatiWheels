"""A second pass through passenger edge cases with independent API state changes."""
from pathlib import Path
import os,sys,threading
from playwright.sync_api import sync_playwright
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'pilot'))
from service import server

def exercise(engine,name):
    host=server(0)
    threading.Thread(target=host.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{host.server_port}'
    opts={'executable_path':os.environ['MW_CHROME']} if name=='chromium' and 'MW_CHROME' in os.environ else {}
    browser=engine.launch(**opts)
    ctx=browser.new_context(viewport={'width':320,'height':640},has_touch=True,is_mobile=True)
    ctx.route('https://tile.openstreetmap.org/**',lambda r:r.abort())
    pg=ctx.new_page()
    errs=[]
    pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.set_default_timeout(6000)
    def wait(expr):pg.wait_for_function(expr)
    def refresh():pg.evaluate('async()=>{await call("get")}')
    pilot=host.pilot
    try:
        assert ctx.request.post(base+'/admin/placements',data={'op':'list'}).status==403
        for role in ['driver','passenger']:
            manifest=ctx.request.get(base+'/'+role+'/manifest.webmanifest').json()
            assert manifest['start_url']==manifest['scope']=='/'+role+'/' and manifest['display']=='standalone'
            for icon in manifest['icons']:assert ctx.request.get(base+icon['src']).ok
        pg.goto(base+'/passenger/?login=1');pg.fill('#mobile','09000000000')
        pg.fill('#pass',host.test_password);pg.click('#enter')
        wait("document.querySelector('#carName')?.textContent==='Vios'")
        pg.click('#saveRoute');pg.click('#dock button:nth-child(3)')
        pg.get_by_text('Remove route').wait_for();pg.click('#close')
        pg.select_option('#n','3');pg.click('#go');pg.click('#go');pg.click('#go')
        wait("confirmedCar?.driver==='Mika'")
        pg.click('#rdNext');pg.get_by_text('Not enough seats.',exact=False).wait_for()
        assert pg.locator('#rdBook').is_disabled()
        pg.click('#rdBack');pg.select_option('#n','1');pg.click('#go')
        wait("confirmedCar?.driver==='Mika'")
        pilot.users['1']['online']=False
        pg.once('dialog',lambda d:d.accept());pg.click('#rdBook')
        pg.locator('#alert').filter(has_text='unavailable').wait_for()
        assert not pilot.trips
        pg.click('#pastDrivers');pg.get_by_text('Preview this driver').click()
        wait("confirmedCar?.driver==='Rico'")
        pg.once('dialog',lambda d:d.accept());pg.click('#rdBook');wait('t.trip?.s===1')
        trip=next(iter(pilot.trips.values()))
        pilot.action('3',dict(op='proposePickup',amount=20,id=trip['id'],role='driver'))
        refresh();wait('t.trip?.extra===20')
        pg.once('dialog',lambda d:d.dismiss())
        pg.get_by_text('Approve total',exact=False).click()
        assert trip['s']==1 and trip['fare']==100
        pg.click('#cancel');pg.get_by_text('Confirm cancellation',exact=True).click()
        wait('!t.trip')
        assert pilot.users['0']['history'][0]['extra']==0 and not pilot.trips
        assert not errs,errs
        print(name,'PASS · admin access, iOS assets, saved route, capacity, unavailable driver, approval back-out and decline')
    finally:
        browser.close();host.shutdown();host.server_close()
with sync_playwright() as pw:
    for name in sys.argv[1:] or ['chromium','webkit']:exercise(getattr(pw,name),name)
