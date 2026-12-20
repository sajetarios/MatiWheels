// Verification photos never enter shared vehicle media or browser storage.
function reviewNode(host,tag,copy,cls){
  const el=document.createElement(tag)
  if(cls)el.className=cls
  el.textContent=copy
  host.append(el)
  return el
}
function driverReviewPanel(box,c,v){
  const expired=c.privateReview && c.state==='pending' && c.deadline<=Date.now()
  const pending=c.privateReview && c.state==='pending' && !expired
  const title=expired?'Submit fresh documents':pending?'Under review':c.requested?'Verification requested':({
    approved:'Driver approved',correction:'Updates requested',rejected:'Application declined',
    expired:'Verification expired',suspended:'Driver access suspended'
  })[c.state]||'Driver registration saved'
  reviewNode(box,'h1',title).setAttribute('role','status')
  add(box,['Car','Motorcycle','Pedicab'][v]+(c.vehicle?' · '+c.vehicle.number+' · '+c.vehicle.color+' '+c.vehicle.model:''))
  if(c.bodyNumber && c.plateNumber)add(box,'Body number · '+c.bodyNumber)
  if(c.note)add(box,'Administrator feedback · '+c.note)
  if(pending){
    add(box,'Your application is with Super Admin. Check here for a decision. If it is still pending after 30 days, you’ll need to resubmit.')
  }else if(c.state!=='suspended'){
    add(box,'Confirm your identity and vehicle before accepting rides. Your documents go to Super Admin for review.')
    add(box,c.state==='correction'?'Update and resubmit':'Complete verification',()=>driverReviewForm(box,c,v)).className='primary'
  }
  add(box,'Check status',async()=>{if(await call('get')&&!editingApplication&&!t.approved)verificationPanel()})
  modeControl(box)
}
async function reviewJPEG(file){
  if(!file || !/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size>15*1024*1024)
    throw Error('Choose a JPG, PNG or WebP up to 15 MB.')
  const url=URL.createObjectURL(file)
  try{
    const img=new Image()
    img.src=url
    await img.decode()
    const canvas=document.createElement('canvas')
    for(const edge of [1600,1280,1024,900,800]){
      const scale=Math.min(1,edge/Math.max(img.naturalWidth,img.naturalHeight))
      canvas.width=Math.round(img.naturalWidth*scale)
      canvas.height=Math.round(img.naturalHeight*scale)
      if(Math.min(canvas.width,canvas.height)<32)break
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(img,0,0,canvas.width,canvas.height)
      for(const quality of [.84,.70,.54,.42]){
        const data=canvas.toDataURL('image/jpeg',quality).split(',')[1]
        if(data && data.length<=87500)return data
      }
    }
    throw Error('Crop closer to the document and try again.')
  }finally{URL.revokeObjectURL(url)}
}
function driverReviewForm(box,c,v){
  editingApplication=true
  box.replaceChildren()
  const session=token,old=c.privateReview?c.vehicle||{}:{}
  const form=reviewNode(box,'form','','verifyForm')
  form.autocomplete='off'
  reviewNode(form,'h1','Complete verification')
  add(form,'Have your documents ready. Photos stay on this device until you submit. Leaving this form discards your changes.')
  if(c.note)add(form,'Feedback · '+c.note)
  if(t.approved)add(form,'Submitting pauses your driver access until approval.')
  const controls={}, attachments={}
  function field(host,key,label,type='text',value=''){
    const wrap=reviewNode(host,'label',label)
    const options=Array.isArray(type)
    const input=reviewNode(wrap,options?'select':'input','')
    input.name=key
    if(options){
      for(const item of type)reviewNode(input,'option',String(item)).value=String(item)
    }else input.type=type
    input.required=true
    if(value!==''&&value!=null)input.value=String(value)
    controls[key]=input
    return input
  }
  const profile=reviewNode(form,'section','')
  reviewNode(profile,'h2','1 · Driver and vehicle')
  field(profile,'name','Full legal name').maxLength=100
  const vehicle=field(profile,'type','Vehicle type',['Car','Motorcycle','Pedicab'])
  vehicle.selectedIndex=v
  const power=field(profile,'power','Pedicab type',['Motorized','Pedal only'])
  const plate=field(profile,'plate','Plate number','text',c.plateNumber??(old.type!=='Pedicab'?old.number:''))
  const body=field(profile,'body','Pedicab body number','text',c.bodyNumber)
  for(const [key,label] of [['make','Make or builder'],['model','Model'],['year','Year built'],['color','Color']])
    field(profile,key,label,key==='year'?'number':'text',old[key])
  const seats=field(profile,'seats','Passenger seats',[])
  const ownership=field(profile,'ownership','Vehicle ownership',['Owned','Rented','Borrowed'])
  const permit=field(profile,'permit','Operating permit',['Provide permit','Not applicable'])
  if(c.privateReview){
    power.selectedIndex=c.motorized?0:1
    ownership.value=c.ownership
    permit.selectedIndex=c.hasPermit?0:1
  }
  const dates=reviewNode(form,'section','')
  const files=reviewNode(form,'section','')
  const show=(input,on)=>{input.parentElement.hidden=!on;input.disabled=!on}
  const params=()=>({v:vehicle.selectedIndex,ownership:ownership.value,motorized:power.selectedIndex===0,permit:permit.selectedIndex===0})
  function requirements(){
    const a=params(),ped=a.v===2
    show(power,ped);show(body,ped);show(permit,!ped)
    plate.required=!ped||a.motorized
    plate.parentElement.firstChild.nodeValue=plate.required?'Plate number':'Plate number (if issued)'
    const {docs,dates:requiredDates}=driverRequirements(a.v,a)
    dates.replaceChildren()
    reviewNode(dates,'h2','2 · Expiration dates')
    for(const [k,label] of Object.entries(requiredDates))field(dates,k,label,'date',controls[k]?.value)
    files.replaceChildren()
    reviewNode(files,'h2','3 · Photos for private review')
    add(files,'Use clear JPG, PNG or WebP photos up to 15 MB each. Check that the details are readable in each preview.')
    for(const [k,label] of Object.entries(docs)){
      if(!attachments[k]){
        const wrapper=document.createElement('div')
        const input=field(wrapper,k,label,'file')
        input.accept='image/jpeg,image/png,image/webp'
        const status=reviewNode(wrapper,'small','')
        const preview=reviewNode(wrapper,'img','')
        preview.hidden=true
        preview.alt=label
        const item=attachments[k]={wrapper,input}
        input.onchange=async()=>{
          const file=input.files[0]
          item.data=null;preview.hidden=true;status.textContent='Preparing…'
          try{
            const data=await reviewJPEG(file)
            if(file!==input.files[0])return
            item.data=data;preview.src='data:image/jpeg;base64,'+data
            preview.hidden=false
            status.textContent='Ready for review'
          }catch(e){
            if(file!==input.files[0])return
            input.value='';status.textContent=e.message
          }
        }
      }
      const item=attachments[k]
      item.input.parentElement.firstChild.nodeValue=label
      files.append(item.wrapper)
    }
  }
  function choose(){
    const options=[[4,6],[1],[1,2,3,4,5]][vehicle.selectedIndex]
    seats.replaceChildren()
    for(const n of options)reviewNode(seats,'option',String(n)).value=String(n)
    if(vehicle.selectedIndex===v&&options.includes(old.seats))seats.value=String(old.seats)
    requirements()
  }
  vehicle.onchange=choose
  for(const i of [power,ownership,permit])i.onchange=requirements
  choose()
  add(form,'Only Super Admin can review your legal name and photos. Private files are removed on decision and access ends after 30 days. Vehicle details, including your plate or body number, may be shown to matched passengers. Approval lasts up to one year or until the first document expires.')
  const agree=field(form,'consent','I confirm these details are accurate, I have the right to use this vehicle and I consent to this review.','checkbox')
  agree.parentElement.prepend(agree)
  form.addEventListener('change',e=>{if(e.target!==agree)agree.checked=false})
  const status=reviewNode(form,'p','')
  status.setAttribute('role','alert')
  const send=reviewNode(form,'button','Submit for review','primary')
  send.type='submit'
  const cancel=add(form,'Cancel',()=>{editingApplication=false;paint();scrollTo(0,0)})
  cancel.type='button'
  form.onsubmit=async event=>{
    event.preventDefault()
    if(send.disabled||session!==token||!form.isConnected)return
    const a={...params(),images:{},consent:agree.checked}
    const spec=driverRequirements(a.v,a)
    for(const k of ['name','plate','body','make','model','color',...Object.keys(spec.dates)])a[k]=controls[k].value.trim()
    a.year=Number(controls.year.value);a.seats=Number(seats.value)
    for(const [k,label] of Object.entries(spec.docs)){
      if(!attachments[k].data){status.textContent='Finish preparing '+label+'.';return}
      a.images[k]=attachments[k].data
    }
    send.disabled=cancel.disabled=true
    status.textContent='Sending to Super Admin…'
    try{
      await fleetAPI('submitVerification',{revision:c.revision,application:a})
      if(token!==session)return
      editingApplication=false
      box.replaceChildren()
      add(box,'Application submitted. Refreshing status…')
      add(box,'Check status',()=>call('get'))
      await call('get')
      scrollTo(0,0)
    }catch(e){
      status.textContent=e.message
      send.disabled=cancel.disabled=false
    }
  }
  scrollTo(0,0)
}
