// Same-origin client for read-only requests; retry only operations with no side effects.
export const ENVIRONMENT="standalone-operations";
export const SNAPSHOT="68622311372b9f0cf7e683157a7170311626fca38e0fb8218f269ea8119f4f35";
export class ServiceError extends Error {
  constructor(reason,status=0){super(reason);this.name="ServiceError";this.status=status;this.reason=reason;}
}
export async function requestJson(path,body,{timeout=20000,retries=0,signal}={}){
  const readOnly=body===undefined||["/v1/route","/v1/route/check","/v1/places/reverse"].includes(path);
  for(let attempt=0;;attempt++){
    const controller=new AbortController(),abort=()=>controller.abort();
    if(signal?.aborted)throw new ServiceError("request-cancelled");
    signal?.addEventListener("abort",abort,{once:true});
    const timer=setTimeout(abort,timeout);
    try{
      const res=await fetch(path,{method:body===undefined?"GET":"POST",credentials:"same-origin",cache:"no-store",
        ...(body===undefined?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),signal:controller.signal});
      let data;try{data=await res.json()}catch{throw new ServiceError(res.status===401||res.status===403?"sign-in-required":"invalid-service-response",res.status)}
      if(!res.ok)throw new ServiceError(data.reason||"service-unavailable",res.status);
      return data;
    }catch(error){
      if(signal?.aborted)throw new ServiceError("request-cancelled");
      const err=error instanceof ServiceError?error:new ServiceError(error.name==="AbortError"?"request-timeout":"connection-unavailable");
      if(!readOnly||attempt>=retries||(err.status!==0&&![502,503,504].includes(err.status)))throw err;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",abort)}
    await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
  }
}
