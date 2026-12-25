// Device-local selection of exact, permitted OSM segments. Never accepts a GPS
// observation as a closure, uploads coordinates, or invents missing connectivity.
const RAD=Math.PI/180, M=111195;
const finite=Number.isFinite;
const pointOK=p=>p&&finite(p.lat)&&finite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
export function flattenCatalog(catalog) {
  const segments=[];
  for(const [way,[name,rows]] of Object.entries(catalog)){
    if(!/^\d+$/.test(way)||!Array.isArray(rows))throw Error("Invalid road catalog");
    for(const row of rows){
      if(typeof row[10]!=="string"||!row[10])continue;
      const [a,b,x,y,u,v]=row;
      if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a>=b||![x,y,u,v].every(finite)||!row.slice(6,10).some(n=>n>0))throw Error("Invalid road segment");
      segments.push({key:way+":"+a+":"+b,wayId:Number(way),roadName:name||"Unnamed road",barangay:row[10],coordinates:[[x,y],[u,v]]});
    }
  }
  if(!segments.length)throw Error("No eligible Mati roads");
  return segments;
}
export function segmentDistance(point,segment) {
  if(!pointOK(point))return Infinity;
  const [[x,y],[u,v]]=segment.coordinates,scale=Math.cos(point.lat*RAD)*M;
  const ax=(x-point.lon)*scale,ay=(y-point.lat)*M,bx=(u-point.lon)*scale,by=(v-point.lat)*M,dx=bx-ax,dy=by-ay;
  const t=Math.min(1,Math.max(0,(-ax*dx-ay*dy)/(dx*dx+dy*dy||1)));
  return Math.hypot(ax+t*dx,ay+t*dy);
}
export function midpoint(s){const [a,b]=s.coordinates;return {lon:(a[0]+b[0])/2,lat:(a[1]+b[1])/2};}
export function nearbySegments(segments,point,radius=60,limit=6){
  if(!pointOK(point)||!finite(radius)||radius<=0||radius>250)return [];
  const dx=radius/(M*Math.max(.1,Math.cos(point.lat*RAD))),dy=radius/M,out=[];
  for(const s of segments){
    const [a,b]=s.coordinates;
    if(point.lon<Math.min(a[0],b[0])-dx||point.lon>Math.max(a[0],b[0])+dx||point.lat<Math.min(a[1],b[1])-dy||point.lat>Math.max(a[1],b[1])+dy)continue;
    const d=segmentDistance(point,s);
    if(d<=radius)out.push({segment:s,distance:d});
  }
  return out.sort((a,b)=>a.distance-b.distance||a.segment.key.localeCompare(b.segment.key)).slice(0,limit);
}
export function gpsCandidates(segments,fix,now=Date.now()){
  if(!pointOK(fix)||!finite(fix.accuracy)||fix.accuracy<=0||fix.accuracy>35||
     !finite(fix.timestamp)||fix.timestamp<now-20000||fix.timestamp>now+5000)
    return {status:"weak-or-stale",candidates:[]};
  const candidates=nearbySegments(segments,fix,60);
  return {status:candidates.length?"choose-segment":"no-nearby-road",candidates};
}
export function roadSearch(segments,query,limit=24){
  const q=query.trim().toLowerCase();
  if(q.length<2)return [];
  const matches=new Map();
  for(const s of segments){
    if(![s.roadName,s.barangay,String(s.wayId)].some(v=>v.toLowerCase().includes(q)))continue;
    const k=s.wayId+":"+s.barangay;
    if(!matches.has(k))matches.set(k,{roadName:s.roadName,barangay:s.barangay,wayId:s.wayId,segments:[]});
    matches.get(k).segments.push(s);
  }
  return [...matches.values()].sort((a,b)=>a.roadName.localeCompare(b.roadName)||a.barangay.localeCompare(b.barangay)||a.wayId-b.wayId).slice(0,limit);
}
