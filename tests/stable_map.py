"""Version 32 projection tests. No accounts, external tiles or GPS permissions."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os

ROOT = Path(__file__).resolve().parents[1]

def check(engine, executable=None):
    browser = engine.launch(**({'executable_path': executable} if executable else {}))
    for role in ('passenger','driver'):
        for width,height in [(390,844),(360,800),(844,390)]:
            page = browser.new_page(viewport={'width':width,'height':height},has_touch=True)
            errors=[]
            page.on('pageerror',lambda error: errors.append(str(error)))
            page.route('**/*',lambda r:r.abort())
            page.set_content(f'<html data-role="{role}"><style>body{{margin:0}}#map{{width:100vw;height:100vh;position:relative}}</style><div id="map"></div></html>')
            page.add_style_tag(path=ROOT/'web/leaf.css')
            for name in ['leaf.js','coverage.js']:
                page.add_script_tag(path=ROOT/'web'/name)
            for name in ['vector-map.js','streets.js']:
                page.add_script_tag(path=ROOT/'maps/stable/v32'/role/name)
            page.evaluate("""() => {
              function check(ok,message){if(!ok)throw Error(message)}
              const center=[6.95196,126.21626],mask=matiMapMask()
              const map=L.map('map',{zoomAnimation:false,zoomSnap:.25,maxZoom:19,minZoom:5,
                 maxBounds:L.latLngBounds(mask.slice(1).flat()).pad(.025)})
              map.createPane('matiBoundary')
              mwCityView(map,mask)
              map.setView(center,16)
              const host=document.createElement('div')
              host.style.cssText='position:absolute;inset:-20%'
              map.getContainer().append(host)
              const camera=Object.assign(new L.Evented(),{getContainer:()=>host,getSource:()=>null})
              const point=[center[1]+.00135,center[0]]
              const marker=L.marker(center,{icon:L.divIcon({className:'test-marker',iconSize:[18,18]})}).addTo(map)
              mwFitNames(camera,map,[{properties:{name:'Test POI'},geometry:{coordinates:point}}],[])
              const inspect=()=>{
                const p=map.latLngToContainerPoint(center),r=marker.getElement().getBoundingClientRect()
                check(Math.hypot(p.x-r.x-r.width/2,p.y-r.y-r.height/2)<1,'GPS anchor drift')
                const label=document.querySelector('.mw-whole-names span')
                check(label?.offsetWidth,'Missing label '+JSON.stringify([map.getZoom(),matiArea.contains([point[1],point[0]]),map.getSize(),map.latLngToContainerPoint([point[1],point[0]])]))
                const t=label.getBoundingClientRect(),q=map.latLngToContainerPoint([point[1],point[0]])
                check(Math.hypot(t.x+t.width/2-q.x,t.y+t.height/2+15-q.y)<1,'POI drift')
                check(t.left>=0&&t.top>=0&&t.right<=innerWidth&&t.bottom<=innerHeight,'Clipping')
              }
              for(const z of [16,16.5,15.75,17]){
                map.setView(center,z,{animate:false});inspect()
                map.panBy([14,17],{animate:false});inspect()
              }
              map.setZoom(3,{animate:false})
              check(map.getBounds().contains(L.latLngBounds(mask.slice(1).flat())),'City clipped')
              map.setView(center,16,{animate:false});inspect()
              camera.fire('remove')
              check(!document.querySelector('.mw-whole-names'),'Stale label layer')
              map.remove()
            }""")
            assert not errors, errors
            print(engine.name,role,width,height,'v32 PASS')
            page.close()
    browser.close()

if __name__=='__main__':
    with sync_playwright() as p:
        check(p.chromium,os.getenv('MW_TEST_CHROMIUM'))
        if not os.getenv('MW_TEST_CHROMIUM'):
            check(p.webkit)
