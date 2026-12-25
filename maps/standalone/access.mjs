// Sites dispatch authenticates the private audience, strips transport credentials
// and supplies signed-in account identity. Non-user service access is owner-only
// and must never be enabled on a public audience.
export async function resolveAccess(request,env){
  if(typeof env.MATI_OPERATOR_EMAIL!=="string"||!env.MATI_OPERATOR_EMAIL.trim())return {role:"unconfigured",subject:null};
  const user=request.headers.get("oai-authenticated-user-id");
  const email=request.headers.get("oai-authenticated-user-email");
  if(!user&&!email)return {role:"operator",subject:null}; // verified private Site service access
  if(!user||!email)return {role:"denied",subject:null};
  const role=email.trim().toLowerCase()===env.MATI_OPERATOR_EMAIL.trim().toLowerCase()?"operator":"driver";
  const subject=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(user))),n=>n.toString(16).padStart(2,"0")).join("");
  return {role,subject};
}
export const operatorPath = path => path==="/verification"||path==="/verification/"||path==="/maps/navigation-lab/field.html"||path==="/traffic"||path==="/traffic/"||path.startsWith("/v1/admin/")||path==="/v1/reports";
