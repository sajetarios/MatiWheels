// Public, numeric projection of the effective booking rules. No user input in SQL.
// Mirrors cloud/tariff.js activeTariff, pilotPolicy and cloud/worker.js groupPercent.
const sql = `
WITH eligible AS (
 SELECT seq, detail,
    CASE WHEN action='groupDiscount' THEN 3 ELSE json_extract(detail,'$.vehicle') END AS kind,
    CASE WHEN action='groupDiscount' THEN 0 ELSE json_extract(detail,'$.effectiveAt') END AS effective
 FROM audit
 WHERE action IN ('tariffApprove','groupDiscount')
), ranked AS (
 SELECT *, row_number() OVER (PARTITION BY kind ORDER BY effective DESC,seq DESC) AS pos
 FROM eligible WHERE effective<=? AND kind IN (0,1,2,3)
)
SELECT kind,
 CASE WHEN json_extract(detail,'$.model')='road' THEN 1 ELSE 0 END AS road,
 json_extract(detail,'$.baseCents') AS baseCents,
 json_extract(detail,'$.includedMeters') AS includedMeters,
 json_extract(detail,'$.perKmCents') AS perKmCents,
 json_extract(detail,'$.thresholdMeters') AS thresholdMeters,
 json_extract(detail,'$.laterKmCents') AS laterKmCents,
 json_extract(detail,'$.minuteCents') AS minuteCents,
 json_extract(detail,'$.fuelCents') AS fuelCents,
 json_extract(detail,'$.percent') AS percent
FROM ranked WHERE pos=1`;

function number(v,min,max) {
 if(!Number.isSafeInteger(v)||v<min||v>max) throw Error('Invalid rate');
 return v;
}
function roadRate(row) {
 if(!row?.road)return null;
 const includedMeters=number(row.includedMeters,0,199999);
 return {model:'road',vehicle:number(row.kind,0,1),baseCents:number(row.baseCents,1,100000),
   includedMeters, perKmCents:number(row.perKmCents,1,100000),
   thresholdMeters:number(row.thresholdMeters,includedMeters+1,200000),
   laterKmCents:number(row.laterKmCents,1,100000),minuteCents:number(row.minuteCents,0,100000)};
}
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export default {
 async fetch(request,env,ctx) {
  const url=new URL(request.url);
  if(url.pathname==='/admin'||url.pathname.startsWith('/admin/'))return serveOwner(request,url);
  if(url.pathname==='/api/rental-directory'){
   if(request.method!=='GET')return new Response(null,{status:405,headers});
   try{
    const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    if(url.searchParams.has('photo')){
      const car=url.searchParams.get('photo'),slot=url.searchParams.get('slot');
      if(!/^[a-f0-9]{32}$/.test(car)||!/^[0-2]$/.test(slot))return new Response(null,{status:400,headers});
      const result=await env.FARE_SOURCE.prepare(`SELECT json_extract(x.photos,?1) jpeg
        FROM rental_catalog x JOIN rental_cars c ON c.id=x.car JOIN rental_hosts h ON h.owner=c.owner
        JOIN accounts a ON a.id=h.owner WHERE c.id=?2 AND h.state='approved' AND c.published=1
        AND coalesce(json_extract(a.profile,'$.disabled'),0)=0 AND json_extract(c.windows,'$[#-1][1]')>=?3`)
        .bind('$['+slot+']',car,today).all();
      const jpeg=result.results[0]?.jpeg;
      if(!jpeg)return new Response(null,{status:404,headers});
      return new Response(Uint8Array.from(atob(jpeg),x=>x.charCodeAt(0)),{headers:{...headers,'Content-Type':'image/jpeg','Cross-Origin-Resource-Policy':'same-origin'}});
    }
    const start=url.searchParams.get('start'), end=url.searchParams.get('end');
    const valid=v=>/^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) &&
      new Date(v).toISOString().slice(0,10)===v;
    const dated=start!==null || end!==null;
    if(dated && (!valid(start)||!valid(end)||start<today||end<start))
      return Response.json({error:"Choose valid rental dates"},{status:400,headers});
    // Match the inclusive calendar in cloud/rentals.js without publishing schedules.
    const result=await env.FARE_SOURCE.prepare(`SELECT h.name,h.kind,h.area,h.description,
     json_group_array(json_object('id',c.id,'model',c.model,'seats',c.seats,'gearbox',c.gearbox,'pickup',c.area,'rate',c.rate,'catalog',json(x.details))) cars
     FROM rental_hosts h JOIN accounts a ON a.id=h.owner JOIN rental_cars c ON c.owner=h.owner LEFT JOIN rental_catalog x ON x.car=c.id
     WHERE h.state='approved' AND c.published=1 AND coalesce(json_extract(a.profile,'$.disabled'),0)=0
     AND EXISTS (SELECT 1 FROM json_each(c.windows) w
       WHERE (?1 IS NULL OR json_extract(w.value,'$[0]')<=?1) AND json_extract(w.value,'$[1]')>=?2)
     AND (?1 IS NULL OR NOT EXISTS (SELECT 1 FROM rental_requests b WHERE b.car=c.id
       AND b.state='confirmed' AND b.start<=?2 AND b.end>=?1))
     GROUP BY h.owner ORDER BY h.name COLLATE NOCASE`).bind(start,end??today).all();
    if(!result.success)throw Error();
    return Response.json({start,end,hosts:result.results.map(h=>({...h,cars:JSON.parse(h.cars)}))},{headers});
   }catch{return Response.json({error:"Directory unavailable"},{status:503,headers});}
  }
  if(url.pathname!=='/api/fare-rates')return env.ASSETS.fetch(request);
  if(request.method!=='GET')return new Response(null,{status:405,headers:{...headers,Allow:'GET'}});
  if(url.search)return new Response(null,{status:400,headers});
  try {
   const key=new Request(url.origin+'/api/fare-rates?schema=1');
   const cache=caches.default;
   const cached=await cache.match(key);
   if(cached){
    const data=await cached.json();
    if(Date.now()-data.checkedAt<30000)return Response.json(data,{headers});
   }
   const checkedAt=Date.now();
   const result=await env.FARE_SOURCE.prepare(sql).bind(checkedAt).all();
   if(!result.success||!Array.isArray(result.results))throw Error('Unavailable');
   const rows=new Map(result.results.map(r=>[r.kind,r]));
   const data={schema:1,checkedAt,roads:[roadRate(rows.get(0)),roadRate(rows.get(1))],
     fuelCents:number(rows.get(2)?.fuelCents??6950,5000,20000),
     groupPercent:number(rows.get(3)?.percent??5,0,100)};
   ctx.waitUntil(cache.put(key,Response.json(data,{headers:{'Cache-Control':'public, max-age=30'}})).catch(()=>{}));
   return Response.json(data,{headers});
  } catch {
   return Response.json({error:'Rates unavailable'},{status:503,headers});
  }
 }
};

