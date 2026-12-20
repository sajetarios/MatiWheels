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
  const panel=reviewNode(box,'div','','reviewIntro')
  reviewNode(panel,'div','Driver verification','reviewKicker')
  reviewNode(panel,'h1',title).setAttribute('role','status')
  add(panel,['Car','Motorcycle','Pedicab'][v]+(c.vehicle?' · '+c.vehicle.number+' · '+c.vehicle.color+' '+c.vehicle.model:''))
  if(c.bodyNumber && c.plateNumber)add(panel,'Body number · '+c.bodyNumber)
  if(c.note)add(panel,'From the reviewer · '+c.note).className='reviewNotice'
  if(pending){
    add(panel,'Super Admin is reviewing your application. Check back here for updates. If there’s no decision within 30 days, please apply again.')
  }else if(c.state!=='suspended'){
    add(panel,'Before you can accept rides, Super Admin needs to verify your identity and vehicle.')
    if(c.state==='correction'&&c.savedRevision&&c.deadline>Date.now()){
      const needed=Object.keys(c.savedLabels).filter(k=>!c.savedKeys.includes(k)).map(k=>c.savedLabels[k])
      add(panel,needed.length?'Replace only · '+needed.join(', '):'Details only · No new photos needed')
      add(panel,'Saved photos available until '+new Date(c.deadline).toLocaleString('en-PH'))
    }else add(panel,'Have your ID, vehicle photos and documents ready. You can check everything before you send it.')
    add(panel,c.state==='correction'?'Update and resubmit':'Complete verification',()=>driverReviewForm(box,c,v)).className='primary'
  }
  if(t.alertsAvailable&&window.mwAlerts?.verificationStatus){
    const status=add(panel,'Checking phone notifications…')
    status.setAttribute('role','status')
    window.mwAlerts.verificationStatus(status,c.revision)
    add(panel,'Notification settings',()=>window.mwAlerts.verificationSettings())
  }
  add(panel,'Check status',async()=>{if(await call('get')&&!editingApplication&&!t.approved)verificationPanel()})
  modeControl(box)
}
async function reviewJPEG(file){
  if(!file || !/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size>15*1024*1024)
    throw Error('Choose a JPG, PNG or WebP up to 15 MB.')
  const url=URL.createObjectURL(file)
  try{
    const img=new Image()
    img.src=url
    try{await img.decode()}catch{throw Error('This photo won’t open. Choose a different one.')}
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
  const saved=c.state==='correction'&&c.deadline>Date.now()?c.savedKeys||[]:[]
  const session=token,old=c.privateReview?c.vehicle||{}:{}
  const node=reviewNode
  const form=node(box,'form','','verifyForm')
  form.autocomplete='off'
  form.noValidate=true
  const fields={},errors={},attachments={}
  let step=0,dirty=false,sending=false,requirements
  const types=['Car','Motorcycle','Pedicab']
  const steps=['Driver','Vehicle','Photos','Review']
  const titles=['Your details','Vehicle details','Add your photos','Check your details']
  const head=node(form,'div','','reviewHead')
  node(head,'strong','Driver verification')
  const count=node(head,'span','')
  const progress=node(form,'ol','','reviewSteps')
  progress.setAttribute('aria-label','Verification progress')
  const markers=steps.map(name=>node(progress,'li',name))
  const sheet=node(form,'div','','reviewSheet')
  const heading=node(sheet,'h1','')
  heading.tabIndex=-1
  const pages=steps.map(()=>node(sheet,'div','','reviewPage'))
  const [driverPage,vehiclePage,photos,review]=pages

  function action(parent,label,fn,cls){
    const button=node(parent,'button',label,cls)
    button.type='button'
    button.onclick=fn
    return button
  }
  function errorFor(input,parent,hint){
    const error=node(parent,'span','','reviewError')
    error.id='review-error-'+input.name
    errors[input.name]=error
    const ids=[error.id]
    if(hint){
      hint.id='review-hint-'+input.name
      ids.unshift(hint.id)
    }
    input.setAttribute('aria-describedby',ids.join(' '))
  }
  function field(host,key,label,type='text',value='',hint=''){
    const wrap=node(host,'div','','reviewField')
    const title=node(wrap,'label',label)
    const options=Array.isArray(type)
    const input=node(wrap,options?'select':'input','')
    title.htmlFor=input.id='review-'+key
    input.name=key
    if(options){
      for(const item of type)node(input,'option',String(item)).value=String(item)
    }else input.type=type
    input.required=true
    if(value!==''&&value!=null)input.value=String(value)
    fields[key]=input
    errorFor(input,wrap,hint?node(wrap,'span',hint,'reviewHint'):null)
    return input
  }
  function setError(input,message){
    errors[input.name].textContent=message
    if(message)input.setAttribute('aria-invalid','true')
    else input.removeAttribute('aria-invalid')
  }
  function show(input,on){
    input.parentElement.hidden=!on
    input.disabled=!on
    if(!on)setError(input,'')
  }

  if(c.note)node(driverPage,'p','From the reviewer · '+c.note,'reviewNotice')
  if(t.approved)node(driverPage,'p','Sending a new application pauses your driver access until approval.','reviewNotice')
  const fullName=field(driverPage,'name','Full name as shown on your ID')
  fullName.maxLength=100
  fullName.placeholder='e.g. Juan Dela Cruz'
  const group=node(driverPage,'fieldset','','reviewTypes')
  node(group,'legend','What do you drive?')
  const choices=node(group,'div','')
  const radios=types.map((name,index)=>{
    const label=node(choices,'label','')
    const radio=node(label,'input','')
    radio.type='radio'
    radio.name='type'
    radio.value=name
    radio.checked=index===v
    const img=node(label,'img','')
    img.src=artwork[index]
    img.alt=''
    node(label,'span',name)
    return radio
  })
  const power=field(driverPage,'power','Pedicab type',['Motorized','Pedal only'])
  const ownership=field(driverPage,'ownership','Do you own this vehicle?',['Owned','Rented','Borrowed'])
  const ownershipLabels=['I own it','I rent it','I borrow it']
  ownershipLabels.forEach((label,i)=>ownership.options[i].textContent=label)
  const permit=field(driverPage,'permitChoice','Operating permit',['Provide permit','Not applicable'])
  permit.options[0].textContent='I have a permit'
  permit.options[1].textContent='Not required for my vehicle'
  if(c.privateReview){
    power.selectedIndex=c.motorized?0:1
    if(c.ownership)ownership.value=c.ownership
    permit.selectedIndex=c.hasPermit?0:1
  }
  const checklist=node(driverPage,'details','','reviewChecklist')
  const prompt=node(checklist,'summary','')
  const list=node(checklist,'ul','')
  node(driverPage,'p','Nothing is sent until you submit. Leaving this form clears your progress.','reviewHint')

  node(vehiclePage,'p','Use the details on your vehicle documents.','reviewHint')
  const body=field(vehiclePage,'body','Pedicab body number','text',c.bodyNumber)
  const plate=field(vehiclePage,'plate','Plate number','text',c.plateNumber??(old.type!=='Pedicab'?old.number:''))
  body.placeholder='e.g. MT-043'
  plate.placeholder='e.g. ABC 1234'
  for(const input of [body,plate]){
    input.maxLength=20
    input.autocapitalize='characters'
    input.spellcheck=false
  }
  const make=field(vehiclePage,'make','Brand or builder','text',old.make)
  const model=field(vehiclePage,'model','Model','text',old.model)
  make.maxLength=model.maxLength=40
  const pair=node(vehiclePage,'div','','reviewPair')
  const year=field(pair,'year','Year made','text',old.year)
  year.inputMode='numeric'
  year.maxLength=4
  year.placeholder='e.g. 2024'
  const color=field(pair,'color','Color','text',old.color)
  color.placeholder='e.g. Blue'
  color.maxLength=24
  const seats=field(vehiclePage,'seats','Passenger seats',[],'','Do not count the driver’s seat.')

  const tally=node(photos,'div','','reviewTally')
  tally.setAttribute('role','status')
  node(photos,'p','Make sure all text is clear and all four corners of each document are visible. Use JPG, PNG or WebP up to 15 MB each.','reviewHint')
  const files=node(photos,'div','','reviewFiles')
  const photoTips={
    portrait:'Face the camera in good light. Keep your face fully visible.',
    front:'Fit the whole front of your vehicle in the frame.',
    rear:'Make sure the number is easy to read.',
    license:'Show your name, photo and expiry date.',
    identity:'Use a valid ID with your name and photo.',
    authority:'Show the owner’s written permission to use this vehicle.'
  }
  const dateFor={license:'licenseUntil',registration:'registrationUntil',insurance:'insuranceUntil',permit:'permitUntil'}
  const params=()=>({
    v:radios.findIndex(input=>input.checked),ownership:ownership.value,
    motorized:!radios[2].checked||power.selectedIndex===0,
    permit:radios[2].checked||permit.selectedIndex===0
  })
  function updateCount(){
    const items=Object.keys(requirements.docs)
    const ready=items.filter(key=>attachments[key]?.data||attachments[key]?.saved).length
    tally.textContent=ready+' of '+items.length+' photos ready'
  }
  function photoCard(key,label){
    const wrapper=node(files,'div','','reviewFile')
    node(wrapper,'h2',label)
    const hint=photoTips[key]&&node(wrapper,'p',photoTips[key],'reviewHint')
    const preview=action(wrapper,'',()=>{
      const large=preview.classList.toggle('expanded')
      preview.setAttribute('aria-expanded',String(large))
    },'reviewPreview')
    preview.hidden=true
    preview.setAttribute('aria-label','Enlarge or shrink '+label)
    const image=node(preview,'img','')
    image.alt=label
    const row=node(wrapper,'div','','reviewFileRow')
    const pick=node(row,'label','','reviewPick')
    const caption=node(pick,'span','Add photo')
    const input=node(pick,'input','')
    input.type='file'
    input.name=key
    input.required=true
    input.accept='image/jpeg,image/png,image/webp'
    input.setAttribute('aria-label','Add photo for '+label)
    fields[key]=input
    const remove=action(row,'Remove',()=>{
      clear()
      input.focus()
    },'reviewRemove')
    remove.setAttribute('aria-label','Remove '+label)
    remove.hidden=true
    const status=node(wrapper,'span','','reviewFileStatus')
    status.setAttribute('role','status')
    errorFor(input,wrapper,hint)
    const date=dateFor[key]
    if(requirements.dates[date])field(wrapper,date,requirements.dates[date]+' date','date')
    const item={wrapper,input,data:null,clear,preparing:false}
    item.saved=saved.includes(key)&&(params().v===v||['portrait','identity','license'].includes(key))
    function showSaved(){
      input.required=!item.saved
      if(item.saved){
        caption.textContent='Replace'
        input.setAttribute('aria-label','Replace saved photo for '+label)
        status.textContent='On file · No upload needed'
        wrapper.classList.add('ready')
      }else if(c.savedLabels?.[key])status.textContent='Replacement required'
    }
    showSaved()
    function clear(){
      input.value=''
      item.data=null
      item.preparing=false
      image.removeAttribute('src')
      preview.hidden=remove.hidden=true
      preview.classList.remove('expanded')
      preview.setAttribute('aria-expanded','false')
      wrapper.classList.remove('ready')
      caption.textContent='Add photo'
      input.setAttribute('aria-label','Add photo for '+label)
      status.textContent=''
      showSaved()
      setError(input,'')
      agree.checked=false
      updateCount()
    }
    input.onchange=async()=>{
      const file=input.files[0]
      if(!file){clear();return}
      item.data=null
      item.preparing=true
      preview.hidden=true
      image.removeAttribute('src')
      wrapper.classList.remove('ready')
      remove.hidden=false
      status.textContent='Preparing photo…'
      setError(input,'')
      updateCount()
      try{
        const data=await reviewJPEG(file)
        if(file!==input.files[0]||!wrapper.isConnected)return
        item.data=data
        item.preparing=false
        image.src='data:image/jpeg;base64,'+data
        preview.hidden=false
        wrapper.classList.add('ready')
        caption.textContent='Replace'
        input.setAttribute('aria-label','Replace photo for '+label)
        status.textContent='Photo ready. Tap to check it.'
        setError(input,'')
        updateCount()
      }catch(e){
        if(file!==input.files[0]||!wrapper.isConnected)return
        clear()
        setError(input,e.message)
      }
    }
    return item
  }
  let selectedVehicle=v
  function configure(vehicleChanged=false){
    const a=params(),ped=a.v===2
    show(power,ped)
    show(body,ped)
    show(permit,!ped)
    plate.required=a.motorized
    plate.labels[0].textContent=plate.required?'Plate number':'Plate number (if issued)'
    setError(plate,'')
    make.placeholder=['e.g. Toyota','e.g. Honda','e.g. Local builder’s name'][a.v]
    model.placeholder=['e.g. Vios','e.g. Click 125','e.g. Sidecar'][a.v]
    if(vehicleChanged){
      selectedVehicle=a.v
      const options=[[4,6],[1],[1,2,3,4,5]][a.v]
      seats.replaceChildren()
      for(const n of options)node(seats,'option',n+(n===1?' passenger':' passengers')).value=String(n)
      if(a.v===v&&options.includes(old.seats))seats.value=String(old.seats)
    }
    requirements=driverRequirements(a.v,a)
    const {docs}=requirements
    prompt.textContent='What to prepare · '+Object.keys(docs).length+' photos'
    list.replaceChildren()
    // Drop irrelevant files immediately. A different vehicle needs fresh vehicle evidence.
    for(const [key,item] of Object.entries(attachments)){
      if(!docs[key]||(vehicleChanged&&!['portrait','identity','license'].includes(key))){
        item.clear()
        item.wrapper.remove()
        delete attachments[key]
        delete fields[key]
        delete fields[dateFor[key]]
      }
    }
    for(const [key,label] of Object.entries(docs)){
      node(list,'li',label)
      const item=attachments[key]??=photoCard(key,label)
      files.append(item.wrapper)
    }
    updateCount()
  }
  const summary=node(review,'div','','reviewSummary')
  const privacy=node(review,'div','','reviewPrivacy')
  node(privacy,'h2','Who can see my information?')
  node(privacy,'p','Only Super Admin can review your legal name and photos. For corrections, we keep unflagged photos encrypted until approval, rejection or the original 30-day deadline. Returning an application removes flagged photos.')
  node(privacy,'p','Matched passengers may see your vehicle details, including the plate or body number. Approval lasts one year or until a document expires, whichever comes first.')
  if(t.approved)node(review,'p','Your driver access will pause until Super Admin approves this update.','reviewNotice')
  const agreeLine=node(review,'label','','reviewAgree')
  const agree=node(agreeLine,'input','')
  agree.type='checkbox'
  agree.name='consent'
  agree.required=true
  node(agreeLine,'span','My details are correct. I have permission to use this vehicle and agree to this review and reuse of saved photos for corrections.')
  errorFor(agree,review)
  function buildSummary(){
    summary.replaceChildren()
    const a=params()
    const groups=[
      [['Full name',fullName.value.trim()],['Vehicle type',types[a.v]],['Pedicab type',a.v===2&&power.value],['Ownership',a.ownership]],
      [['Body number',a.v===2&&body.value.trim()],['Plate number',plate.value.trim()||'None issued'],
       ['Brand or builder',make.value.trim()],['Model',model.value.trim()],['Year made',year.value],
       ['Color',color.value.trim()],['Passenger seats',seats.value],['Permit',a.permit?'Provided':'Not applicable']],
      [['Photos',tally.textContent],...Object.entries(requirements.dates).map(([key,label])=>[label,
        new Date(fields[key].value+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})])]
    ]
    groups.forEach((rows,index)=>{
      const block=node(summary,'div','','reviewGroup')
      const top=node(block,'div','','reviewGroupTitle')
      node(top,'h2',steps[index])
      action(top,'Edit',()=>openStep(index),'reviewEdit').setAttribute('aria-label','Edit '+steps[index].toLowerCase())
      const dl=node(block,'dl','')
      for(const [label,value] of rows){
        if(!value)continue
        node(dl,'dt',label)
        node(dl,'dd',value)
      }
    })
  }
  const alert=node(sheet,'p','','reviewError')
  alert.setAttribute('role','alert')
  const actions=node(sheet,'div','','reviewActions')
  const back=action(actions,'Back',()=>openStep(step-1),'reviewBack')
  const next=action(actions,'Continue',advance,'reviewNext')
  const send=node(actions,'button','Submit for review','reviewNext')
  send.type='submit'
  action(sheet,'Cancel',()=>{
    if(sending||(dirty&&!confirm('Discard your changes and photos? You’ll need to start again.')))return
    editingApplication=false
    paint()
    scrollTo(0,0)
  },'reviewCancel')
  function openStep(index){
    if(sending)return
    step=index
    if(step===3)buildSummary()
    count.textContent='Step '+(step+1)+' of 4'
    markers.forEach((mark,i)=>{
      mark.classList.toggle('done',i<step)
      if(i===step)mark.setAttribute('aria-current','step')
      else mark.removeAttribute('aria-current')
      pages[i].hidden=i!==step
    })
    heading.textContent=titles[step]
    heading.setAttribute('aria-label',count.textContent+' · '+titles[step])
    back.hidden=step===0
    next.hidden=step===3
    send.hidden=step!==3
    next.textContent=step===2?'Review details':'Continue'
    alert.textContent=''
    heading.focus({preventScroll:true})
    scrollTo(0,0)
  }

  function problem(input){
    const key=input.name,value=input.value.trim()
    if(input===agree)return agree.checked?'':'Confirm your details before submitting.'
    if(input.type==='file'){
      const item=attachments[key]
      if(item.preparing)return 'Wait for the photo to finish preparing.'
      return item.data||item.saved?'':errors[key].textContent||'Add a photo to continue.'
    }
    if(input.type==='date'){
      if(!value)return 'Enter the expiry date from your document.'
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<localDay(Date.now()))return 'Use a document that is still valid today.'
      return ''
    }
    if(!value&&key==='name')return 'Enter your full name as it appears on your ID.'
    if(!value)return input.required?'Enter your '+input.labels[0].textContent.toLowerCase()+'.':''
    if(key==='year'){
      const max=new Date().getUTCFullYear()+1
      if(!/^\d{4}$/.test(value)||Number(value)<1900||Number(value)>max)return 'Use a year from 1900 to '+max+'.'
    }
    if(['plate','body'].includes(key)&&(!/^[a-z0-9]+(?:[ -][a-z0-9]+)*$/i.test(value)||!/[0-9]/.test(value)))
      return 'Include at least one digit. Use letters, numbers, spaces or hyphens.'
    if(['color','name'].includes(key)&&value.length<2)return 'Enter at least two characters.'
    if(/[\p{Cc}\p{Cf}<>]/u.test(value))return 'Remove special symbols and try again.'
    return ''
  }
  function validPage(index){
    let first
    for(const input of pages[index].querySelectorAll('input:not([type=radio]),select')){
      if(input.disabled)continue
      const message=problem(input)
      setError(input,message)
      if(message&&!first)first=input
    }
    if(!first)return true
    if(index!==step)openStep(index)
    alert.textContent='Check the highlighted fields to continue.'
    first.focus({preventScroll:true})
    first.scrollIntoView({block:'center'})
    return false
  }
  function advance(){
    if(!sending&&step<3&&validPage(step))openStep(step+1)
  }
  function changed(event){
    dirty=true
    const input=event.target
    alert.textContent=''
    if(input!==agree)agree.checked=false
    if(errors[input.name])setError(input,'')
  }
  form.addEventListener('input',changed)
  form.addEventListener('change',event=>{
    changed(event)
    const input=event.target
    if(input.name==='type'){
      if(Object.values(attachments).some(item=>item.data||item.preparing)&&
        !confirm('Change vehicle type? You’ll need to add the vehicle photos and documents again.')){
        radios[selectedVehicle].checked=true
        return
      }
      configure(true)
    }
    if([power,ownership,permit].includes(input))configure()
  })
  form.onsubmit=async event=>{
    event.preventDefault()
    if(sending||session!==token||!form.isConnected)return
    if(step<3){advance();return}
    for(let index=0;index<4;index++)if(!validPage(index))return
    const a={...params(),images:{},consent:agree.checked}
    for(const key of ['name','plate','make','model','color',...Object.keys(requirements.dates)])
      a[key]=fields[key].value.trim()
    a.body=a.v===2?body.value.trim():''
    a.year=Number(year.value)
    a.seats=Number(seats.value)
    a.allowReuse=true
    for(const key of Object.keys(requirements.docs))if(attachments[key].data)a.images[key]=attachments[key].data
    sending=true
    form.setAttribute('aria-busy','true')
    const buttons=form.querySelectorAll('button')
    for(const button of buttons)button.disabled=true
    agree.disabled=true
    send.textContent='Sending…'
    alert.textContent=''
    try{
      await fleetAPI('submitVerification',{revision:c.revision,application:a})
      if(token!==session||!form.isConnected)return
      editingApplication=false
      box.replaceChildren()
      add(box,'Application submitted. Refreshing status…')
      add(box,'Check status',()=>call('get'))
      await call('get')
      scrollTo(0,0)
    }catch(e){
      if(token!==session||!form.isConnected)return
      sending=false
      form.removeAttribute('aria-busy')
      for(const button of buttons)button.disabled=false
      agree.disabled=false
      send.textContent='Submit for review'
      alert.textContent=e.message||'Couldn’t send the application. Check your connection and try again.'
    }
  }
  configure(true)
  openStep(0)
}
