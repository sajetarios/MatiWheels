// Shared storage contains only public selectors. A selector cannot authorize
// a request without the matching host-only HttpOnly cookie.
const portalSessions = (() => {
  const name = role => 'mw.remember.' + role
  // Private/restricted WebKit contexts can reject browser storage. Fall back
  // to this document only; never create a persistent token or bypass the API.
  const fallback = new Map()
  const tab = {
    getItem(key) {
      if (fallback.has(key)) return fallback.get(key)
      try { return sessionStorage.getItem(key) } catch { return null }
    },
    setItem(key, value) {
      try { sessionStorage.setItem(key, value); fallback.delete(key) }
      catch { fallback.set(key, String(value)) }
    },
    removeItem(key) {
      try { sessionStorage.removeItem(key); fallback.delete(key) }
      catch { fallback.set(key, null) }
    },
  }
  function read(role) {
    try {
      const value = localStorage.getItem(name(role)) || ''
      const rule = role === 'admin' ? /^mwa\.[a-f0-9]{32}$/ : /^mw[pt]\.[a-f0-9]{32}$/
      return rule.test(value) ? value : ''
    } catch { return '' }
  }
  function put(role, value) {
    if (!/^mw[pta]\.[a-f0-9]{32}$/.test(value)) return
    try { localStorage.setItem(name(role), value) } catch {}
  }
  function remove(role, value) {
    try { if (value && read(role) === value) localStorage.removeItem(name(role)) } catch {}
  }
  function watch(role, current, changed) {
    let observed = read(role)
    function sync(storageEvent = false) {
      const next = read(role), active = current()
      const replaced = next !== observed || storageEvent || /^mw[pta]\./.test(active)
      observed = next
      if (replaced && next !== active) changed(next)
    }
    window.addEventListener('storage', e => {
      if (!e.key || e.key === name(role)) sync(true)
    })
    // Do not reveal a cached authenticated screen after browser Back/Forward.
    // A fresh load verifies the current server session, including remote revocation.
    let cachedPrivateView=false
    window.addEventListener('pagehide', e => {
      if(e.persisted && current()){
        cachedPrivateView=true
        document.documentElement.style.visibility='hidden'
      }
    })
    window.addEventListener('pageshow', e => {
      if(!e.persisted)return
      if(cachedPrivateView){location.reload();return}
      sync()
    })
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync() })
  }
  async function end(role, value) {
    const admin = role === 'admin'
    const response = await fetch(admin ? '/admin/placements' : '/api/pilot', {
      method:'POST', headers:{Authorization:'Bearer '+value,'Content-Type':'application/json'},
      body:JSON.stringify(admin ? {op:'lock'} : {op:'logout',role}),
      keepalive:true, redirect:'error', signal:AbortSignal.timeout(8000)
    })
    if (!response.ok && response.status !== (admin ? 403 : 401)) throw Error('Sign out failed')
    remove(role, value)
  }
  async function endAll(role, value, finish) {
    if (!confirm('Sign out of Driver, Passenger and Admin in this browser? This also stops driver location sharing.')) return
    try {
      // Complete the other portals before navigating away from this one.
      await Promise.all(['passenger','driver','admin'].filter(r => r !== role && read(r)).map(r => end(r,read(r))))
      await end(role,value)
      finish()
    } catch { alert('Some sessions may still be active. Check your connection and retry signing out.') }
  }
  return {read,put,remove,watch,end,endAll,tab}
})()
