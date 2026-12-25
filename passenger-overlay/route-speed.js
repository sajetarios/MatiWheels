function speedPassengerRoutes(js){
 const edit=(from,to)=>{
  if(js.split(from).length!==2)throw Error('Unexpected passenger script')
  js=js.replace(from,()=>to)
 }
 edit('let bookingPreview=null,showQuotedRoad=()=>{}',`let bookingPreview=null,showQuotedRoad=()=>{}
let roadFlight=null
function quoteRoad(fields){
 const {pickupNote,previewOnly=false,...route}=fields
 const key=JSON.stringify([route,previewOnly])
 if(roadFlight?.session===token&&roadFlight.key===key&&roadFlight.note===(pickupNote||''))return roadFlight.promise
 const flight={key,session:token,note:pickupNote||'',promise:fleetAPI('fareQuote',fields)}
 roadFlight=flight
 const clear=()=>{if(roadFlight===flight)roadFlight=null}
 flight.promise.then(clear,clear)
 return flight.promise
}`)
 edit("await fleetAPI('fareQuote',{...selection(choice),pin:draft,consent:true,includePath:true})","await quoteRoad({...selection(choice),pin:draft,consent:true,includePath:true})")
 edit("await fleetAPI('fareQuote',{...ride,pin:draft,consent:true,includePath:true,previewOnly})","await quoteRoad({...ride,pin:draft,consent:true,includePath:true,previewOnly})")
 edit('clearTimeout(roadTimer)\n   roadButton.disabled=false','clearTimeout(roadTimer);roadTimer=null\n   roadButton.disabled=false')
 edit('roadTimer=setTimeout(()=>{if(expected===roadSeq)return loadRoad()},350)',"roadTimer=setTimeout(()=>{roadTimer=null;if(expected===roadSeq)return loadRoad()},350)")
 edit('clearTimeout(roadTimer)\n  const ok=', 'clearTimeout(roadTimer);roadTimer=null\n  const ok=')
 edit('step=i;render();bookingView();resetPanel()',`step=i;render();bookingView()
  if(step>0&&roadTimer!==null){
   clearTimeout(roadTimer);roadTimer=null
   loadRoad()
  }`)
 edit(" $('go').addEventListener('click',e=>{\n  if(t?.trip||step===2", " $('go').style.touchAction='manipulation'\n $('go').addEventListener('click',e=>{\n  if(t?.trip||step===2")
 edit('if(!go.disabled&&!group){','if(step===2&&!go.disabled&&!group){')
 edit('app.dataset.booking=step',"if(app.dataset.booking!==String(step))app.dataset.booking=step")
 edit("if(step<2)$('go').textContent=step?'Choose a ride':'Confirm route'",`if(step<2){
   const label=step?'Choose a ride':'Confirm route'
   if($('go').textContent!==label)$('go').textContent=label
  }`)
 return js
}
