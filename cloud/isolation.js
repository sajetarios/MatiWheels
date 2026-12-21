import {ownerOrigin,ownerIdentity} from './official-owner.js';
const app = 'https://app.matiwheels.com';
const deny = status => new Response('Unavailable', {status, headers:{'Cache-Control':'no-store'}});

// A pilot binding must never work on a production origin, even during a DNS change.
export async function isolate(request, env, official) {
  const url = new URL(request.url);
  if (!official) {
    if (url.origin === app || env.OFFICIAL_DB) return deny(403);
    return env;
  }
  const privateAdmin = url.origin===ownerOrigin && url.pathname.startsWith('/admin/');
  if ((!privateAdmin && url.origin !== app) || env.DB || env.TEST_DB || !env.OFFICIAL_DB ||
      env.MW_PRODUCTION_MODE !== 'true') return deny(403);
  const agent=request.headers.get('User-Agent')||'';
  const native=agent.match(/\bMatiWheels\/(\d+)\b/);
  if ((native && Number(native[1])<59) || (!native && /; wv\)/.test(agent)))
    return new Response(JSON.stringify({error:'Update MatiWheels at matiwheels.com to continue.'}),
      {status:426,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return deny(403);
  const owner = privateAdmin ? await ownerIdentity(request) : null;
  if (privateAdmin && !owner) return deny(403);
  if ((!privateAdmin && url.pathname.startsWith('/admin')) || url.pathname.startsWith('/api/pilot') ||
      url.pathname.startsWith('/api/v2/webhooks') || url.pathname.startsWith('/government')) return deny(404);
  const keys = [env.OFFICIAL_ADMIN_KEY,env.OFFICIAL_PEPPER,env.OFFICIAL_MEDIA];
  if (keys.some(k=>typeof k !== 'string'||k.length<32) || new Set(keys).size!==3) return deny(503);
  try {
    const marker = await env.OFFICIAL_DB.prepare('SELECT environment FROM mw_official_identity').first();
    if (marker?.environment !== 'matiwheels-production') return deny(503);
  } catch { return deny(503); }
  return {...env, officialOwner:owner, DB:env.OFFICIAL_DB, MW_ADMIN_KEY:keys[0], MW_PEPPER:keys[1], MW_MEDIA:keys[2]};
}
export const disabled = new Set(['request','offerPayment','confirmPayment','buyCredit',
  'verifyCredit','subscribe','redeem','finance','credit','promote','approvePickup','approve']);
