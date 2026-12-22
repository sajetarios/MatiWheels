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
  if(url.pathname==='/admin'||url.pathname.startsWith('/admin/'))return retiredAdmin(request,url);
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

// Final cutover only. Never forward request data or reflect path/query/fragment.
function retiredAdmin(request,url) {
  const secure={...headers,'X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"};
  if(url.origin!=='https://matiwheels.com'||!['/admin','/admin/'].includes(url.pathname))
    return new Response(null,{status:404,headers:secure});
  if(!['GET','HEAD'].includes(request.method))
    return new Response(null,{status:405,headers:{...secure,Allow:'GET, HEAD'}});
  if(request.headers.has('Authorization')||request.headers.has('Proxy-Authorization')||
     (request.headers.has('Sec-Fetch-Mode') && request.headers.get('Sec-Fetch-Mode')!=='navigate'))
    return new Response(null,{status:403,headers:secure});
  // Explicit empty fragment stops browsers inheriting a legacy enrollment fragment.
  return new Response(null,{status:302,headers:{...secure,Location:'https://admin.matiwheels.com/#'}});
}
