// The portal keeps its own markup, session handling and application scripts.
// Only this release's public map URLs and the two matching script tags are owned here.
export function protectMap(next, release) {
  const origin = 'https://app.matiwheels.com';
  const pages = new Map([['/', 'passenger'], ['/passenger/', 'passenger'],
    ['/mw-map-hotfix-f6de26b/passenger-query/', 'passenger'], ['/driver/', 'driver']]);
  const files = new Map();
  for (const role of Object.values(release)) {
    for (const file of Object.values(role)) files.set(file.url, file);
  }
  const script = /<script\b([^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2([^>]*)>\s*<\/script\s*>/gi;
  function pinPage(html, role) {
    if (!/\bid=["']?mapStage\b/.test(html)) return html;
    const seen = new Set();
    const pinned = html.replace(script, (tag, before, quote, src, after) => {
      if (!src.startsWith('/') || src.startsWith('//')) return tag;
      const path = src.split(/[?#]/)[0];
      if (!/^\/(?:static\/|mw-map-hotfix-f6de26b\/|(?:vector-map|streets)\.js$)/.test(path)) return tag;
      const name = path.split('/').pop();
      if (!Object.hasOwn(release[role], name)) return tag;
      if (seen.has(name)) return '';
      seen.add(name);
      const target = release[role][name].url;
      if (src.replaceAll('&amp;', '&') === target) return tag;
      return '<script' + before + quote + target + quote + after + '></script>';
    });
    // Do not mutate an unrelated page, login redirect or an unknown loader.
    return seen.size === 2 ? pinned : html;
  }
  return async function(request, ...args) {
    const url = new URL(request.url);
    if (url.origin !== origin || request.method !== 'GET') return next(request, ...args);
    const file = files.get(url.pathname + url.search);
    if (file) {
      // A Pages replacement cannot remove a dependency of an open v32 session.
      return new Response(file.body, {headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-MW-City-View': '32', 'X-MW-Map-Guard': 'pinned-32'
      }});
    }
    const role = pages.get(url.pathname);
    const response = await next(request, ...args);
    if (!role || response.status !== 200 || !response.headers.get('content-type')?.includes('text/html')) return response;
    const original = await response.clone().text();
    const html = pinPage(original, role);
    if (html === original) return response;
    const headers = new Headers(response.headers);
    for (const h of ['content-length','content-encoding','etag','last-modified']) headers.delete(h);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-MW-Map-Guard', 'restored-32');
    headers.set('X-MW-City-View','32');
    return new Response(html, {headers});
  };
}
