// A pickup belongs to one foreground booking draft. A destination edit is
// independent of its generation. No persistent coordinates or position watch.
class PassengerPickup {
  constructor() { this.generation = 0; this.reset() }

  cancel() {
    ++this.generation
    this.stop()
  }

  stop() {
    this.running = false
    clearTimeout(this.timer)
    clearTimeout(this.deadline)
    this.timer=this.deadline=null
    const stopWatch=this.stopWatch
    this.stopWatch=null
    try { stopWatch?.() } catch {}
  }

  reset() {
    this.cancel()
    this.mode = 'idle'
    this.position = null
    this.message = ''
  }

  manual() {
    this.cancel()
    this.mode = 'manual'
    this.message = ''
  }

  static precise(fix, now = Date.now()) {
    return !!fix && fix.accuracy<=35 && now-fix.time<=30000
  }

  static reading(p, now = Date.now()) {
    const {latitude, longitude, accuracy} = p?.coords || {}
    // Some WebKit providers use epoch microseconds.
    const time=p?.timestamp>=1e14?p.timestamp/1000:p?.timestamp
    if (![latitude, longitude, accuracy, p?.timestamp].every(Number.isFinite) ||
        Math.abs(latitude)>90 || Math.abs(longitude)>180 ||
        (latitude===0 && longitude===0) || accuracy<=0 || accuracy>1000 ||
        now-time>120000 || time>now+2000) return null
    return {pos:[latitude, longitude], accuracy, time}
  }

  start(geo, active, notify, previewAllowed=()=>true) {
    if (this.running || !active()) return
    this.reset()
    const generation = this.generation
    const current = () => generation===this.generation && this.running && active()
    const update = (mode, message, reading=null) => {
      if(mode!=='finding')this.stop()
      this.mode=mode
      this.running=mode==='finding'
      this.message=message
      this.position=reading
      notify(this)
    }
    const manual = ' Search for a pickup or tap the map.'
    const retry = ' Tap My location to retry.'+manual
    const denied = () => update('error','Allow location for MatiWheels in app or site settings, then retry.'+manual)
    if (!geo?.getCurrentPosition) {
      update('error','Location unavailable. Allow location in your browser or app.'+manual)
      return
    }

    // Keep the best usable reading only for this acquisition. It is a map
    // preview, never an automatically selected pickup unless precise (<=35 m).
    let best=null
    const freshBest=()=>best && Date.now()-best.time<=120000?best:null
    const remember=fix=>{
      if(!fix||!previewAllowed(fix.pos))return false
      if(freshBest() && (best.accuracy<fix.accuracy ||
        (best.accuracy===fix.accuracy && best.time>=fix.time)))return false
      best=fix
      return true
    }
    const previewMessage=fix=>Date.now()-fix.time>30000
      ?'Last known location · Tap your exact pickup on the map.'
      :'Approximate location ±'+Math.ceil(fix.accuracy)+' m. Tap your exact pickup on the map.'
    const findingMessage=fix=>previewMessage(fix)+' Checking for a better fix…'
    let reason='GPS timed out. Turn on Location Services and move into open space.'
    const finish=()=>{
      const fix=freshBest()
      if(fix)update('weak',previewMessage(fix)+' Tap My location to retry.',fix)
      else update('error',reason+retry)
    }
    const attempt=index=>{
      if (!current()) return
      let settled=false
      const complete=(p,error)=>{
        if (settled || !current()) return
        settled=true
        if (error?.code===1)return denied()
        const fix=PassengerPickup.reading(p)
        if (PassengerPickup.precise(fix)) return update('gps','',fix)
        remember(fix)
        reason=error?.code===3?'GPS timed out. Move into open space.':
          p?'Your browser could not locate your pickup accurately.':
          'Location unavailable. Turn on Location Services and check your signal.'
        if (index<2) {
          this.timer=setTimeout(()=>attempt(index+1),[1500,4500][index])
          const preview=freshBest()
          update('finding',preview?findingMessage(preview):reason+' Retrying…'+manual,preview)
        } else finish()
      }
      try {
        geo.getCurrentPosition(p=>complete(p),e=>complete(null,e),
          {enableHighAccuracy:true,maximumAge:0,timeout:6000})
      } catch { complete(null,{code:1}) }
    }

    update('finding','Finding your current location…'+manual)
    if(!current())return
    // Browser timeouts do not bound permission prompts or broken providers.
    // Never leave a booking draft in the retry state indefinitely.
    this.deadline=setTimeout(()=>{
      if(current())finish()
      else if(generation===this.generation && this.running)this.cancel()
    },18000)

    // Listen for improved precision while a one-shot is timing out or waiting
    // to retry. A precise reading or the acquisition deadline releases it.
    if (geo.watchPosition && geo.clearWatch) {
      try {
        const id=geo.watchPosition(p=>{
          if (!current()) return
          const fix=PassengerPickup.reading(p)
          if (PassengerPickup.precise(fix)) return update('gps','',fix)
          if (remember(fix)) update('finding',findingMessage(fix),fix)
        },e=>{if(current() && e?.code===1)denied()}, {enableHighAccuracy:true,maximumAge:0,timeout:6000})
        if (current()) this.stopWatch=()=>geo.clearWatch(id)
        else geo.clearWatch(id)
      } catch {}
    }
    attempt(0)
  }
}
