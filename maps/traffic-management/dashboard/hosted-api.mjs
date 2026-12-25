// Standalone operational road and incident API; private Site access.
// New ops_* tables are isolated from historic test records and MatiWheels.
import {VERSION, SNAPSHOT as SHA, integrationStatus} from "../../standalone/release-readiness.mjs";
import {ACCESS_WAYPOINTS} from "../../navigation-lab/access-waypoints.mjs";
const TTL=900000, MAX_REVIEW=604800000;
const reasons=new Set(["flooding","landslide","construction","accident","event","other","congestion"]);
const evidence=new Set(["official-notice","field-verified"]);
const profiles=["car","motorcycle"];
const key=(w,a,b)=>w+":"+Math.min(a,b)+":"+Math.max(a,b);
const id=v=>Number.isSafeInteger(v)&&v>0;
class ApiError extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(s,r)=>{throw new ApiError(s,r)};
const object=(o,ks)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).every(k=>ks.includes(k));
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...(status===503?{"Retry-After":"2"}:{})}});
async function body(r){
  if(r.headers.get("content-type")?.split(";")[0]!=="application/json")fail(415,"json-required");
  const reader=r.body?.getReader();if(!reader)fail(400,"invalid-json");
  const parts=[];let n=0;
  for(;;){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>262144){await reader.cancel();fail(413,"body-too-large");}parts.push(value);}
  const bytes=new Uint8Array(n);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}
  try{return JSON.parse(new TextDecoder().decode(bytes));}catch{fail(400,"invalid-json");}
}
// Catalog contains only edges permitted by the pinned routing graph, generated at build time.
// One way lookup does not require allocating the full road graph at the server.
function catalogAccess(catalog){
  const lookup=(k)=>{
    if(typeof k!=="string"||!/^\d+:\d+:\d+$/.test(k))return null;
    const [wayId,a,b]=k.split(":").map(Number);
    if(!id(wayId)||!id(a)||!id(b)||a>=b||k!==key(wayId,a,b))return null;
    const w=catalog[wayId],row=w?.[1].find(x=>x[0]===a&&x[1]===b);
    if(!row)return null;
    return {key:k,wayId,nodeA:a,nodeB:b,roadName:w[0],coordinates:[[row[2],row[3]],[row[4],row[5]]],speeds:row.slice(6,10),barangay:row[10]||null};
  };
  const directed=(q)=>{
    const s=lookup(key(q.wayId,q.fromNodeId,q.toNodeId));
    if(!s)return null;
    const i=(q.profile==="car"?0:2)+(q.fromNodeId===s.nodeA?0:1),base=s.speeds[i];
    return base>0?{segment:s,base}:null;
  };
  return {lookup,directed,way:(w)=>catalog[w]?.[1].map(row=>lookup(key(Number(w),row[0],row[1])))||[]};
}
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const driverReceipt=r=>({id:r.id,segmentKey:r.segmentKey,kind:r.kind,reason:r.reason,status:r.reopenedAt?"reopened":r.status,
  reportedAt:r.reportedAt,reviewedAt:r.reviewedAt??null,reviewAt:r.reviewAt??null,reopenedAt:r.reopenedAt??null,source:"driver",environment:"standalone-operations"});
