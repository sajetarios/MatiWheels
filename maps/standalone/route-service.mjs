import {calculateRoute} from "../road-routing/router.mjs";
import {openCompactGraph} from "./compact-graph.mjs";
import {routeCaution} from "../navigation-lab/access-waypoints.mjs";
import {segmentKey,directedKey} from "../traffic-management/overlay.mjs";
const valid=p=>p&&typeof p==="object"&&!Array.isArray(p)&&Object.keys(p).length===2&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180;
export const createRouteService=(load,area)=>async(q,state,management)=>{
  if(!q||Object.keys(q).some(k=>!["from","to","profile"].includes(k))||!valid(q.from)||!valid(q.to)||!["car","motorcycle"].includes(q.profile))return {code:400,data:{status:"unavailable",reason:"invalid-parameters"}};
  if(![q.from,q.to].every(p=>area.contains([p.lat,p.lon])))return {code:422,data:{status:"unavailable",reason:"outside-mati-service-area"}};
  const {buffer,meta}=await load(q.profile);
  const graph=openCompactGraph(buffer,meta,state.closures,state.traffic);
  const route=calculateRoute(graph,q.from,q.to,{heuristic:true});
  if(route.status!=="ready")return {code:422,data:{...route,management}};
  route.coverage={leavesMati:route.geometry.coordinates.some(([lon,lat])=>!area.contains([lat,lon]))};
  const caution=routeCaution(route,[{point:q.from},{point:q.to}]);
  const fresh=new Map(state.traffic.map(t=>[t.directedKey,t]));
  for(const s of route.segments){
    s.segmentKey=segmentKey(s.wayId,s.fromNodeId,s.toNodeId);
    const t=fresh.get(directedKey(q.profile,s.wayId,s.fromNodeId,s.toNodeId));
    s.traffic=t?{speedKph:t.speedKph,sampleCount:t.sampleCount,observedAt:t.observedAt,expiresAt:t.expiresAt}:null;
  }
  const observedSegments=route.segments.filter(s=>s.traffic).length;
  return {code:200,data:{...route,caution,management,segmentKeys:[...new Set(route.segments.map(s=>s.segmentKey))],
    traffic:observedSegments?"partial-or-full-operator-observations":"unavailable",etaKind:observedSegments?"operator-observed-traffic-estimate":"static-estimate",
    trafficCoverage:{observedSegments,totalSegments:route.segments.length},advisory:"Known confirmed closures excluded. Road conditions and entrance access may change; absence of reports does not establish that a road is open."}};
};
