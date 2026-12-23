"""Exercise the production worker and notification click targets with a synthetic
Chromium push event. No Google/Apple transport or physical phone is involved."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright
from pathlib import Path
import os, json, time

root = Path(__file__).resolve().parents[1] / 'out/pages'
ticket = 'a' * 48
proof = 'b' * 64
seen = set()
item = dict(kind='offer', target='ride1',role='driver',event='synthetic.offer.1',
            expires=int(time.time()*1000)+90000,created=int(time.time()*1000),
            title='New ride request', body='Mati Baywalk → City Hall · ₱85', seen=0)

class Fixture(BaseHTTPRequestHandler):
    def send(self, data, mime='application/json', status=200):
        self.send_response(status)
        self.send_header('Content-Type',mime)
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        if self.path=='/alert-worker.js' and os.getenv('MW_CAPTURE_DISPLAY')=='1':
            # The headless shell denies OS notifications. Capture the arguments
            # at that last boundary without replacing the worker or network.
            capture=b'''self.registration.showNotification=async(title,options)=>{
             const c=await caches.open("synthetic-display")
             await c.put("/shown",new Response(JSON.stringify([title,options.data.url,options.actions.length])))
            };'''
            return self.send(capture+(root/'alert-worker.js').read_bytes(),'application/javascript')
        if self.path=='/alerts.js':
            return self.send((root/self.path[1:]).read_bytes(),'application/javascript')
        self.send(b'<meta charset="utf-8"><script src="/alerts.js"></script><span id="anchor"></span>','text/html')
    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if body['op']=='resolveTicket':
            if body.get('secret')!=proof or body.get('ticket') in seen:
                return self.send(b'{}',status=410)
            seen.add(body['ticket'])
            return self.send(json.dumps(item).encode())
        if body['op']=='alertRead':
            item['seen']=1
            return self.send(b'{}')
        assert body['op']=='alerts'
        return self.send(json.dumps({'items':[item]}).encode())

http=ThreadingHTTPServer(('127.0.0.1',0),Fixture)
Thread(target=http.serve_forever,daemon=True).start()
origin='http://127.0.0.1:'+str(http.server_port)
try:
    with sync_playwright() as pw:
        context=pw.chromium.launch_persistent_context('',executable_path=os.getenv('MW_CHROME') or None,headless=True)
        context.grant_permissions(['notifications'],origin=origin)
        context.on("console",lambda msg: print(msg.text[:200]))
        observer=context.new_page()
        cdp=context.new_cdp_session(observer)
        registrations=[]
        cdp.on('ServiceWorker.workerRegistrationUpdated',lambda msg:registrations.extend(msg['registrations']))
        cdp.send('ServiceWorker.enable')
        page=context.new_page()
        page.goto(origin)
        page.evaluate("""async proof=>{
          await navigator.serviceWorker.register('/alert-worker.js')
          await navigator.serviceWorker.ready
          await (await caches.open('mw-device-v1')).put('/.mw-device',new Response(proof))
        }""",proof)
        if os.getenv('MW_CAPTURE_DISPLAY')!='1':
            assert page.evaluate("Notification.permission")== 'granted','Requires a notifications-capable Chromium build'
        page.close()
        observer.wait_for_timeout(200)
        reg=next(r for r in registrations if r['scopeURL']==origin+'/')
        for i in range(2):
            cdp.send('ServiceWorker.deliverPushMessage',dict(origin=origin,registrationId=reg['registrationId'],data=json.dumps({'ticket':ticket})))
            observer.wait_for_timeout(500)
        assert seen=={ticket}
        page=context.new_page()
        page.goto(origin)
        notifications=page.evaluate('''async()=> (await (await navigator.serviceWorker.ready).getNotifications()).map(n=>[n.title,n.data.url,n.actions.length])''')
        if os.getenv('MW_CAPTURE_DISPLAY')=='1':
            notifications=[page.evaluate("async()=>await (await (await caches.open('synthetic-display')).match('/shown')).json()")]
            print('Captured showNotification arguments only. OS display untested.')
        assert notifications==[['New ride request','/driver/#alert=synthetic.offer.1',2]], notifications
        page.goto(origin+notifications[0][1])
        page.evaluate("""mwAlerts.mount('driver','fixture',document.querySelector('#anchor'),a=>window.opened=a.target)""")
        page.wait_for_function("()=>window.opened==='ride1'",timeout=4000)
        assert item['seen']==1
        page.locator('.mw-bell').click()
        page.get_by_text('New ride request',exact=True).wait_for(timeout=3000)
        print('PASS Chromium closed-page synthetic push, duplicate suppression, link, read and inbox')
        context.close()
finally:
    http.shutdown()
