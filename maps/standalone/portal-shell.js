import {requestJson} from "./service-client.mjs";
export async function accessRole(){
 const a=await requestJson("/v1/access/me",undefined,{timeout:12000,retries:1});if(!["operator","driver"].includes(a.role))throw Error("Account access unavailable");
 return a.role;
}
export const rolePromise=accessRole();
rolePromise.then(role=>{if(role==="operator")document.querySelectorAll("[data-operator]").forEach(e=>e.hidden=false)}).catch(()=>{});