const activeSql="kind='closure' AND status='confirmed' AND reopenedAt IS NULL";
const rows=r=>r.results||[];
const changes=r=>r.meta?.changes||0;
export function createHostedApi(getCatalog,{clock=Date.now,routeService,placeSearch}={}){
 return async function api(request,env,access){
  const url=new URL(request.url),path=url.pathname,method=request.method,now=clock();
  if(!env.DB)return json({status:"unavailable",reason:"operations-db-unavailable"},503);
  // Sites dispatch supplies owner-only authentication, including authorized service access.
  // Browser mutations additionally require same-origin Origin and JSON. No CORS.
  if(method==="POST"&&request.headers.get("origin")!==url.origin)return json({status:"unavailable",reason:"same-origin-required"},403);
  if(method!=="GET"&&method!=="POST")return json({status:"unavailable",reason:"method-not-allowed"},405);
  const db=env.DB,stmt=(s,...args)=>db.prepare(s).bind(...args);
  const all=async(s,...args)=>rows(await stmt(s,...args).all());
  const pin=async()=>{
    const current=await stmt("SELECT snapshot FROM ops_snapshot_pin LIMIT 1").first();
    if(current&&current.snapshot!==SHA)fail(503,"snapshot-mismatch");
    if(!current) await stmt("INSERT OR IGNORE INTO ops_snapshot_pin(snapshot) VALUES(?)",SHA).run();
  };
  const state=async()=>{
    const [c,t,r]=await db.batch([
      stmt("SELECT id AS reportId,segmentKey,reason,evidence,reviewedAt AS confirmedAt,reviewAt,reopenedAt FROM ops_reports WHERE "+activeSql+" ORDER BY segmentKey"),
      stmt("SELECT * FROM ops_traffic WHERE expiresAt>? AND observedAt<=? ORDER BY directedKey",now,now),
      stmt("SELECT COALESCE(MAX(seq),0) AS revision FROM ops_audit")
    ]);
    const closures=rows(c).map(c=>({...c,state:c.reviewAt<=now?"review-required":"closed"})),traffic=rows(t);
    return {closures,traffic,revision:rows(r)[0].revision};
  };
  const summary=s=>({revision:s.revision,snapshotSha256:SHA,asOf:now,environment:"standalone-operations",closedSegments:s.closures.length,
    reviewRequired:s.closures.filter(c=>c.state==="review-required").length,observedDirectedSegments:s.traffic.length,
    trafficSource:"operator-verified-aggregates",realtimeTrafficFeed:false,productionReady:false,fieldValidation:"pending",
    nextTrafficExpiry:s.traffic.reduce((v,t)=>v===null?t.expiresAt:Math.min(v,t.expiresAt),null)});
  const reviewTime=v=>Number.isSafeInteger(v)&&v>now&&v<=now+MAX_REVIEW;
  try {
    await pin();
    if(path==="/v1/access/me"&&method==="GET")return json({role:access.role,environment:"standalone-operations"});
    if(path==="/v1/integration/status"&&method==="GET")return json(integrationStatus());
    if(path==="/v1/fleet/route"&&method==="POST")return json({status:"unavailable",reason:"fleet-verification-required",productionReady:false},409);
    if(path==="/v1/access/waypoints"&&method==="GET")return json({snapshotSha256:SHA,waypoints:Object.entries(ACCESS_WAYPOINTS).map(([id,w])=>({id,label:w.label,point:w.point,status:w.previewOnly?"preview-only":"mapped-road-approach",accessVerified:false,stopVerified:false,note:w.note}))});
    if(path==="/v1/health"&&method==="GET"){
      const s=await state();return json({service:"Mati Maps Unified API",version:VERSION,mode:"private-https",routeCalculation:"server-routing-device-guidance",serviceStatus:"operational",...summary(s)});
    }
    if(path==="/v1/admin/reports"&&method==="GET"){
      const reports=await all("SELECT * FROM ops_reports ORDER BY (status='pending') DESC,reportedAt DESC,id LIMIT 1000");
      const catalog=catalogAccess(await getCatalog());
      return json({reports:reports.map(({reporterSubject,...r})=>({...r,segment:catalog.lookup(r.segmentKey)}))});
    }
    if(path==="/v1/driver/health"&&method==="GET"){
      await stmt("SELECT source FROM ops_reports LIMIT 1").first();
      return json({status:"ready",environment:"standalone-operations",snapshotSha256:SHA,access:"private-site",realtimeTrafficFeed:false});
    }
    if(path==="/v1/driver/reports"&&method==="POST"){
      const q=await body(request),catalog=catalogAccess(await getCatalog());
      const seg=q&&catalog.lookup(q.segmentKey);
      if(!object(q,["requestId","segmentKey","kind","reason"])||!uuid(q.requestId)||!seg?.barangay||
        !["closure","congestion"].includes(q.kind)||!reasons.has(q.reason)||(q.kind==="congestion")!==(q.reason==="congestion"))fail(400,"invalid-driver-report");
      // Caller-generated opaque request ID gives safe retry after a lost response.
      // The unique report PK and exact-payload checks prevent duplicate writes or replacement.
      const result=await stmt("INSERT INTO ops_reports(id,segmentKey,kind,reason,status,reportedAt,source,reporterSubject) SELECT ?,?,?,?,'pending',?,'driver',? WHERE (SELECT COUNT(*) FROM ops_reports WHERE status='pending')<1000 ON CONFLICT(id) DO NOTHING",q.requestId,q.segmentKey,q.kind,q.reason,now,access.subject).run();
      const row=await stmt("SELECT * FROM ops_reports WHERE id=?",q.requestId).first();
      if(!row)fail(429,"pending-report-limit");
      if(row.source!=="driver"||(access.role!=="operator"&&row.reporterSubject!==access.subject)||row.segmentKey!==q.segmentKey||row.kind!==q.kind||row.reason!==q.reason)fail(409,"request-id-conflict");
      return json({...driverReceipt(row),duplicate:!changes(result)},changes(result)?201:200);
    }
    const receiptMatch=/^\/v1\/driver\/reports\/([a-f0-9-]{36})$/.exec(path);
    if(receiptMatch&&method==="GET"){
      if(!uuid(receiptMatch[1]))fail(400,"invalid-report-id");
      const row=await stmt("SELECT * FROM ops_reports WHERE id=? AND source='driver'",receiptMatch[1]).first();
      if(!row||(access.role!=="operator"&&row.reporterSubject!==access.subject))fail(404,"report-not-found");
      return json(driverReceipt(row));
    }
    if(path==="/v1/advisories"&&method==="GET"){
      const s=await state(),catalog=catalogAccess(await getCatalog()),closed=new Set(s.closures.map(c=>c.segmentKey));
      const closures=s.closures.map(c=>{const segment=catalog.lookup(c.segmentKey);if(!segment)fail(503,"stored-segment-invalid");return {...c,segment};});
      const traffic=s.traffic.map(t=>{
        const d=catalog.directed(t);if(!d)fail(503,"stored-traffic-invalid");
        return {...t,segment:d.segment,baseSpeedKph:d.base,
          level:t.speedKph<=d.base*.5?"heavy":t.speedKph<=d.base*.75?"moderate":"no-significant-slowdown",closed:closed.has(d.segment.key)};
      });
      return json({...summary(s),closures,traffic});
    }
    if(path==="/v1/segments"&&method==="GET"){
      const w=url.searchParams.get("wayId");
      if(!w||!/^\d+$/.test(w))fail(400,"wayId-required");
      const segments=catalogAccess(await getCatalog()).way(w);
      if(!segments.length)fail(404,"no-permitted-segments");
      return json({snapshotSha256:SHA,segments});
    }
    if(path==="/v1/route/check"&&method==="POST"){
      const q=await body(request),catalog=catalogAccess(await getCatalog());
      if(!object(q,["snapshotSha256","segmentKeys"])||q.snapshotSha256!==SHA||!Array.isArray(q.segmentKeys)||q.segmentKeys.length>10000||q.segmentKeys.some(k=>!catalog.lookup(k)))fail(400,"invalid-route-segments-or-snapshot");
      const s=await state(),keys=new Set(q.segmentKeys),blockedSegments=s.closures.filter(c=>keys.has(c.segmentKey)).map(c=>c.segmentKey);
      return json({...summary(s),rerouteRequired:blockedSegments.length>0,blockedSegments});
    }
    if(path==="/v1/route"&&method==="POST"){
      if(!routeService)fail(503,"route-service-unavailable");
      const q=await body(request),s=await state();
      const result=await routeService(q,s,summary(s));return json(result.data,result.code);
    }
    if(path==="/v1/places/search"&&method==="GET"){
      const q=url.searchParams.get("q")?.trim(),limit=Number(url.searchParams.get("limit")||10);
      if(!q||q.length>100||!Number.isInteger(limit)||limit<1||limit>30)fail(400,"invalid-search");
      const result=placeSearch().search(q);
      return json({snapshotSha256:SHA,approximate:true,similar:result.similar,places:result.matches.slice(0,limit).map(p=>({id:p.id,name:p.name,category:p.category,barangay:p.barangay,point:{lat:p.point[0],lon:p.point[1]},label:p.label,address:p.address,accessVerified:false}))});
    }
    if(path==="/v1/places/reverse"&&method==="POST"){
      const q=await body(request);
      if(!object(q,["lat","lon"])||!Number.isFinite(q.lat)||!Number.isFinite(q.lon)||Math.abs(q.lat)>90||Math.abs(q.lon)>180)fail(400,"invalid-coordinate");
      if(!globalThis.matiArea.contains([q.lat,q.lon]))fail(422,"outside-mati-service-area");
      return json({...placeSearch().reverseGeocode([q.lat,q.lon]),accessVerified:false,snapshotSha256:SHA});
    }
    if(path==="/v1/map/manifest"&&method==="GET")return json({version:VERSION,snapshotSha256:SHA,snapshot:"2026-12-23T00:24:18Z",profiles,
      attribution:"© OpenStreetMap contributors",license:"ODbL-1.0",roadData:"/assets/mati-osm.json.gz",coverage:"Mati City, Davao Oriental, Philippines",advisories:"/v1/advisories",productionReady:false,fieldValidation:"pending"});

    if(path==="/v1/reports"&&method==="POST"){
      const q=await body(request),catalog=catalogAccess(await getCatalog());
      if(!object(q,["segmentKey","kind","reason"])||!catalog.lookup(q.segmentKey)||!["closure","congestion"].includes(q.kind)||!reasons.has(q.reason)||(q.kind==="congestion")!==(q.reason==="congestion"))fail(400,"invalid-report");
      const reportId=crypto.randomUUID(),result=await stmt("INSERT INTO ops_reports(id,segmentKey,kind,reason,status,reportedAt) SELECT ?,?,?,?,'pending',? WHERE (SELECT COUNT(*) FROM ops_reports WHERE status='pending')<1000",reportId,q.segmentKey,q.kind,q.reason,now).run();
      if(!changes(result))fail(429,"pending-report-limit");
      return json({id:reportId,segmentKey:q.segmentKey,status:"pending",revision:(await state()).revision},201);
    }
    let m;
    if(method==="POST"&&(m=/^\/v1\/admin\/reports\/([a-f0-9-]{36})\/review$/.exec(path))){
      const q=await body(request),r=await stmt("SELECT * FROM ops_reports WHERE id=?",m[1]).first();
      if(!r)fail(404,"report-not-found");
      if(r.status!=="pending")fail(409,"already-reviewed");
      if(!object(q,["decision","evidence","reviewAt"])||!["confirm","dismiss"].includes(q.decision)||q.decision==="confirm"&&!evidence.has(q.evidence)||q.decision==="dismiss"&&(q.evidence!==undefined||q.reviewAt!==undefined))fail(400,"invalid-review");
      const closed=q.decision==="confirm"&&r.kind==="closure";
      if(closed?!reviewTime(q.reviewAt):q.reviewAt!==undefined)fail(400,"invalid-review-time");
      const status=q.decision==="confirm"?"confirmed":"dismissed";
      // The conditional update plus partial unique index atomically rejects duplicate closures.
      let result;
      try{result=await stmt("UPDATE ops_reports SET status=?,reviewedAt=?,evidence=?,reviewAt=? WHERE id=? AND status='pending'",status,now,q.evidence??null,q.reviewAt??null,m[1]).run();}
      catch(e){if(String(e).includes("UNIQUE"))fail(409,"already-closed");throw e;}
      if(!changes(result))fail(409,"already-reviewed");
      return json({id:m[1],status,revision:(await state()).revision});
    }
    if(method==="POST"&&(m=/^\/v1\/admin\/closures\/(\d+:\d+:\d+)\/(renew|reopen)$/.exec(path))){
      const q=await body(request),renew=m[2]==="renew";
      if(!object(q,renew?["evidence","reviewAt"]:["evidence"])||!evidence.has(q.evidence)||renew&&!reviewTime(q.reviewAt))fail(400,"invalid-closure-action");
      const result=renew?await stmt("UPDATE ops_reports SET reviewAt=?,evidence=?,reviewedAt=? WHERE segmentKey=? AND "+activeSql,q.reviewAt,q.evidence,now,m[1]).run():
        await stmt("UPDATE ops_reports SET reopenedAt=?,evidence=?,reviewedAt=? WHERE segmentKey=? AND "+activeSql,now,q.evidence,now,m[1]).run();
      if(!changes(result))fail(409,"not-closed");
      return json({segmentKey:m[1],status:renew?"closed":"reopened",revision:(await state()).revision});
    }
    if(method==="POST"&&path==="/v1/admin/traffic"){
      const q=await body(request);
      if(!object(q,["profile","wayId","fromNodeId","toNodeId","speedKph","sampleCount","observedAt","evidence"])||!profiles.includes(q.profile)||!id(q.wayId)||!id(q.fromNodeId)||!id(q.toNodeId)||!Number.isFinite(q.speedKph)||q.speedKph<0||q.speedKph>130||!Number.isSafeInteger(q.sampleCount)||q.sampleCount<5||q.sampleCount>100000||!Number.isSafeInteger(q.observedAt)||q.observedAt>now||q.observedAt<=now-TTL||!evidence.has(q.evidence))fail(400,"invalid-aggregate-observation");
      if(!catalogAccess(await getCatalog()).directed(q))fail(400,"unknown-permitted-directed-segment");
      const k=q.profile+":"+q.wayId+":"+q.fromNodeId+":"+q.toNodeId,expiresAt=q.observedAt+TTL;
      const result=await stmt("INSERT INTO ops_traffic VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(directedKey) DO UPDATE SET speedKph=excluded.speedKph,sampleCount=excluded.sampleCount,observedAt=excluded.observedAt,expiresAt=excluded.expiresAt,evidence=excluded.evidence WHERE excluded.observedAt>ops_traffic.observedAt",k,q.profile,q.wayId,q.fromNodeId,q.toNodeId,q.speedKph,q.sampleCount,q.observedAt,expiresAt,q.evidence).run();
      if(!changes(result))fail(409,"observation-not-newer");
      return json({directedKey:k,expiresAt,status:"recorded",revision:(await state()).revision},201);
    }
    fail(404,"not-found");
  }catch(e){return json({status:"unavailable",reason:e instanceof ApiError?e.message:"traffic-management-unavailable"},e instanceof ApiError?e.status:503);}
 };
}
