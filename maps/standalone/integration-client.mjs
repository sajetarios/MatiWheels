// Standalone adapter. Inject a separately authorized transport. Do not embed owner credentials.
import {VERSION,SNAPSHOT} from "./release-readiness.mjs";
export function createIntegrationClient(request){
 if(typeof request!=="function")throw TypeError("Authorized transport required");
 async function status(){
  const s=await request("/v1/integration/status");
  if(s?.schema!==1||s.version!==VERSION||s.snapshotSha256!==SNAPSHOT||s.serviceStatus!=="operational")throw Error("incompatible-or-unavailable-service");
  return s;
 }
 async function planRoute(input){
  const s=await status();if(s.planningReady!==true)throw Error("planning-unavailable");
  const r=await request("/v1/route",input);
  if(r?.status!=="ready"||r.management?.snapshotSha256!==SNAPSHOT||!Array.isArray(r.geometry?.coordinates)||!r.geometry.coordinates.length||!Array.isArray(r.steps)||!Array.isArray(r.segmentKeys)||!r.caution||typeof r.caution.previewOnly!=="boolean"||!Array.isArray(r.caution.notes))throw Error("invalid-or-unavailable-route");
  return {...r,integrationMode:"planning-only",dispatchAllowed:false};
 }
 async function fleetRoute(input){
  const s=await status();if(s.fleetReady!==true||s.productionReady!==true)throw Error("fleet-verification-required");
  // This release is deliberately not a dispatch client even if a remote response claims readiness.
  throw Error("fleet-verification-required");
 }
 return Object.freeze({status,planRoute,fleetRoute});
}
