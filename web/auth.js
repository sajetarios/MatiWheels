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
  sessionStorage.setItem(welcomeKey,'seen');
  $('welcome').hidden=true;document.body.classList.remove('intro');
  document.querySelector('meta[name="theme-color"]').content='#f2f3f1';
  setMode(next);syncAccount();window.scrollTo(0,0);
 }
 if(!token&&mode==='signin'&&!sessionStorage.getItem(welcomeKey)&&!new URLSearchParams(location.search).has('login')){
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
accountForm.insertAdjacentHTML('afterbegin','<small class="loginRole">'+role+'</small><h1 id="accountTitle"></h1>')
const profiles=document.createElement('fieldset')
profiles.id='signinProfile'
profiles.innerHTML='<legend>Sign in as</legend>'
const requested=new URLSearchParams(location.search).get('profile')
for(const [value,title] of [['auto','Auto'],['passenger','Passenger'],['driver','Driver']]){
 const label=document.createElement('label'),input=document.createElement('input')
 input.type='radio';input.name='signinProfileChoice';input.value=value
 input.checked=value===(['passenger','driver'].includes(requested)?requested:'auto')
 label.append(input,title);profiles.append(label)
}
$('roleBox').before(profiles)
const remember=document.createElement('label')
remember.id='rememberLabel'
remember.innerHTML='<input type="checkbox" id="rememberDevice">Stay signed in for 24 hours on this trusted device'
$('authError').before(remember)
$('repeat').placeholder='Repeat your password'
const glyphs={
 mobile:'<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M10 18h4"/>',
 display:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a8 6 0 0 1 16 0v2Z"/>',
 pass:'<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/>'
}
for(const id of ['display','mobile','pass','repeat','previous']){
 const input=$(id),label=input.labels[0],wrap=document.createElement('div')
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
 remember.hidden=create||location.protocol!=='https:'
 if(create)$('rememberDevice').checked=false
 profiles.hidden=create;profiles.disabled=create
 accountForm.querySelector('.loginRole').textContent=create?(roleChoice()==='driver'?'Driver':'Passenger'):'Passenger & Driver'
 $('accountTitle').textContent=mode==='link'?'Link your profile':create?'Create an account':'Welcome back'
 $('accountPrompt').textContent=create?'Already have an account?':'New to MatiWheels?'
 $('switchAuth').textContent=create?'Sign in':'Create account'
 $('enter').textContent=mode==='link'?'Link profile':create?(roleChoice()==='driver'?'Apply as driver':'Sign up'):'Sign in'
 $('reveal').setAttribute('aria-label',$('pass').type==='password'?'Show password':'Hide password')
 extra.open=false
}
$('accountRole').addEventListener('change',syncAccount)
syncAccount()
new MutationObserver(syncAccount).observe($('newFields'),{attributes:true,attributeFilter:['hidden']})
$('auth').addEventListener('click',e=>{if(e.target.closest('#switchAuth,#reveal'))syncAccount()})
$('linkAccount').addEventListener('click',syncAccount)

 if(!token&&new URLSearchParams(location.search).get('login')==='1'&&mode==='signin')openLogin('signin');
})();
