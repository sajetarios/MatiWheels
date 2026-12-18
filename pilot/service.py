"""Isolated, single-process pilot for the v0.14 clients. No network calls to the hosted service."""
import base64, hmac, json, math, os, secrets, time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from mimetypes import guess_type

WEB = Path(__file__).resolve().parents[1] / 'web'
POINTS = [(6.95012,126.21707),(6.9568,126.20755),(6.95196,126.21626),
          (6.95744,126.20773),(6.92443,126.28302),(6.93227,126.25522)]
XY = [(40,67),(20,36),(37,49),(13,22),(90,76),(68,40)]
def now(): return int(time.time()*1000)
def uid(): return secrets.token_hex(12)
def require(ok, msg='Offer changed. Please refresh.'):
    if not ok: raise ValueError(msg)
def distance(a,b): return math.hypot((a[0]-b[0])*111,(a[1]-b[1])*110.4)
def price(q):
    a,b,v,n = [q[k] for k in ('a','b','v','n')]
    require(all(type(x) is int for x in [a,b,v,n]) and 0<=a<6 and 0<=b<6 and 0<=v<3 and 1<=n<=[4,1,2][v])
    pin=q.get('pin')
    if pin is not None:
        require(isinstance(pin,list) and len(pin)==2 and 6.9<=pin[0]<=6.99 and 126.17<=pin[1]<=126.31)
        km=distance(pin,POINTS[b])*1.25
    else:
        require(a!=b,'Choose different stops.')
        km=math.dist(XY[a],XY[b])/12
    return 5*math.floor(.5+([55,26,23][v]+km*[14,9,7][v]+(n-1)*5)/5), math.ceil(3+km*[2.6,2.8,3.2][v])

