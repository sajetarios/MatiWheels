import {requestJson} from "./service-client.mjs";
import {inspectFieldReport,VERSION,SNAPSHOT} from "./release-readiness.mjs";
const $=id=>document.getElementById(id),reports={};
try{
 const status=await requestJson("/v1/integration/status",undefined,{retries:1});
 if(status.version!==VERSION||status.snapshotSha256!==SNAPSHOT||!Array.isArray(status.gates))throw Error("Release mismatch");
 $("readiness").textContent=status.fleetReady?"Fleet ready":"Planning available · Fleet blocked";
 $("release-info").textContent="API "+status.version+" · "+(status.productionReady?"Production ready":"Production verification pending");
 for(const g of status.gates){const li=document.createElement("li");li.textContent=g.status.toUpperCase()+" — "+g.reason;$("gates").append(li);}
}catch{$("readiness").textContent="Readiness unavailable";$("release-info").textContent="Cannot confirm the current release. Reconnect and refresh."}
for(const [id,device] of [["android","android-chrome"],["iphone","iphone-safari"]]){
 $(id).addEventListener("change",async()=>{
  delete reports[device];$("bundle").disabled=true;
  const file=$(id).files[0];if(!file){$(id+"-result").textContent="Not received";return;}
  try{
   if(file.size>32000)throw Error("Report too large.");
   const r=JSON.parse(await file.text()),v=inspectFieldReport(r,device);
   if($(id).files[0]!==file)return;
   $(id+"-result").textContent=v.eligible?"Complete for operator review (self-reported).":v.errors.join(" ");
   if(v.eligible)reports[device]=r;
  }catch(e){$(id+"-result").textContent="Cannot read report. Use the original downloaded JSON file.";}
  $("bundle").disabled=Object.keys(reports).length!==2;
 });
}
$("bundle").addEventListener("click",()=>{
 if(Object.keys(reports).length!==2)return;
 const url=URL.createObjectURL(new Blob([JSON.stringify({schema:1,release:VERSION,snapshotSha256:SNAPSHOT,status:"self-reported-awaiting-review",reports:Object.values(reports)},null,2)],{type:"application/json"}));
 const a=document.createElement("a");a.href=url;a.download="mati-maps-gps-evidence.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
