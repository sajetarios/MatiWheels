// Shared access to both modes.
(()=>{
 const role=document.documentElement.dataset.role==='driver'?'Driver':'Passenger';
 const welcomeKey='mw'+role+'Welcome';
 $('login').insertAdjacentHTML('afterbegin',`<div id="welcome" hidden>
 <div><h1>Ride or drive<br>in Mati City<span>.</span></h1></div>
 <div class="showcar"><img width="1180" height="590" fetchpriority="high" src="/passenger/cityride.webp" alt="MatiWheels vehicle illustration"></div>
 <div class="start"><div id="begin" role="slider" tabindex="0" aria-label="Slide to get started" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="mwSlideLabel">Slide to get started</span><span class="mwThumb" aria-hidden="true"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></span></div>
 <button id="existing" type="button">Already have an account? <strong>Sign in</strong></button></div></div>`);
 function openLogin(next){
  try{sessionStorage.setItem(welcomeKey,'seen')}catch{}
  $('welcome').hidden=true;document.body.classList.remove('intro');
  document.querySelector('meta[name="theme-color"]').content='#ffffff';
  setMode(next);syncAccount();window.scrollTo(0,0);
 }
 let seenWelcome=false;
 try{seenWelcome=!!sessionStorage.getItem(welcomeKey)}catch{}
 if(!document.documentElement.dataset.official&&!token&&mode==='signin'&&!seenWelcome&&!new URLSearchParams(location.search).has('login')){
  document.body.classList.add('intro');$('welcome').hidden=false;
  document.querySelector('meta[name="theme-color"]').content='#f4f5f1';
 }
 const slider=$('begin'),thumb=slider.querySelector('.mwThumb');
 let pointer=null,origin=0,value=0,done=false;
 const travel=()=>Math.max(1,slider.clientWidth-thumb.offsetWidth-12);
 function progress(n){value=Math.max(0,Math.min(100,n));slider.style.setProperty('--travel',(value*travel()/100)+'px');slider.setAttribute('aria-valuenow',String(Math.round(value)));}
 function finish(){if(done)return;done=true;openLogin('signup');}
 slider.addEventListener('pointerdown',e=>{
  if(done||pointer!==null||e.button!==0)return;
  const left=slider.getBoundingClientRect().left;
  if(e.clientX-left>thumb.offsetWidth+16)return;
  pointer=e.pointerId;origin=e.clientX;slider.classList.add('dragging');
  slider.setPointerCapture(pointer);e.preventDefault();
 });
 slider.addEventListener('pointermove',e=>{if(e.pointerId===pointer){progress((e.clientX-origin)/travel()*100);e.preventDefault();}});
 slider.addEventListener('pointerup',e=>{if(e.pointerId!==pointer)return;progress((e.clientX-origin)/travel()*100);pointer=null;slider.classList.remove('dragging');if(value>=90)finish();else progress(0);});
 function cancel(e){if(e.pointerId!==pointer)return;pointer=null;slider.classList.remove('dragging');progress(0);}
 slider.addEventListener('pointercancel',cancel);slider.addEventListener('lostpointercapture',cancel);
 slider.addEventListener('keydown',e=>{
  if(['End','Enter',' '].includes(e.key)){e.preventDefault();progress(100);finish();}
  else if(e.key==='ArrowRight'||e.key==='ArrowUp'){e.preventDefault();progress(value+10);if(value>=100)finish();}
  else if(e.key==='ArrowLeft'||e.key==='ArrowDown'||e.key==='Home'){e.preventDefault();progress(e.key==='Home'?0:value-10);}
 });
 $('existing').onclick=()=>openLogin('signin');
const accountForm=$('auth').querySelector('section')
accountForm.insertAdjacentHTML('afterbegin','<small class="loginRole">'+role+'</small><h1 id="accountTitle"></h1><p id="signupIntro" hidden></p>')
const profiles=document.createElement('fieldset')
profiles.id='signinProfile'
profiles.innerHTML='<legend>Sign in as</legend>'
const roleIcons={
 auto:'<circle cx="9" cy="6.5" r="3.5"/><path d="M2 20v-1.5a7 6 0 0 1 10-5.4M15 7h7l-2.5-2.5M22 7l-2.5 2.5M22 17h-7l2.5-2.5M15 17l2.5 2.5"/>',
 passenger:'<circle cx="12" cy="7" r="4.5"/><path d="M3.5 21v-1.5a8.5 6 0 0 1 17 0V21z"/>',
 driver:'<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/><path d="M2 11h7m6 0h7M12 15v7"/>'
}
const icon=paths=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+paths+'</svg>'
const requested=new URLSearchParams(location.search).get('profile')
for(const [value,title] of [['auto','Auto'],['passenger','Passenger'],['driver','Driver']]){
 const label=document.createElement('label'),input=document.createElement('input')
 input.type='radio';input.name='signinProfileChoice';input.value=value
 input.checked=value===(['passenger','driver'].includes(requested)?requested:'auto')
 label.append(input)
 label.insertAdjacentHTML('beforeend',icon(roleIcons[value]))
 label.append(title);profiles.append(label)
}
$('roleBox').before(profiles)
const remember=document.createElement('label')
remember.id='rememberLabel'
remember.htmlFor='rememberDevice'
remember.innerHTML='<span>Keep me signed in<span id="trustDuration">30 days on this device. Renews with use.</span></span><input type="checkbox" role="switch" id="rememberDevice" aria-label="Keep me signed in" aria-describedby="trustDuration"><span class="trustTrack" aria-hidden="true"></span>'
$('authError').before(remember)
$('repeat').placeholder='Repeat your password'
const glyphs={
 mobile:'<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M10 18h4"/>',
 signupEmail:'<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>',
 display:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 6 0 0 1 16 0v2Z"/>',
 pass:'<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/>'
}
for(const id of ['display','mobile','signupEmail','pass','repeat','previous']){
 if(id==='previous'&&document.documentElement.dataset.official)continue
 const input=$(id);if(!input)continue
 const label=input.labels[0],wrap=document.createElement('div')
 const item=id==='pass'?input.parentElement:input
 wrap.className='mwField'
 label.before(wrap);wrap.append(label,item)
 label.htmlFor=id
 if(label.querySelector('small'))wrap.after(label.querySelector('small'))
 wrap.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24">'+(glyphs[id]||glyphs.pass)+'</svg>')
}
$('switchAuth').before(Object.assign(document.createElement('span'),{id:'accountPrompt'}))
const extra=document.createElement('details')
extra.id='helpLogin'
extra.innerHTML='<summary>Account help</summary><p>Choose Passenger or Driver to open that profile directly. Auto asks you to choose when both profiles match. To add another profile, create it with the same number, then verify its password when switching.</p>'
$('auth').after(extra)
$('linkAccount').style.display='none';extra.append($('install'),document.querySelector('#login>small'))
function syncAccount(){
 const create=mode!=='signin'
 $('login').classList.toggle('signInView',!create)
 remember.hidden=create||location.protocol!=='https:'
 if(create)$('rememberDevice').checked=false
 profiles.hidden=create;profiles.disabled=create
 accountForm.querySelector('.loginRole').textContent=create?(roleChoice()==='driver'?'Driver':'Passenger'):'Passenger & Driver'
 const signup=mode==='signup', isDriver=roleChoice()==='driver'
 $('accountTitle').textContent=mode==='link'?'Link your profile':signup?(isDriver?'Become a MatiWheels driver':'Ride with MatiWheels'):document.documentElement.dataset.official?'Welcome to MatiWheels.':'Welcome back'
 $('signupIntro').hidden=!signup
 $('signupIntro').textContent=isDriver?'Choose your vehicle type to start your driver application.':'Create a passenger account to explore rides around Mati City.'
 if(rentalIntent&&!isDriver){$('accountTitle').textContent=rentalIntent==='owner'?'List your car':'Rent a car';$('signupIntro').textContent='Create a MatiWheels account to manage cars and reservations.';if(!signup)$('accountTitle').textContent='Sign in for car rentals'}
 $('driverPrivacy').hidden=!isDriver
 $('launchNote').hidden=!signup
 if(!signup)$('registrationInfo').querySelector('details').open=false
 $('accountPrompt').textContent=create?'Already have an account?':'New to MatiWheels?'
 $('switchAuth').textContent=create?'Sign In':'Create an Account'
 $('enter').textContent=mode==='link'?'Link profile':create?(roleChoice()==='driver'?'Create driver account':'Create passenger account'):'Sign In'
 const masked=$('pass').type==='password'
 $('reveal').setAttribute('aria-label',masked?'Show password':'Hide password')
 $('reveal').innerHTML=icon('<path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/>'+(masked?'':'<path d="M3 3l18 18"/>'))
 extra.open=false
}
$('accountRole').addEventListener('change',syncAccount)
syncAccount()
new MutationObserver(syncAccount).observe($('newFields'),{attributes:true,attributeFilter:['hidden']})
$('auth').addEventListener('click',e=>{if(e.target.closest('#switchAuth,#reveal'))syncAccount()})
$('linkAccount').addEventListener('click',syncAccount)

 if(!token&&!redirectingSession&&new URLSearchParams(location.search).get('signup')==='1'){
  openLogin('signup')
  history.replaceState(null,'',location.pathname)
 }
 if(!token&&new URLSearchParams(location.search).get('login')==='1'&&mode==='signin')openLogin('signin');

 // The stylesheet precedes this blocking script. Keep the retry screen if it failed.
 if(getComputedStyle(document.documentElement).getPropertyValue('--mw-auth-ready').trim()==='1'){
  window.mwAuthReady=true;
 }else if($('mwBoot')){
  $('mwBoot').querySelector('span').textContent='Unable to load the sign-in screen.';
 }
})();
