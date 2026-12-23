// A pickup belongs to one foreground booking draft. A destination edit is
// independent of its generation. No persistent coordinates or position watch.
class PassengerPickup {
  constructor() { this.generation = 0; this.reset() }

  cancel() {
    ++this.generation
    clearTimeout(this.timer)
    this.stopWatch?.()
    this.stopWatch=null
    this.running = false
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

  static reading(p, now = Date.now()) {
    const {latitude, longitude, accuracy} = p?.coords || {}
    // Some WebKit providers use epoch microseconds.
    const time=p?.timestamp>=1e14?p.timestamp/1000:p?.timestamp
    if (![latitude, longitude, accuracy, p?.timestamp].every(Number.isFinite) ||
        Math.abs(latitude)>90 || Math.abs(longitude)>180 ||
        (latitude===0 && longitude===0) || accuracy<=0 || accuracy>100 ||
        now-time>30000 || time>now+2000) return null
    return {pos:[latitude, longitude], accuracy, time}
  }

  start(geo, active, notify) {
    if (this.running || !active()) return
    this.reset()
    const generation = this.generation
    const current = () => generation===this.generation && this.running && active()
    const update = (mode, message, reading=null) => {
      if(mode!=='finding'){
        clearTimeout(this.timer)
        this.stopWatch?.()
        this.stopWatch=null
      }
      this.mode=mode
      this.running=mode==='finding'
      this.message=message
      this.position=reading
      notify(this)
    }
    const manual = ' Or search for a pickup or tap the map.'
    if (!geo?.getCurrentPosition) {
      update('error','Location unavailable. Allow location in your browser or app.'+manual)
      return
    }
    const attempt=index=>{
      if (!current()) return
      let settled=false
      const complete=(p,error)=>{
        if (settled || !current()) return
        settled=true
        const fix=PassengerPickup.reading(p)
        if (fix?.accuracy<=35) return update('gps','',fix)
        if (error?.code===1)
          return update('error','Allow location for MatiWheels in app or site settings, then retry.'+manual)
        const reason=error?.code===3?'GPS timed out. Move into open space.':
          p?'Weak or outdated GPS. Enable Precise Location.':
          'Location unavailable. Turn on Location Services and check your signal.'
        if (index<2) {
          this.timer=setTimeout(()=>attempt(index+1),[1500,4500][index])
          update('finding',reason+' Retrying…')
        } else if (fix) {
          update('weak','Weak GPS ±'+Math.ceil(fix.accuracy)+' m. Enable Precise Location or tap the map to confirm your pickup.',fix)
        } else update('error',reason+manual)
      }
      try {
        geo.getCurrentPosition(p=>complete(p),e=>complete(null,e),
          {enableHighAccuracy:true,maximumAge:0,timeout:12000})
      } catch { complete(null,{code:1}) }
    }
    update('finding','Finding your current location…')
    // Continue listening while a one-shot is timing out or waiting to retry.
    // The first precise fix completes acquisition and releases the watch.
    if (geo.watchPosition && geo.clearWatch) {
      try {
        const id=geo.watchPosition(p=>{
          if (!current()) return
          const fix=PassengerPickup.reading(p)
          if (fix?.accuracy<=35) update('gps','',fix)
        },()=>{}, {enableHighAccuracy:true,maximumAge:0,timeout:12000})
        if (current()) this.stopWatch=()=>geo.clearWatch(id)
        else geo.clearWatch(id)
      } catch {}
    }
    attempt(0)
  }
}