// Fixed upstream. The official backend authenticates every console operation.
const consoleOrigin = 'https://app.matiwheels.com';
const sharedScripts = new Set(['alerts.js','coverage.js','locations.js','tariff-preview.js','sessions.js']);
const consoleScripts = new Set(['owner-login.js','admin.js','revenue-ui.js','simulation.js']);
async function serveOwner(request,url) {
  const headers = new Headers({
    'Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer',
    'X-Content-Type-Options':'nosniff',
    'X-Frame-Options':'DENY',
    'X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  });
  const deny = status => new Response('Unavailable',{status,headers});
  if(url.origin!=='https://matiwheels.com') return deny(404);
  const h=request.headers;
  const path=url.pathname;
  const name=path.slice('/admin/'.length);
  const action=path==='/admin/placements';
  const page=path==='/admin/' || path==='/admin';
  const script=sharedScripts.has(name)||consoleScripts.has(name);
  if(!page && !action && !script) return deny(404);
  if(request.method!==(action?'POST':'GET')) return deny(405);
  if(h.has('Origin') && h.get('Origin')!==url.origin) return deny(403);
  const upstream=new Headers({'X-MW-Console':'apex'});
  if(action){
    if(h.get('Origin')!==url.origin || h.get('X-MW-Browser')!=='1' ||
       !/^application\/json(?:;|$)/i.test(h.get('Content-Type')||'')) return deny(403);
    const auth=h.get('Authorization')||'';
    const ownerCookies=(h.get('Cookie')||'').split(';').map(s=>s.trim())
      .filter(s=>/^__Host-mw-admin-[a-f0-9]{32}=[a-f0-9]{32}$/.test(s));
    upstream.set('Cookie',ownerCookies.join('; '));
    upstream.set('Authorization',auth);
    upstream.set('X-MW-Browser','1');
    upstream.set('Origin',consoleOrigin);
    upstream.set('Content-Type','application/json');
  }
  const target='/api/owner/'+(page?'':name);
  try {
    const res=await fetch(consoleOrigin+target,{method:request.method,headers:upstream,
      body:action?request.body:undefined,redirect:'manual',cache:'no-store'});
    const mime=res.headers.get('Content-Type')||'';
    if(res.status>=300 && res.status<400) return deny(403);
    if(!(page?/^text\/html\b/i:script?/^(text|application)\/javascript\b/i:/^application\/json\b/i).test(mime))
      return deny(res.status===403?403:502);
    headers.set('Content-Type',mime);
    if(action) for(const cookie of res.headers.getSetCookie()){
      if(/^__Host-mw-admin-[a-f0-9]{32}=(?:[a-f0-9]{32})?; Path=\/; HttpOnly; Secure; SameSite=Strict(?:; Max-Age=0)?$/.test(cookie))
        headers.append('Set-Cookie',cookie);
    }
    const body=page?(await res.text()).replace(/src="\/(?:static\/[a-f0-9]+\/)?(alerts|coverage|locations|tariff-preview|sessions)\.js/g,'src="/admin/$1.js').replace('</html>','<script src="/admin/owner-login.js"></script></html>'):res.body;
    return new Response(body,{status:res.status,headers});
  } catch {return deny(502)}
}
