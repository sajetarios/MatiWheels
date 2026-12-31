import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {attachDaylightPalette,installMapDaylight} from '../cloud/map-v2-daylight.mjs';
import {checkedRelease} from '../maps/stable/check.mjs';
import {protectMap} from '../maps/stable/guard.mjs';
const css=readFileSync(new URL('../web/map-daylight.css',import.meta.url),'utf8');
const origin='https://app.matiwheels.com';
const paths={
  passenger:['/mw-map-hotfix-f6de26b/coast7/static/35121c5fe406f6027d9688fc/streets.js?passengerDark=18&matiView=32','/mw-map-hotfix-f6de26b/night-7/static/a2a907edba385733bc113acf/vector-map.js?passengerDark=18&city=1&matiView=32'],
  driver:['/mw-map-hotfix-f6de26b/night-driver-10/static/35121c5fe406f6027d9688fc/streets.js?driverCamera=11&matiView=32','/mw-map-hotfix-f6de26b/night-driver-10/static/a2a907edba385733bc113acf/vector-map.js?driverContext=16&city=1&matiView=32']
};
const options={headers:{'content-type':'text/html'}};
const html=role=>'<html><body><div id="mapStage"></div>'+paths[role].map(p=>'<script src="'+p+'"></script>').join('')+'</body></html>';
test('patch only the exact pinned page asset URLs, retain old clients and never change APIs',async()=>{
  const next=async request=>{
    const u=new URL(request.url);
    if(u.pathname==='/api/app')return new Response('unchanged');
    if(u.pathname==='/driver/')return new Response(html('driver').replace('</body>',''),options);
    if(u.pathname==='/')return new Response(html('passenger'),options);
    return new Response('unmatched bytes',{headers:{'content-type':'application/javascript'}});
  };
  const handle=installMapDaylight(next,attachDaylightPalette.toString(),css);
  for(const role of ['driver','passenger']){
    const res=await handle(new Request(origin+(role==='driver'?'/driver/':'/')));
    const body=await res.text();
    assert.equal(res.headers.get('x-mw-map-appearance'),'33');
    assert.match(body,/mw-daylight-33/);
    for(const p of paths[role]){
      assert.ok(body.includes(p+'&appearance=33'));
      assert.equal(await (await handle(new Request(origin+p))).text(),'unmatched bytes');
      // An unknown checksum must fail closed, not install a partial map.
      const changed=await handle(new Request(origin+p+'&appearance=33'));
      assert.equal(changed.headers.get('x-mw-map-appearance'),null);
      assert.equal(await changed.text(),'unmatched bytes');
    }
  }
  assert.equal(await (await handle(new Request(origin+'/api/app',{method:'POST',body:'{}'}))).text(),'unchanged');
  assert.equal(await (await handle(new Request('https://other.example/'))).text(),html('passenger'));
});
test('day coastal tiles preserve geometry and reverse the known palette only',async()=>{
  const geometry='<svg><path d="M0 0 L1 1" fill="#101b29" stroke="#92a5b8"/><text stroke="#0a1622">Mati</text></svg>';
  const handle=installMapDaylight(async()=>new Response(geometry,{headers:{'content-type':'image/svg+xml'}}),attachDaylightPalette.toString(),css);
  const url=origin+'/mw-map-hotfix-f6de26b/coast7/tiles/10/1/1.svg';
  const res=await handle(new Request(url+'?mwMapAppearance=day'));
  assert.equal(await res.text(),'<svg><path d="M0 0 L1 1" fill="#f4f3ee" stroke="#32445b"/><text stroke="#ffffff">Mati</text></svg>');
  assert.equal(await (await handle(new Request(url))).text(),geometry);
});
test('live theme switching changes only basemap paint, restores night, and disconnects on removal',()=>{
  const layers=[
    {id:'land',type:'background',paint:{'background-color':'#101b29'}},
    {id:'water',type:'fill','source-layer':'water',paint:{'fill-color':'#00303c'}},
    {id:'road',type:'line','source-layer':'transportation',paint:{'line-color':'#92a5b8'}},
    {id:'place',type:'symbol','source-layer':'place',layout:{'text-field':['get','name']},paint:{'text-color':'#fff'}},
    {id:'mw-exterior',type:'fill',paint:{'fill-color':'#102431','fill-outline-color':'#6ea199'}},
    {id:'mw-city-mask',type:'line',paint:{'line-opacity':0.45}},
    {id:'mw-line',type:'line',paint:{'line-color':['get','color']}},
    {id:'mw-traffic-flow',type:'raster',paint:{'raster-opacity':.8}}
  ];
  const original=structuredClone(layers), stage={dataset:{}}, host={dataset:{}};
  const root={dataset:{appearance:'light'}};
  let update, disconnected=false;
  const prevDocument=globalThis.document,prevObserver=globalThis.MutationObserver;
  globalThis.document={documentElement:root};
  globalThis.MutationObserver=class {constructor(fn){update=fn}observe(){}disconnect(){disconnected=true}};
  try {
    const map={getStyle:()=>({layers}),getLayer:id=>layers.find(l=>l.id===id),setPaintProperty(id,k,v){
      const paint=this.getLayer(id).paint;
      if(v===null)delete paint[k];else paint[k]=v;
    }};
    const close=attachDaylightPalette(map,stage,host,true);
    assert.equal(host.dataset.mwPalette,'day');
    assert.equal(layers[0].paint['background-color'],'#f4f3ee');
    assert.equal(layers[1].paint['fill-color'],'#c9e0ea');
    assert.equal(map.getLayer('mw-exterior').paint['fill-outline-color'],'rgba(0,0,0,0)');
    assert.equal(map.getLayer('mw-city-mask').paint['line-opacity'],0);
    assert.match(css,/fill:#c9e0ea!important;stroke:none!important/);
    assert.deepEqual(layers.slice(-2),original.slice(-2));
    stage.dataset.navTheme='night';update();
    assert.equal(host.dataset.mwPalette,'night');
    assert.deepEqual(layers,original);
    stage.dataset.navTheme='day';update();
    assert.equal(host.dataset.mwPalette,'day');close();assert.ok(disconnected);
  } finally {globalThis.document=prevDocument;globalThis.MutationObserver=prevObserver}
});
test('daylight and map guard compose over all four immutable production v32 scripts',async()=>{
 const pinned=checkedRelease();
 // A release workspace may additionally supply a fresh private live fixture;
 // it must match the immutable manifest before it can be used.
 if(process.env.MW_V32_PINNED_MAP_FIXTURE){
   const fixture=JSON.parse(readFileSync(process.env.MW_V32_PINNED_MAP_FIXTURE,'utf8'));
   for(const [role,entries] of Object.entries(pinned))
     for(const [name,file] of Object.entries(entries)){
       assert.equal(fixture[role][name].url,file.url);
       assert.equal(fixture[role][name].body,file.body);
     }
 }
 const next=async request=>{
   const url=new URL(request.url);
   if(url.pathname==='/api/app')return new Response('unchanged');
   const role=url.pathname==='/driver/'?'driver':'passenger';
   return new Response(html(role),options);
 };
 const handle=installMapDaylight(protectMap(next,pinned),attachDaylightPalette.toString(),css);
 for(const [role,entries] of Object.entries(pinned)){
   const page=await handle(new Request(origin+(role==='driver'?'/driver/':'/')));
   assert.equal(page.headers.get('x-mw-map-appearance'),'33');
   const markup=await page.text();
   for(const [name,file] of Object.entries(entries)){
     assert.equal(markup.split(file.url+'&appearance=33').length,2);
     const response=await handle(new Request(origin+file.url+'&appearance=33'));
     assert.equal(response.headers.get('x-mw-map-appearance'),'33',role+' '+name);
     assert.equal(response.headers.get('x-mw-map-guard'),'pinned-32');
     const body=await response.text();new Script(body);
     assert.notEqual(body,file.body);
     const original=await handle(new Request(origin+file.url));
     assert.equal(original.headers.get('x-mw-map-guard'),'pinned-32');
     assert.equal(original.headers.get('x-mw-map-appearance'),null);
     assert.equal(await original.text(),file.body);
   }
 }
 assert.equal(await (await handle(new Request(origin+'/api/app',{method:'POST',body:'{}'}))).text(),'unchanged');
});
