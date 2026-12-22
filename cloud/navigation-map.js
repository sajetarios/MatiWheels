// Authenticated, geographically bounded TomTom map resources. No key is sent to clients.
import { check } from "./security.js";

const DAY=86400000;
const host=/^(?:[a-d]\.)?api\.tomtom\.com$/i;
const limits=Object.freeze({map:[3000,90000,600],flow:[3000,90000,600],asset:[300,9000,100]});
const allowedQuery=new Set(["apiVersion","layer","geopoliticalView","view","language","map","trafficFlow","trafficIncidents","hillshade","attributes","tags","tileSize","style","type","format"]);
const styleBase="https://api.tomtom.com/maps/orbis/assets/styles/0.*/style";
const styleQuery="?apiVersion=1&map=basic_street-light-driving&trafficFlow=flow_relative-light";
export const navigationStyleURL=styleBase+styleQuery;
const noTransform=headers=>/(?:^|,)\s*no-transform(?:\s*(?:=|,|$))/i.test(headers.get("Cache-Control")||"");
function clientCacheHeaders(response,kind,started,received,completed){
  const headers=response.headers,transform=noTransform(headers)?", no-transform":"";
  const denied={"Cache-Control":"private, no-store"+transform};
  const raw=headers.get("Cache-Control"),rules=new Map();
  if(response.status!==200||!raw||raw.length>2048)return denied;
  for(const part of raw.split(",")){
    const match=part.trim().match(/^([a-z][a-z0-9-]*)(?:\s*=\s*("[^"\\]*"|[a-z0-9_.-]+))?$/i);
    if(!match||rules.has(match[1].toLowerCase()))return denied;
    rules.set(match[1].toLowerCase(),match[2]===undefined?null:match[2].replace(/^"|"$/g,""));
  }
  const seconds=value=>typeof value==="string"&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)<=2147483647?Number(value):NaN;
  const numeric=new Set(["max-age","s-maxage","stale-if-error","stale-while-revalidate"]);
  const flags=new Set(["private","public","must-revalidate","proxy-revalidate","no-transform","immutable"]);
  for(const [name,value] of rules)
    if(numeric.has(name)?!Number.isFinite(seconds(value)):!flags.has(name)||value!==null)return denied;
  if(rules.has("private")&&rules.has("public"))return denied;
  const maxAge=seconds(rules.get("max-age")),age=headers.has("Age")?seconds(headers.get("Age")):0;
  const dateText=headers.get("Date"),date=Date.parse(dateText||"");
  const vary=(headers.get("Vary")||"").toLowerCase().split(",").map(value=>value.trim());
  if(!(maxAge>0)||!Number.isFinite(age)||!Number.isFinite(date)||new Date(date).toUTCString()!==dateText||
     date>received+1000||![started,received,completed].every(Number.isFinite)||received<started||completed<received||
     headers.has("Set-Cookie")||/(?:^|,)\s*no-cache\b/i.test(headers.get("Pragma")||"")||
     vary.some(value=>value&&!["accept-encoding","accept-language","authorization","cookie"].includes(value)))return denied;
  // RFC 9111 age calculation, including transit and time spent reading/scrubbing
  // the body. Only explicit, still-fresh provider permission permits reuse.
  const ageMs=Math.max(Math.max(0,received-date),age*1000+received-started)+completed-received;
  const ttl=Math.floor(Math.min(kind==="flow"?45000:300000,maxAge*1000-ageMs)/1000);
  if(!(ttl>0))return denied;
  // This is a new authenticated response with a reduced remaining lifetime,
  // not a new observation of the provider's traffic data. Never grant shared caching.
  return {"Cache-Control":`private, max-age=${ttl}, must-revalidate${transform}`,
    "Date":new Date(completed).toUTCString(),"Age":"0"};
}
const tileX=(lon,z)=>Math.floor((lon+180)/360*2**z);
const tileY=(lat,z)=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*2**z);
export function navigationResource(raw){
  check(typeof raw==="string"&&raw.length<=1800,"Invalid map resource.",400);
  let url;try{url=new URL(raw)}catch{check(false,"Invalid map resource.",400)}
  check(url.protocol==="https:"&&host.test(url.hostname)&&!url.port&&!url.username&&!url.password&&!url.hash,"Map resource denied.",403);
  url.hostname="api.tomtom.com";
  // Provider styles sometimes contain a placeholder. Never accept a real key
  // supplied by a client and never forward client credentials upstream.
  url.searchParams.delete("key");
  for(const [name,value] of url.searchParams){
    check(allowedQuery.has(name)&&value.length<=160&&/^[A-Za-z0-9_.,* -]+$/.test(value),"Map parameter denied.",403);
    check(url.searchParams.getAll(name).length===1,"Map parameter denied.",403);
  }
  let kind,type;
  const p=url.pathname;
  const tile=p.match(/^\/maps\/orbis\/(?:map-display\/tile|display\/(?:vector|raster)\/tile|traffic\/flow\/(?:vector|raster)\/tile|traffic\/tile\/flow)\/(\d{1,2})\/(\d{1,8})\/(\d{1,8})(?:\.pbf)?$/);
  if(tile){
    const [z,x,y]=tile.slice(1).map(Number),n=2**z;
    check(z>=8&&z<=22&&x<n&&y<n&&x>=tileX(125.97,z)&&x<=tileX(126.51,z)&&y>=tileY(7.20,z)&&y<=tileY(6.18,z),"Map tile outside the Mati service area.",403);
    kind=p.includes("/traffic/")?"flow":"map"; type=p.includes("/raster/")?"png":"tile";
  }else if(/^\/maps\/orbis\/assets\/styles\/[0-9.*-]{1,40}\/style$/.test(p)){
    check(url.searchParams.get("map")==="basic_street-light-driving"&&url.searchParams.get("trafficFlow")==="flow_relative-light"&&url.searchParams.get("apiVersion")==="1"&&[...url.searchParams.keys()].length===3,"Map style denied.",403);
    kind="asset";type="style";
  }else if(/^\/maps\/orbis\/assets\/sprites\/[0-9.*-]{1,40}\/sprite(?:@2x)?\.(?:png|json)$/.test(p)){
    kind="asset";type=p.endsWith(".png")?"png":"json";
  }else if(/^\/maps\/orbis\/assets\/fonts\/[0-9.*-]{1,40}\/[A-Za-z0-9%,_+ .-]{1,160}\/\d{1,6}-\d{1,6}\.pbf$/.test(p)){
    kind="asset";type="tile";
  }else check(false,"Map resource denied.",403);
  return {url,kind,type};
}
function quotaBuckets(kind,owner,now){
  const date=new Date(now),day=date.toISOString().slice(0,10),month=day.slice(0,7);
  const nextDay=Date.parse(day+"T00:00:00Z")+DAY;
  const nextMonth=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,1);
  const [daily,monthly,personal]=limits[kind];
  return [
    ["mw-map:"+kind+":d:"+day,nextDay,daily],
    ["mw-map:"+kind+":m:"+month,nextMonth,monthly],
    ["mw-map:"+kind+":u:"+owner+":"+day,nextDay,personal]
  ];
}
async function reserve(db,kind,owner,session,ride,now){
  // Preview draws from the same counters, reserving the last two thirds for rides.
  const buckets=quotaBuckets(kind,owner,now);
  if(ride===null)for(const bucket of buckets)bucket[2]=Math.floor(bucket[2]/3);
  const sql=(statement,...values)=>db.prepare(statement).bind(...values);
  try{
    // D1 executes the entire batch atomically. Expired sessions, changed rides
    // and exhausted quotas cannot consume upstream requests.
    await db.batch([
      ride===null ?
      sql("INSERT INTO routing_abort SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE digest=? AND owner=? AND expires>?) OR EXISTS (SELECT 1 FROM rides WHERE (p=? OR d=?) AND stage BETWEEN 2 AND 5)",session,owner,now,owner,owner) :
      sql("INSERT INTO routing_abort SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM sessions s JOIN rides r ON (r.p=s.owner OR r.d=s.owner) WHERE s.digest=? AND s.owner=? AND s.expires>? AND r.id=? AND r.stage IN (2,3,4))",session,owner,now,ride),
      ...buckets.map(([bucket,,limit])=>sql("INSERT INTO routing_abort SELECT 1 WHERE EXISTS(SELECT 1 FROM attempts WHERE bucket=? AND hits>=?)",bucket,limit)),
      ...buckets.map(([bucket,until])=>sql("INSERT INTO attempts(bucket,until_ms,hits) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1",bucket,until))
    ]);
  }catch(e){
    check(false,/routing_precondition|CHECK constraint/.test(String(e?.message))?"Map allowance reached or trip changed.":"Map usage verification unavailable.",/routing_precondition|CHECK constraint/.test(String(e?.message))?429:503);
  }
}
function scrubStyle(text,key){
  let parsed;try{parsed=JSON.parse(text)}catch{check(false,"Invalid map style.",502)}
  check(parsed?.version===8&&parsed.sources&&Array.isArray(parsed.layers),"Invalid map style.",502);
  // Rewrite key-bearing provider URLs; leave attribution and normal style
  // expressions intact. The client also refuses all non-TomTom resource URLs.
  const scrub=value=>{
    if(typeof value==="string"){
      if(/^https:\/\//i.test(value)&&/[?&]key=/i.test(value))
        return value.replace(/([?&])key=[^&#]*/ig,"$1").replace(/\?&/g,"?").replace(/&&+/g,"&").replace(/[?&]$/,"");
      return value;
    }
    if(Array.isArray(value))return value.map(scrub);
    if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,scrub(v)]));
    return value;
  };
  const safe=JSON.stringify(scrub(parsed));
  check(!safe.includes(key),"Map style contains unsafe credentials.",502);
  return safe;
}
export function navigationReady(env){
  return typeof env.TOMTOM_API_KEY==="string" && env.TOMTOM_API_KEY.trim().length>=16 &&
    env.MW_NAVIGATION_MAP_READY==="true" && env.MW_NAVIGATION_DISABLED!=="true";
}
export async function navigationMapResource(db,env,context,raw,fetcher=fetch,now=Date.now()){
  const resource=navigationResource(raw);
  if(context.ride===null){
    const isFlow=resource.kind==="flow";
    const prefix="/maps/orbis/"+(isFlow?"traffic/flow":"display")+"/raster/tile/";
    const zoom=Number(resource.url.pathname.slice(prefix.length).split("/")[0]);
    check(resource.type==="png" && resource.url.pathname.startsWith(prefix) &&
      zoom>=10 && zoom<=(isFlow?16:18) &&
      resource.url.search==="?apiVersion=2&tileSize=512&style="+(isFlow?"light":"street-light"),
      "Only Mati street and traffic preview tiles are available.",403);
  }
  const key=typeof env.TOMTOM_API_KEY==="string"?env.TOMTOM_API_KEY.trim():"";
  check(navigationReady(env),"TomTom map is not configured.",503);
  await reserve(db,resource.kind,context.owner,context.session,context.ride,now);
  const started=Date.now();
  let response;
  try{response=await fetcher(resource.url.href,{method:"GET",headers:{"TomTom-Api-Key":key,"Accept-Language":"en-PH"},redirect:"manual",signal:AbortSignal.timeout(8000)})}
  catch{check(false,"Map provider unavailable.",502)}
  const received=Date.now();
  check(response.ok,"TomTom map resource unavailable.",response.status===429?429:502);
  if(resource.type==="style"&&noTransform(response.headers)){
    try{await response.body?.cancel()}catch{}
    check(false,"Map style cannot be safely adapted.",502);
  }
  const mime=response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()||"";
  const expected=resource.type==="style"||resource.type==="json"?mime==="application/json":resource.type==="png"?mime==="image/png":["application/vnd.mapbox-vector-tile","application/x-protobuf","application/octet-stream","application/protobuf"].includes(mime);
  check(expected,"Unexpected map resource.",502);
  const sizeLimit=resource.type==="style"?4000000:1500000;
  check(Number(response.headers.get("content-length"))<=sizeLimit,"Map resource too large.",502);
  const reader=response.body?.getReader();check(reader,"Empty map response.",502);
  let bytes=0;const chunks=[];
  for(;;){
    const {done,value}=await reader.read();if(done)break;
    bytes+=value.length;if(bytes>sizeLimit){await reader.cancel();check(false,"Map resource too large.",502)}
    chunks.push(value);
  }
  const buffer=new Uint8Array(bytes);let offset=0;
  for(const chunk of chunks){buffer.set(chunk,offset);offset+=chunk.length}
  const body=resource.type==="style"?scrubStyle(new TextDecoder().decode(buffer),key):buffer;
  // The consumed body is decoded (and style JSON is rewritten). Keep the
  // response-header allowlist: upstream encodings, lengths and validators no
  // longer describe these bytes and must not be copied onto this response.
  return new Response(body,{headers:{"Content-Type":mime,...clientCacheHeaders(response,resource.kind,started,received,Date.now()),"Vary":"Authorization, Cookie","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin","X-MW-Map-Resource":resource.kind}});
}
