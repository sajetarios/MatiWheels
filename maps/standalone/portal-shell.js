export async function accessRole(){
 const r=await fetch("/v1/access/me",{cache:"no-store",credentials:"same-origin",signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error("Account access unavailable");
 const a=await r.json();if(!["operator","driver"].includes(a.role))throw Error("Account access unavailable");
 return a.role;
}
export const rolePromise=accessRole();
rolePromise.then(role=>{if(role==="operator")document.querySelectorAll("[data-operator]").forEach(e=>e.hidden=false)}).catch(()=>{});
