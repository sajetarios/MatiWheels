// Shared storage contains only public selectors. A selector cannot authorize
// a request without the matching host-only HttpOnly cookie.
const portalSessions = (() => {
  const name = role => 'mw.remember.' + role
  const lastRoleKey = 'mw.lastRole'
  const known = new Map()
  const selector = (role, value) => (role === 'admin' ? /^mwa\.[a-f0-9]{32}$/ : /^mw[pt]\.[a-f0-9]{32}$/).test(value || '') ? value : ''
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
  function stored(role) {
    try {
      const value = selector(role, localStorage.getItem(name(role)))
      known.set(role, value)
      return {available:true, value}
    } catch { return {available:false, value:known.get(role) || ''} }
  }
  const read = role => stored(role).value
  function put(role, value) {
    if (!selector(role, value)) return
    known.set(role, value)
    try { localStorage.setItem(name(role), value) } catch {}
  }
  function lastRole() {
    try {
      const value = localStorage.getItem(lastRoleKey)
      return ['passenger','driver','signed-out'].includes(value) ? value : ''
    } catch { return '' }
  }
  function activate(role) {
    // Tab-only legacy sessions cannot be selected by a different browser tab.
    if (!['passenger','driver'].includes(role) || !read(role)) return
    try { localStorage.setItem(lastRoleKey, role) } catch {}
  }
  function launchRole(role) {
    const query = new URLSearchParams(location.search)
    if (query.has('login') || ['passenger','driver'].includes(query.get('profile'))) return ''
    if (location.pathname !== '/') return role
    // This is only a public navigation hint. The selected portal must still
    // verify its selector and HttpOnly cookie with the server before rendering.
    const preferred = lastRole()
    const saved = candidate => read(candidate) || tab.getItem('mwPilot:' + candidate)
    if (preferred === 'signed-out') return ''
    if (preferred) return saved(preferred) ? preferred : ''
    // Recover existing installations that predate the last-role hint.
    if (!saved('passenger') && saved('driver')) return 'driver'
    return role
  }
  function remove(role, value) {
    const saved = stored(role)
    if (!value || saved.value !== value) return
    known.set(role, '')
    // An unavailable read must not delete a newer session written by another tab.
    if (!saved.available) return
    try {
      localStorage.removeItem(name(role))
      if (role !== 'admin' && (!lastRole() || lastRole() === role))
        localStorage.setItem(lastRoleKey, 'signed-out')
    } catch {}
  }
  function watch(role, current, changed) {
    let observed = read(role)
    function sync(storageEvent = false, saved = stored(role)) {
      // A transient storage error is not proof of sign-out. Preserve the
      // in-memory session and let the normal API request revalidate it.
      if (!saved.available) return
      const next = saved.value, active = current()
      known.set(role, next)
      const replaced = next !== observed || storageEvent || /^mw[pta]\./.test(active)
      observed = next
      if (replaced && next !== active) changed(next)
    }
    window.addEventListener('storage', e => {
      if (!e.key || e.key === name(role)) {
        const latest = stored(role)
        // Events can queue while another tab replaces a session. Prefer the
        // current value over an older removal event whenever storage is readable.
        sync(true, latest.available ? latest : {available:true, value:e.key ? selector(role, e.newValue) : ''})
      }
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
      method:'POST', headers:{...(admin?{'X-MW-Browser':'1'}:{}),Authorization:'Bearer '+value,'Content-Type':'application/json'},
      body:JSON.stringify(admin ? {op:'lock'} : {op:'logout',role}),
      keepalive:true, credentials:'same-origin', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(8000)
    })
    if (!response.ok && (admin || response.status !== 401)) throw Error('Sign out failed')
    remove(role, value)
  }
  async function endClients(role, value) {
    if (!['driver','passenger'].includes(role) || !value) throw Error('No active client')
    // End the sibling first so a failed request leaves a visible retry path.
    const other = role === 'driver' ? 'passenger' : 'driver'
    const key = 'mwPilot:' + other
    const sibling = read(other) || tab.getItem(key)
    if (sibling) {
      await end(other, sibling)
      if (tab.getItem(key) === sibling) tab.removeItem(key)
      if (other === 'driver') {
        window.mwIOS?.shift('shiftOff',sibling)
        window.mwAndroid?.logout(other,sibling)
      }
    }
    await end(role, value)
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
  // The unified entry is Passenger. Resolve a remembered Driver before
  // running Passenger map scripts. Never redirect explicit sign-ins or alerts.
  const earlyDriver = globalThis.location?.pathname === '/' &&
    document.documentElement?.dataset?.role === 'passenger' &&
    !location.hash.startsWith('#alert=') && launchRole('passenger') === 'driver'
  if (earlyDriver) location.replace('/driver/'+(new URLSearchParams(location.search).has('rentals')?location.search:''))
  return {read,put,remove,watch,end,endClients,endAll,tab,activate,launchRole,earlyDriver}
})()