class Pilot:
    def __init__(self):
        self.sessions={}
        self.users={}
        self.trips={}
        for i,(name,model,color,zone,stars) in enumerate([
                ('Mika','Vios','Silver',0,[5,5,5,5,4]),('Noel','City','Blue',2,[4,4]),
                ('Rico','Mirage','White',4,[]),('Ana','Brio','Red',1,[])]):
            d=self.users[str(i+1)]=dict(role='driver',name=name,vehicle=0,ref=uid(),approved=1,
                history=[],balance=50000,currentRate=10,zone=zone,online=i!=3,seen=now(),stars=stars,
                check=dict(state='approved',expires=now()+86400000,revision=1,
                           vehicle=dict(color=color,model=model,seats=4,year=2024,number='TEST-'+str(i+1))))
        for p in ['0','5']:
            self.users[p]=dict(role='passenger',approved=1,name='Alex' if p=='0' else 'Sam',history=[],links={},preferred=[])
        for d in ['3','4']:
            self.users['0']['links'][d]=uid()
            self.users['0']['history'].append(dict(s=6,id=uid(),a=0,b=1,fare=100,method='Cash',updated=now(),ref='SAMPLE-'+d,driverId=d))
    def expire(self):
        for k,u in self.users.items():
            if u.get('ad',{}).get('state')=='active' and u['ad']['ends']<=now():u.pop('ad')
            if u.get('online') and now()-u['seen']>90000:u['online']=False
        for t in list(self.trips.values()):
            if t['s']==1 and (now()>t['expires'] or not self.users[t['d']]['online']):self.close(t,7)
    def admin(self,q):
        self.expire()
        op=q['op']
        if op!='list':
            d=self.users[q['id']]
            ad=d.get('ad',{})
            require(ad.get('id') and ad['id']==q['placement'])
            if op=='approve':
                require(ad['state']=='pending' and d['approved'] and d['balance']>=2500 and 'trip' not in d)
                d['balance']-=2500
                ad.update(state='active',ends=now()+86400000)
            elif op=='reject' and ad['state']=='pending' or op=='revoke' and ad['state']=='active':
                d.pop('ad')
            else:raise ValueError('Invalid placement action.')
        return {'drivers':[dict(id=k,name=d['name'],balance=d['balance'],ad=d.get('ad'),online=d['online'])
                for k,d in self.users.items() if d['role']=='driver']}
    def close(self,t,stage):
        p,d=self.users[t['p']],self.users[t['d']]
        if stage==6:
            d['balance']-=t['fare']*t['rate']
            p['links'].setdefault(t['d'],uid())
        for u in (p,d):
            u.pop('trip',None)
            u['history'].insert(0,dict(id=t['id'],ref=t['id'][:8],s=stage,a=t['a'],b=t['b'],
                method=t['method'],custom=bool(t.get('pin')),fare=t['fare'],extra=t.get('extra',0) if stage==6 else 0,
                rate=t['rate'],updated=now(),driverId=t['d']))
        del self.trips[t['id']]
    def state(self,u):
        out={k:v for k,v in u.items() if k in ('role','name','vehicle','check','approved','balance','currentRate','online','photoTag','ad')}
        out['history']=[{k:v for k,v in row.items() if k!='driverId'} for row in u['history'][:10]]
        if 'trip' in u:
            t=self.trips[u['trip']]
            driver=u['role']=='driver'
            public={k:v for k,v in t.items() if k not in ('p','d','expires','pin')}
            d=self.users[t['d']]
            if not driver or t['s']>1:public.update(a=t['a'],pin=t.get('pin'))
            else:public.pop('a',None)
            if t['s']>1 or not driver:public['partner']=self.users[t['p'] if driver else t['d']]['name']
            if t['s']==1:
                public['canQuote']=driver and t['direct'] and t['km']>5 and not t.get('extra')
                if not driver:public['pendingCar']={k:v for k,v in d['check']['vehicle'].items() if k!='number'}
            else:public['vehicleCard']=dict(**d['check']['vehicle'],photoTag=d.get('photoTag'))
            out['trip']=public
        return out
    def options(self,u,q):
        fare,_=price(q)
        choices=[]
        for k,d in self.users.items():
            if d['role']!='driver' or not d['online'] or not d['approved'] or 'trip' in d:continue
            vehicle=d['check']['vehicle']
            if d['vehicle']!=q['v'] or vehicle['seats']<q['n'] or d['balance']<fare*10:continue
            km=distance(q.get('pin') or POINTS[q['a']],d.get('pin') or POINTS[d['zone']])
            if km>5 and (k not in u['links'] or q.get('target')!=d['ref']):continue
            votes=len(d['stars']);rating=round(sum(d['stars'])/votes,2) if votes else 0
            paid=d.get('ad',{}).get('state')=='active'
            badge='Sponsored' if paid else 'Top rated' if votes>=3 and rating>=4.8 else ''
            card=dict(ref=d['ref'],driver=d['name'],v=d['vehicle'],model=vehicle['model'],year=vehicle['year'],
                      seats=vehicle['seats'],color=vehicle['color'],rating=rating,votes=votes,badge=badge,
                      sponsored=paid,previous=k in u['links'],preferred=k in u['preferred'],far=km>5,tag=d.get('photoTag'))
            choices.append(((-int(paid),-int(bool(badge)),-rating,km),k,card))
        return sorted(choices)
    def action(self,k,q):
        self.expire()
        u=self.users[k];driver=u['role']=='driver';op=q['op']
        require(q.get('role')==u['role'],'Incorrect role.')
        if driver and op=='get':u['seen']=now()
        if op in ['get','logout']:return self.state(u)
        if driver and op in ['online','offline']:
            require('trip' not in u)
            if op=='online':
                require(type(q['zone']) is int and 0<=q['zone']<6)
                if q.get('pin') is not None:price(dict(a=0,b=1,v=0,n=1,pin=q['pin']))
                u.update(online=True,seen=now(),zone=q['zone'],pin=q.get('pin'))
            else:u.update(online=False,pin=None)
        elif driver and op=='vehiclePhoto':
            require(not u['online'] and 'trip' not in u and q['revision']==u['check']['revision'])
            if q.get('remove'):
                u.pop('jpeg',None);u.pop('photoTag',None)
            else:
                require(q.get('share') is True and len(q['jpeg'])<=87500 and base64.b64decode(q['jpeg'],validate=True).startswith(b'\xff\xd8'))
                u.update(jpeg=q['jpeg'],photoTag=uid())
            return {}
        elif driver and op=='ownPhoto':return {'jpeg':u.get('jpeg')}
        elif driver and op=='promote':
            require('ad' not in u and q.get('amount')==25 and u['balance']>=2500)
            u['ad']=dict(id=uid(),state='pending')
        elif driver and op=='withdrawAd':
            require(u.get('ad',{}).get('state')=='pending');u.pop('ad')
        elif not driver and op=='previous':
            rows=[]
            for j,link in u['links'].items():
                d=self.users[j];v=d['check']['vehicle']
                rows.append(dict(driver=d['name'],ref=d['ref'],link=link,preferred=j in u['preferred'],color=v['color'],model=v['model'],
                  v=d['vehicle'],status='Busy' if 'trip' in d else 'Online' if d['online'] else 'Offline'))
            return {'drivers':rows}
        elif not driver and op=='prefer':
            j=next((j for j,link in u['links'].items() if link==q['id']),None)
            require(j and type(q['on']) is bool)
            u['preferred']=[d for d in u['preferred'] if d!=j]+([j] if q['on'] else [])
        elif not driver and op=='reviewRide':
            row=next((r for r in u['history'] if r['id']==q['id'] and r['s']==6 and not r.get('stars')),None)
            require(row and type(q['stars']) is int and 1<=q['stars']<=5)
            row['stars']=q['stars'];self.users[row['driverId']]['stars'].append(q['stars'])
        elif not driver and op in ['preview','request']:
            require('trip' not in u)
            choices=self.options(u,q);target=q.get('target')
            pick=next((r for r in choices if target is None or r[2]['ref']==target),None)
            if op=='preview':
                card=dict(pick[2]) if pick else None
                if card and card['tag'] and card['tag']!=q.get('known'):card['jpeg']=self.users[pick[1]]['jpeg']
                return {'available':card,'choices':[c[2] for c in choices]}
            require(pick and q['method'] in ('Cash','GCash','Maya'),'Driver unavailable. Select again.')
            fare,minutes=price(q);tid=uid();d=self.users[pick[1]]
            self.trips[tid]=dict(id=tid,p=k,d=pick[1],direct=bool(target),s=1,a=q['a'],b=q['b'],v=q['v'],n=q['n'],
             pin=q.get('pin'),custom=bool(q.get('pin')),fare=fare,minutes=minutes,method=q['method'],rate=10,km=pick[0][-1],expires=now()+600000)
            u['trip']=d['trip']=tid
        else:
            require('trip' in u and u['trip']==q.get('id'))
            t=self.trips[u['trip']];stage=t['s'];amount=q.get('amount');d=self.users[t['d']]
            if op=='tripPhoto' and not driver and stage>=2:return {'jpeg':d.get('jpeg')}
            if op=='proposePickup' and driver:
                require(stage==1 and t['direct'] and t['km']>5 and not t.get('extra'))
                require(type(amount) is int and 1<=amount<=100 and d['balance']>=(t['fare']+amount)*t['rate'])
                t['extra']=amount
            elif op=='approvePickup' and not driver:
                require(stage==1 and t.get('extra') and type(amount) is int and amount==t['extra'])
                t.update(fare=t['fare']+amount,s=2)
            elif op=='accept' and driver and stage==1 and not t.get('extra'):t['s']=2
            elif op=='advance' and driver and 2<=stage<=4 and q['s']==stage:t['s']+=1
            elif (op=='cancel' and stage<=3 and (not driver or stage>=2)) or (op=='skip' and stage==1 and driver):self.close(t,7)
            elif op=='offerPayment' and not driver and stage==5 and not t.get('offered'):t['offered']=now()
            elif op=='confirmPayment' and driver and stage==5 and t.get('offered'):self.close(t,6)
            else:raise ValueError('Action unavailable.')
        return self.state(u)

