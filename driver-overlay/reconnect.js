// Driver portal only. Keep the existing request and authentication handlers.
function driverRecovery(source){
 const replace=(before,after)=>{
   if(source.split(before).length!==2)throw Error('Driver source changed')
   source=source.replace(before,()=>after)
 }
 replace('if(Date.now()-lastAccountRead>30000){','if(navigator.onLine===false){')
 replace('const currentCall={op,done:', 'const currentCall={op,started:Date.now(),done:')
 replace('const abort=restoring?new AbortController():null',`const check=op==='get'&&waitingHere()
 const abort=restoring||check?new AbortController():null
 if(check){
   currentCall.controller=abort
   currentCall.timeout=setTimeout(()=>abort.abort(),12000)
 }`)
 replace('let data=await r.json()',`currentCall.http=r.status
 let data=await r.json()`)
 replace("if(op==='get'){lastAccountRead=Date.now();completeStartup()}","if(op==='get'){currentCall.verified=true;lastAccountRead=Date.now();completeStartup()}")
 replace("if(op==='get'&&token===requestToken){syncFailures++;lastSync=Date.now()}",`if(op==='get'&&token===requestToken){syncFailures++;lastSync=Date.now()}
  if(currentCall.controller&&requestToken===token&&waitingHere()&&syncFailures===1&&
     (!currentCall.http||[502,503,504].includes(currentCall.http))){
    const failedAt=lastSync
    setTimeout(()=>{
      if(token===requestToken&&waitingHere()&&syncFailures===1&&lastSync===failedAt)refreshSession()
    },1500)
  }`)
 replace('if(callInFlight===currentCall){','clearTimeout(currentCall.timeout)\n  if(callInFlight===currentCall){')
 replace('function refreshSession(){',`let resumePending=null
function resumeDriver(){
 if(!waitingHere()||navigator.onLine===false)return
 const pending=callInFlight
 if(!pending){refreshSession();return}
 if(resumePending===pending)return
 const owner=token
 resumePending=pending
 pending.done.then(()=>{
   if(resumePending!==pending)return
   resumePending=null
   if(owner===token&&waitingHere()&&!pending.verified&&(!pending.http||pending.http<400||[502,503,504].includes(pending.http)))refreshSession()
 })
 if(pending.controller&&Date.now()-pending.started>12000)pending.controller.abort()
}
window.addEventListener('offline',()=>{
 if(waitingHere()){
   $('alert').dataset.syncError='1'
   showReconnecting()
 }
})
function refreshSession(){`)
 replace("refreshSession()\n if(appRole==='passenger'", "if(waitingHere())resumeDriver();else refreshSession()\n if(appRole==='passenger'")
 replace("window.addEventListener('online',refreshSession)","window.addEventListener('online',()=>waitingHere()?resumeDriver():refreshSession())")
 replace('syncMatchingWatch()\n  refreshSession()', 'syncMatchingWatch()\n  if(waitingHere())resumeDriver();else refreshSession()')
 replace("if(recovered){$('alert').textContent='';delete $('alert').dataset.syncError}",`if(recovered){
   $('alert').textContent='';delete $('alert').dataset.syncError
   if(data.online&&!data.trip&&$('nearbyDrivers')?.dataset.state==='error'&&!nearbyRequest)syncNearbyDrivers(true)
 }`)
 return source+"\n;document.documentElement.dataset.driverRecovery='1';\n"
}
const driverClient='/static/3eb4769286acd0f083524220/pilot.js'
const recoveryPath='/driver/__compact-trip-v4/session-1.js'
function withDriverRecovery(handler){
 return {async fetch(request,env,ctx){
   const u=new URL(request.url)
   const next=()=>handler.fetch(request,env,ctx)
   if(u.origin!=='https://app.matiwheels.com'||request.method!=='GET')return next()
   if(u.pathname===recoveryPath){
     const original=new URL(driverClient,u.origin).href
     try{
       const asset=await fetch(original,{redirect:'error'})
       if(!asset.ok)throw Error('Driver asset unavailable')
       const bytes=await asset.arrayBuffer()
       const digest=await crypto.subtle.digest('SHA-256',bytes)
       const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
       if(hash!=='3eb4769286acd0f08352422029ad20df998acc3d5044cb5ea0c2e1501dada6c1')throw Error('Changed asset')
       return new Response(driverRecovery(new TextDecoder().decode(bytes)),{headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
     }catch{return Response.redirect(original,302)}
   }
   if(!['/driver/','/driver/index.html'].includes(u.pathname))return next()
   const response=await next()
   if(response.status!==200||!response.headers.get('Content-Type')?.includes('text/html'))return response
   return new HTMLRewriter().on('script[src="'+driverClient+'"]',{element(e){
     if(!e.hasAttribute('integrity'))e.setAttribute('src',recoveryPath)
   }}).transform(response)
 }}
}