def server(port=8765, admin=None):
    pilot=Pilot()
    secret=admin or secrets.token_urlsafe(24)
    passcode=secrets.token_urlsafe(18)
    class Handler(BaseHTTPRequestHandler):
        def send(self,status,payload,content='application/json'):
            if isinstance(payload,dict):payload=json.dumps(payload).encode()
            self.send_response(status)
            for k,v in {'Content-Type':content,'Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff',
                        'Content-Length':str(len(payload))}.items():self.send_header(k,v)
            self.end_headers();self.wfile.write(payload)
        def do_GET(self):
            path=urlsplit(self.path).path
            if path=='/admin/':file=Path(__file__).with_name('admin.html')
            else:
                file=(WEB/path.lstrip('/')).resolve()
                if file.is_dir():file=file/'index.html'
                if WEB not in file.parents or not file.is_file():return self.send(404,{})
            self.send(200,file.read_bytes(),guess_type(file.name)[0] or 'application/octet-stream')
        def do_POST(self):
            try:
                size=int(self.headers['Content-Length'])
                require(0<size<=100000 and self.headers.get_content_type()=='application/json')
                q=json.loads(self.rfile.read(size));require(isinstance(q,dict))
                bearer=self.headers.get('Authorization','').removeprefix('Bearer ')
                if self.path=='/admin/placements':
                    if not hmac.compare_digest(bearer,secret):return self.send(403,{'error':'Check the local admin key.'})
                    result=pilot.admin(q)
                else:
                    require(self.path in ['/api/pilot','/api/pilot/photo'])
                    if q['op']=='signin':
                        k=str(int(q['phone'][-1]))
                        require(q['phone']=='0900000000'+k and pilot.users[k]['role']==q.get('role') and hmac.compare_digest(q['password'],passcode),'Use local test credentials.')
                        token=secrets.token_hex(32);pilot.sessions[token]=k;result={'token':token}
                    else:
                        if bearer not in pilot.sessions:return self.send(401,{'error':'Sign in to the local test account.'})
                        result=pilot.action(pilot.sessions[bearer],q)
                        if q['op']=='logout':pilot.sessions.pop(bearer)
                self.send(200,result)
            except (ValueError,TypeError,KeyError,IndexError,AttributeError,OverflowError) as e:
                self.send(409,{'error':str(e) if type(e)==ValueError else 'Check selection.'})
    # Serial request handling makes each state transition atomic in this sandbox.
    host=HTTPServer(('127.0.0.1',port),Handler)
    host.pilot=pilot
    host.admin_key=secret
    host.test_password=passcode
    return host

if __name__=='__main__':
    http=server()
    print('Local test accounts only. Open http://127.0.0.1:8765/admin/ · Admin key',http.admin_key,flush=True)
    print('Fictional rider/driver accounts only · Session password',http.test_password,flush=True)
    http.serve_forever()
