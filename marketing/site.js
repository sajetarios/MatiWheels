// Accessible mobile navigation; no tracking, storage, or network requests.
const menu = document.querySelector(".menu-toggle");
const nav = document.querySelector("#main-navigation");
if (menu && nav) {
  const close = () => {
    nav.classList.remove("is-open");
    menu.setAttribute("aria-expanded", "false");
    menu.setAttribute("aria-label", "Open navigation");
  };
  menu.addEventListener("click", () => {
    const open = menu.getAttribute("aria-expanded") !== "true";
    nav.classList.toggle("is-open", open);
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  });
  nav.addEventListener("click", (event) => {
    if (event.target.closest("a")) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}
document.addEventListener("click", event => {
  if (event.target.closest('a[href="#install"]')) document.querySelector("#install").open = true;
  if (nav && menu && !nav.contains(event.target) && !menu.contains(event.target) && nav.classList.contains("is-open")) menu.click();
});
function showInstallHelp() {
  if (location.hash === "#install") document.querySelector("#install").open = true;
}
window.addEventListener("hashchange", showInstallHelp);
showInstallHelp();

// The controls are optional. Without JS, every ride remains readable.
const stage = document.querySelector(".mw-stage");
if (stage) {
  const slides = [...stage.querySelectorAll("article")];
  const options = [...document.querySelectorAll(".mw-options button")];
  const arrows = document.querySelector(".mw-nav");
  let current = 0;
  function selectRide(index) {
    current = (index + slides.length) % slides.length;
    slides.forEach((slide, i) => {
      slide.hidden = i !== current;
      options[i].setAttribute("aria-pressed", String(i === current));
    });
    document.querySelector(".to-fares").textContent = "Estimate " + ["car","pedicab","motorcycle"][current] + " fare ↓";
    stage.dispatchEvent(new CustomEvent("ridechange",{detail:current}));
    stage.classList.remove("running");
    void stage.offsetWidth;
    stage.classList.add("running");
  }
  options.forEach((button, index) => {
    button.addEventListener("click", () => selectRide(index));
    button.addEventListener("keydown", event => {
      if (!["ArrowRight", "ArrowLeft"].includes(event.key)) return;
      event.preventDefault();
      selectRide(index + (event.key === "ArrowRight" ? 1 : -1));
      options[current].focus();
    });
  });
  arrows.firstElementChild.onclick = () => selectRide(current - 1);
  arrows.lastElementChild.onclick = () => selectRide(current + 1);
  let origin;
  stage.addEventListener("pointerdown", event => {
    origin = event.isPrimary && !event.target.closest("a") ? event : null;
    if (origin) stage.setPointerCapture(event.pointerId);
  });
  stage.addEventListener("pointercancel", () => origin = null);
  stage.addEventListener("pointerup", event => {
    if (!origin || origin.pointerId !== event.pointerId) return;
    const dx = event.clientX - origin.clientX;
    if (Math.abs(dx) > Math.max(45, 1.5 * Math.abs(event.clientY - origin.clientY))) {
      selectRide(current + (dx < 0 ? 1 : -1));
    }
    origin = null;
  });
  selectRide(0);
  arrows.hidden = options[0].parentElement.hidden = false;

  const demo = document.querySelector(".mw-demo");
  const example = demo.querySelector(".mw-example");
  const features = [...document.querySelectorAll(".mw-plan details")];
  let favorite = false;

  function previewFeature(index) {
    const labels = ["Route preview", "Sample driver", "Group ride", "Three ways to ride"];
    const images = [[0], [0], [0, 0], [0, 1, 2]][index];
    const title = document.createElement("strong");
    title.textContent = labels[index];
    example.replaceChildren(...images.map(i => options[i].querySelector("img").cloneNode()), title);
    const controls = document.createElement("div");
    controls.className = "mw-controls";
    function action(label, handler) {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = handler;
      controls.append(button);
      return button;
    }
    if (index === 1) {
      const update = () => {
        save.setAttribute("aria-pressed", String(favorite));
        save.textContent = favorite ? "♥  Saved" : "♡  Save favorite";
      };
      const save = action("", () => { favorite = !favorite; update(); });
      update();
    } else if (index === 2 || index === 3) {
      action(index === 2 ? "Estimate group fare ↑" : "Compare fares ↑", () => {
        if(index === 2) selectRide(0);
        document.querySelector('#people').value = index === 2 ? 10 : 1;
        document.querySelector('#people').dispatchEvent(new Event('input'));
        if(index===3)document.querySelector('#compare').open=true;
        document.querySelector('#fareHeading').focus({preventScroll:true});
        document.querySelector('#fares').scrollIntoView();
      });
    } else {
      action("Replay route ↻", () => {
        const route = demo.querySelector(".mw-route");
        route.replaceWith(route.cloneNode());
      });
    }
    if (index || !matchMedia("(prefers-reduced-motion: reduce)").matches) example.append(controls);
    demo.classList.toggle("expanded", index !== 0);
    for (const node of [example, demo.querySelector(".mw-route")]) {
      node.getAnimations().forEach(animation => { animation.cancel(); animation.play(); });
    }
  }
  previewFeature(0);
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.querySelectorAll(".mw-slide:not([hidden]) img, .mw-route")
          .forEach(el => el.getAnimations().forEach(a => { a.cancel(); a.play(); }));
        observer.unobserve(entry.target);
      }
    }, {threshold: 0.28});
    observer.observe(stage);
    observer.observe(demo);
  }
  features.forEach(item => item.addEventListener("toggle", () => {
    if (item.open) features.forEach(other => { if (other !== item) other.open = false; });
    previewFeature(Math.max(0, features.findIndex(other => other.open)));
  }));
}

// Shared eight-tier fare arithmetic. A matrix is not an approved tariff until reviewed and activated.
(() => {
  "use strict";
  const tiers = Object.freeze([
    [5000, 5999, 1500, 200],
    [6000, 7999, 2000, 300],
    [8000, 8999, 2000, 400],
    [9000, 9999, 2000, 500],
    [10000, 12499, 2000, 600],
    [12500, 14999, 2000, 700],
    [15000, 17499, 2500, 800],
    [17500, 20000, 3000, 900],
  ].map(row => Object.freeze(row)));
  function validMatrix(rows) {
    return Array.isArray(rows) && rows.length===8 && rows.every((r,i)=>
      Array.isArray(r) && r.length===4 && r.every(x=>Number.isSafeInteger(x)&&x>=0&&x<=100000) &&
      r[0]>0 && r[0]<=r[1] && r[2]>0 && (i===0 || r[0]===rows[i-1][1]+1));
  }
  function quote(fuelCents, meters, rules = {}) {
    if (!Number.isSafeInteger(fuelCents) || !Number.isSafeInteger(meters) ||
        meters <= 0 || meters > 500000) return null;
    const rows=rules.matrix??tiers;
    if(!validMatrix(rows))return null;
    const index = rows.findIndex(([lo, hi]) => fuelCents >= lo && fuelCents <= hi);
    if (index < 0) return null;
    const [, , baseCents, perKmCents] = rows[index];
    const extraMeters = Math.max(0, meters - 3000);
    // Calculate in integer centavos, with the explicitly approved distance rule.
    const rounding = rules.rounding || "prorate", basis = rules.basis || "trip", riders = rules.riders ?? 1;
    if (!["prorate","started-km","completed-km"].includes(rounding) ||
        !["trip","passenger"].includes(basis) || !Number.isInteger(riders) || riders < 1 || riders > 5) return null;
    const units = rounding === "started-km" ? Math.ceil(extraMeters/1000) :
      rounding === "completed-km" ? Math.floor(extraMeters/1000) : extraMeters/1000;
    const extraCents = Math.round(units * perKmCents);
    const multiplier = basis === "passenger" ? riders : 1;
    return { tier: index + 1, baseCents, perKmCents, extraMeters, extraCents,
      fareCents: (baseCents + extraCents) * multiplier };
  }
  // Rates are centavos. Round the combined distance charge once.
  function roadQuote(p, meters, minutes) {
    const {vehicle,baseCents,includedMeters,perKmCents,thresholdMeters,
      laterKmCents,minuteCents}=p;
    const valid=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
    if (![0,1].includes(vehicle) || !valid(meters,1,200000) || !valid(minutes,1,1440) ||
        !valid(baseCents,1,100000) || !valid(includedMeters,0,199999) ||
        !valid(perKmCents,1,100000) || !valid(minuteCents,0,100000) ||
        !valid(thresholdMeters,includedMeters+1,200000) || !valid(laterKmCents,1,100000)) return null;
    const first=Math.max(0,Math.min(meters,thresholdMeters)-includedMeters);
    const later=Math.max(0,meters-thresholdMeters);
    const extraCents=Math.round((first*perKmCents+later*laterKmCents)/1000);
    const timeCents=minutes*minuteCents;
    return {model:"road",baseCents,extraCents,timeCents,minutes,includedMeters,
      perKmCents,thresholdMeters,laterKmCents,minuteCents,fareCents:baseCents+extraCents+timeCents};
  }
  globalThis.MWTariffPreview = Object.freeze({ tiers, quote, validMatrix, roadQuote });
})();

;(()=>{
const matrix=globalThis.MWTariffPreview;
const integer=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
function check(ok,message){if(!ok)throw new Error(message || 'Check the trip details.');}
function allocate(n,available,prices,percent){
  check(integer(n,7,24)&&integer(percent,0,100));
  const plans=[];
  for(let small=0;small<=Math.min(6,available[4]);small++){
    const large=Math.max(0,Math.ceil((n-small*4)/6));
    if(large>available[6]||small*4>=n+4)continue;
    const seats=[...Array(small).fill(4),...Array(large).fill(6)];
    plans.push({seats,total:small*prices[4]+large*prices[6],empty:small*4+large*6-n});
  }
  const best=plans.sort((a,b)=>a.total-b.total||a.seats.length-b.seats.length||a.empty-b.empty)[0];
  check(best,"Not enough cars for the whole group. No cars reserved. Try again shortly.");
  let gross=0,discount=0,remaining=n;
  const cars=best.seats.map((size,i)=>{
    const passengers=Math.min(size,Math.ceil(remaining/(best.seats.length-i)));
    remaining-=passengers;
    gross+=prices[size];
    const subsidy=Math.round(gross*percent/100)-discount;
    discount+=subsidy;
    return {size,passengers,subsidy,cents:prices[size]-subsidy};
  });
  return {cars,gross,discount,percent,total:gross-discount};
}

function pilotPolicy(vehicle, saved) {
  if(vehicle===2){
    const fuelCents=saved?.fuelCents??6950;
    return {vehicle,fuelCents,sourceWeek:saved?.sourceWeek??(saved?null:"2026-12-01"),automatic:saved?.automatic??false,basis:"passenger",rounding:"prorate",matrix:matrix.tiers,
      authority:"Brigada Mati · October 22 · supplied eight-tier table",
      fuelSource:saved?.fuelSource??"DOE Mindanao · Mati City RON 91 common price · Dec 1–7, 2026",
      effectiveAt:saved?.effectiveAt??0,version:"ped40-"+(saved?.version??"6950")};
  }
  if(saved?.model==="road")return saved;
  const car=vehicle===0;
  return {vehicle,model:"road",basis:"trip",effectiveAt:0,version:car?"car40":"motor40",
    authority:car?"MatiWheels sedan benchmark":"MatiWheels motorcycle benchmark",
    baseCents:car?6500:5000,includedMeters:car?0:2000,perKmCents:car?1500:1000,
    thresholdMeters:car?200000:7000,laterKmCents:1500,minuteCents:car?200:0};
}

function carClassPolicy(policy,q) {
  if(policy?.vehicle!==0 || policy.model!=="road" ||
     (q.n<=4 && q.carSeats!==6)) return policy;
  const premiumPercent=20;
  return {...policy,premiumPercent,version:policy.version+"-6seat-"+premiumPercent};
}
// No quote is shown until the server confirms the active overrides.
let rates=null, pending=false, failed=false, lastCheck=0;
const el=id=>document.getElementById(id);
if(!el('fares'))return;
const peso=c=>'₱'+(c/100).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
const row=(label,c,cls='')=>'<div class="line '+cls+'"><span>'+label+'</span><b>'+peso(c)+'</b></div>';
const val=id=>el(id).valueAsNumber;
const tabs=[...document.querySelectorAll('.fare-types button')];
const limits=[24,5,1];
let ride=0;
let requestedCount=1;
let carOption="0";
function changeType(index){
 ride=index;
 const max=limits[ride];
 tabs.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===ride)));
 el('people').max=max;
 el('people').value=requestedCount<=max?requestedCount:1;
 el('people').readOnly=ride===2;
 el('peopleLabel').textContent=ride===2?'One passenger per motorcycle':'Passengers · 1–'+max;
 
 document.querySelectorAll('[data-count]').forEach(b=>b.hidden=+b.dataset.count>max);
 el('variant').replaceChildren(...(ride===0?['4-seat car','6-seat car']:['Shared pedicab','Exclusive pedicab']).map((label,i)=>new Option(label,String(i))));
 el('compare').open=false;
 recalc();
}
tabs.forEach((tab,i)=>tab.onclick=()=>{
 if(ride===i)return;
 if(stage)document.querySelectorAll('.mw-options button')[i].click();
 else changeType(i);
});
stage?.addEventListener('ridechange',e=>{if(ride!==e.detail)changeType(e.detail)});
el('variant').onchange=()=>{
 if(ride===0)carOption=el('variant').value;
 recalc();
};
function roadLines(rule,quote,minutes){
 const included=rule.includedMeters/1000, threshold=rule.thresholdMeters/1000;
 const baseLabel=included?'First '+included+' km':'Base fare';
 const tiers=rule.perKmCents===rule.laterKmCents?peso(rule.perKmCents)+'/km':
   peso(rule.perKmCents)+'/km through '+threshold+' km, then '+peso(rule.laterKmCents)+'/km';
 return row(baseLabel,quote.baseCents)+row('Additional distance',quote.extraCents)+
   '<p>'+tiers+(included?' after the included distance':'')+'.</p>'+
   (rule.minuteCents?row(minutes+' min × '+peso(rule.minuteCents),quote.timeCents):'');
}
function recalc(){
 const n=val('people'), group=ride===0&&n>=7, mins=val('minutes'), meters=Math.round(val('distance')*1000);
 el('groupInputs').hidden=!group;
 el('service').hidden=group||ride===2;
 if(ride===0){
   el('variant').options[0].disabled=n>4;
   el('variant').value=n>4?'1':carOption;
 }
 el('less').disabled=n<=1;
 el('more').disabled=n>=limits[ride];
 el('math').hidden=el('compare').hidden=true;
 document.querySelectorAll('[data-count]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.count===n)));
 const info=document.querySelector('.group-info');
 info.hidden=!rates||!group;
 if(!rates){
   el('invoice').innerHTML=failed?'<p>Unable to confirm app rates. Check the app for a quote.</p><button id="retryRates">Try again</button>':'Checking app rates…';
   if(failed)el('retryRates').onclick=refreshRates;
   return;
 }
 const {car,motor,fuelCents,groupPercent:groupDiscount}=rates;
 info.textContent=groupDiscount?'Groups of 7–24 get a '+groupDiscount+'% discount on the combined car fare.':'No group discount currently applies.';
 const timed=ride===0?car.minuteCents>0:ride===2&&motor.minuteCents>0;
 el('timeLabel').hidden=!timed;
 const fields=['people','distance',...(timed?['minutes']:[]),...(group?['small','large']:[])];
 for(const id of fields){
   const input=el(id);
   if(!input.value||!input.validity.valid){
     el('invoice').textContent='Enter a valid '+({people:'passenger count',minutes:'travel time in minutes',distance:'distance in km',small:'4-seater count',large:'6-seater count'})[id]+' from '+input.min+' to '+input.max+'.';
     return;
   }
 }
 const validTime=!!el('minutes').value&&el('minutes').validity.valid;
 const duration=validTime?mins:1;
 const base=matrix.roadQuote(car,meters,duration);
 const premium=carClassPolicy(car,{n:1,carSeats:6}).premiumPercent;
 const prices={4:base.fareCents,6:base.fareCents+Math.round(base.fareCents*premium/100)};
 let explanation=roadLines(car,base,duration)+row('4-seat car',prices[4])+row('6-seat car · '+premium+'% more',prices[6]);
 let html='';
 if(group){
   let plan;
   try{plan=allocate(n,{4:val('small'),6:val('large')},prices,groupDiscount);}
   catch(e){el('invoice').textContent='Too few seats for this group. Increase sample car availability or reduce the passenger count.';return;}
   const {cars,gross,discount,total,percent}=plan;
   const each=Math.floor(total/n),extra=total%n;
   const split=extra ? extra+' × '+peso(each+1)+' + '+(n-extra)+' × '+peso(each) : n+' × '+peso(each);
   html='<small>CAR GROUP · '+n+' RIDERS</small><div class="sum">'+peso(total)+'</div><div class="per">'+peso(Math.round(total/n))+' per person on average</div>';
   html+='<h3>'+cars.length+' cars · One invoice</h3>';
   cars.forEach((c,i)=>{
    html+=row('Car '+(i+1)+' · '+c.passengers+' of '+c.size+' seats',c.cents,'carline');
    explanation+=row('Car '+(i+1)+' · '+peso(prices[c.size])+' − '+peso(c.subsidy),c.cents);
   });
   html+=row('Before discount',gross)+row('Group discount ('+percent+'%)',-discount,'saving').replace('₱-','−₱')+row('Total',total,'total');
   html+='<p class="split">Suggested split<br><b>'+split+'</b></p><p>One invoice shows each driver’s share. All drivers must accept the group request.</p>';
   explanation+='<p>This estimate uses the lowest total for the assumed cars. Ties favor fewer cars, then fewer empty seats. The group discount applies to the combined fare.</p>';
 }else{
   const ped=matrix.quote(fuelCents,meters),unit=ped.fareCents;
   const bike=matrix.roadQuote(motor,meters,duration);
   const second=el('variant').value==='1';
   let name,total,caption;
   const alternatives=[];
   if(ride===0){
     name=second?'6-seat car':'4-seat car';
     total=prices[second?6:4];
     caption='One fare for the whole car';
     explanation=roadLines(car,base,duration);
     if(second)explanation+=row('6-seat premium · 20%',prices[6]-prices[4]);
     if(n<=4)alternatives.push([second?'4-seat car':'6-seat car',prices[second?4:6]]);
   }else if(ride===1){
     name=second?'Exclusive pedicab':'Shared pedicab';
     total=unit*(second?5:n);
     caption=second?'Whole pedicab · 5 seats':peso(unit)+' per passenger';
     explanation=row('First 3 km per seat',ped.baseCents)+row('Beyond 3 km · '+peso(ped.perKmCents)+'/km per seat',ped.extraCents)+row('Fare per seat',unit)+'<p>'+peso(unit)+' × '+(second?'5 reserved seats':n+' occupied seat'+(n===1?'':'s'))+'</p>';
     alternatives.push([second?'Shared pedicab':'Exclusive pedicab',unit*(second?n:5)]);
   }else{
     name='Motorcycle';
     total=bike.fareCents;
     caption=motor.minuteCents?'Solo ride · Distance and time':'Solo ride · Distance only';
     explanation=roadLines(motor,bike,duration);
   }
   explanation+=row('Total',total,'total');
   html='<small>'+name.toUpperCase()+' · '+n+(n===1?' RIDER':' RIDERS')+'</small><div class="sum">'+peso(total)+'</div><div class="per">'+caption+'</div>';
   if(n>1)html+=row('Average per person',Math.round(total/n));
   if(ride===0)html+='<p>For group rides, enter 7–24 passengers.</p>';
   if(ride!==1 && n<=5)alternatives.push(['Shared pedicab',unit*n],['Exclusive pedicab',unit*5]);
   if(ride!==2 && n===1 && (validTime||!motor.minuteCents))alternatives.push(['Motorcycle',bike.fareCents]);
   if(ride!==0 && (validTime||!car.minuteCents)){
     const carFare=base.fareCents;
     if(n<=4)alternatives.push(['4-seat car',carFare]);
     alternatives.push(['6-seat car',carFare+Math.round(carFare*premium/100)]);
   }
   el('alternatives').innerHTML=alternatives.map(([label,c])=>row(label,c)).join('')+
    (!timed&&((ride!==0&&car.minuteCents)||(ride!==2&&n===1&&motor.minuteCents))?
      '<p>'+(validTime?'Time-based fares use '+duration+' min. Select that ride to adjust the time.':'Select a time-based ride to enter a valid travel time.')+'</p>':'');
   el('compare').hidden=!alternatives.length;
 }
 el('invoice').innerHTML=html;
 el('formula').innerHTML=explanation;
 el('math').hidden=false;
}
document.querySelectorAll('#fares input').forEach(i=>i.addEventListener('input',recalc));
el('people').addEventListener('input',()=>{
 if(el('people').value && el('people').validity.valid)requestedCount=val('people');
});
function setCount(n){
 requestedCount=Math.min(limits[ride],Math.max(1,n));
 el('people').value=requestedCount;
 recalc();
}
el('less').onclick=()=>setCount((val('people')||2)-1);
el('more').onclick=()=>setCount((val('people')||0)+1);
document.querySelectorAll('[data-count]').forEach(b=>b.onclick=()=>setCount(+b.dataset.count));
el('reset').onclick=()=>{
 document.querySelectorAll('#fares input').forEach(i=>i.value=i.defaultValue);
 requestedCount=1;
 carOption="0";
 changeType(ride);
};
function readRates(data){
 if(data.schema!==1||!Array.isArray(data.roads)||data.roads.length!==2||
    !integer(data.groupPercent,0,100)||!matrix.quote(data.fuelCents,3000)||
    !Number.isSafeInteger(data.checkedAt)) throw Error('Invalid pricing');
 const [car,motor]=data.roads.map((rule,i)=>{
   const r=rule===null?pilotPolicy(i):rule;
   if(r?.model!=='road'||r.vehicle!==i||!matrix.roadQuote(r,1000,1))throw Error('Invalid road tariff');
   return r;
 });
 return {car,motor,groupPercent:data.groupPercent,fuelCents:data.fuelCents};
}
async function refreshRates(){
 if(pending||document.hidden)return;
 pending=true;
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),8000);
 try{
   const response=await fetch('/api/fare-rates',{cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
   if(!response.ok)throw Error('Unavailable');
   const data=await response.json();
   rates=readRates(data);
   failed=false;
   lastCheck=Date.now();
   el('rateStatus').removeAttribute('data-error');
   el('rateStatus').textContent='App rates checked at '+new Date(data.checkedAt).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit',second:'2-digit'})+' · Manila';
 }catch{
   rates=null;
   failed=true;
   el('rateStatus').setAttribute('data-error','');
   el('rateStatus').textContent='Rates unavailable. Estimates paused.';
 }finally{
   clearTimeout(timeout);
   pending=false;
   recalc();
 }
}
const routePicker=el('terminalRoute');
if(routePicker){
 const guide=new URLSearchParams(location.search).get('guide');
 if([...routePicker.options].some(option=>option.value===guide))routePicker.value=guide;
 routePicker.onchange=()=>{
   const sample=routePicker.selectedOptions[0].dataset;
   el('distance').value=sample.km||'';
   el('minutes').value=sample.min||'';
   changeType(Number(sample.ride||0));
 };
 routePicker.onchange();
}else changeType(0);
let visible=false;
const resume=()=>{
 if(!visible||document.hidden)return;
 if(Date.now()-lastCheck>=30000){
   rates=null;
   recalc();
   refreshRates();
 }
};
if('IntersectionObserver' in window){
 const observer=new IntersectionObserver(entries=>{
   visible=entries[entries.length-1].isIntersecting;
   resume();
 },{rootMargin:'200px'});
 observer.observe(el('fares'));
}else{visible=true;resume();}
document.addEventListener('visibilitychange',resume);
window.addEventListener('pageshow',resume);
window.addEventListener('online',()=>{if(visible)refreshRates();});
setInterval(()=>{if(visible&&!document.hidden)refreshRates();},30000);
})();

// Vehicle panel, in a 600 x 348 coordinate space.
function drawRidePanel(ctx, vehicles, index, phase) {
  const w = ctx.canvas.width / 600;
  ctx.setTransform(w,0,0,w,0,0);
  ctx.clearRect(0,0,600,348);
  function slash(x,y,width,h,color) {
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.moveTo(x,y); ctx.lineTo(x+width,y);
    ctx.lineTo(x+width-h*.72,y+h); ctx.lineTo(x-h*.72,y+h);
    ctx.closePath();ctx.fill();
  }
  const ease=phase*phase*(3-2*phase);
  const sweep=Math.sin(ease*Math.PI);
  slash(289-24*sweep,28,368,277,'#ffffff36');
  slash(326-40*sweep,8,405,305,'#b9e43e');
  slash(346-40*sweep,8,4,305,'#182018');
  slash(357-40*sweep,8,6,305,'#182018');
  slash(585,8,120,305,'#a1ca2e');
  slash(165-25*sweep,235,13,93,'#bae744');
  slash(140-25*sweep,250,6,78,'#bae744');
  function vehicle(i,x,y,width){
    const img=vehicles[i];

    const height=width*img.naturalHeight/img.naturalWidth;

    ctx.save();

    ctx.translate(x,y);
    ctx.scale(1,.09);
    const shade=ctx.createRadialGradient(0,0,0,0,0,width*.5);
    shade.addColorStop(0,'#000d');shade.addColorStop(1,'#0000');
    ctx.fillStyle=shade;ctx.fillRect(-width/2,-width/2,width,width);
    ctx.scale(1,1/.09);
    ctx.drawImage(img,-width/2,-height,width,height);
    ctx.restore();
  }
  const edge=865*(1-ease);
  function reveal(i,boundary,offset){
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(edge,0);ctx.lineTo(edge-251,348);
    ctx.lineTo(boundary,348);ctx.lineTo(boundary,0);
    ctx.closePath();ctx.clip();
    ctx.translate(offset,0);
    if(i===0){
      vehicle(0,327,232,452);
      vehicle(1,143,326,228);
      vehicle(2,423,340,303);
    }else{
      vehicle(i-1,307,316,[548,367,461][i-1]);
    }
    ctx.restore();
  }
  reveal(index,0,-45*ease);
  if(phase){
    reveal((index+1)%4,600,45*(1-ease));
    slash(edge-4,0,8,348,'#bae744');
    slash(edge+5,0,2,348,'#fff');
  }
}
(() => {
  const root=document.querySelector('.ride-show');
  if(!root)return;
  const canvas=root.querySelector('canvas');
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const vehicles=['mw-sedan','mw-red-bao','mw-raider'].map(name=>{
    if(name==='mw-sedan')return root.querySelector('.ride-still');
    const img=new Image();img.src='/assets/'+name+'.webp';return img;
  });
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let index=0,playing=!motion.matches,timer,frame,visible=true;
  function display(){
    drawRidePanel(ctx,vehicles,index,0);
    clearTimeout(timer);cancelAnimationFrame(frame);
    if(playing && visible && !document.hidden)timer=setTimeout(advance,3350);
  }
  function advance(){
    const start=performance.now();
    function tick(now){
      const phase=Math.max(0,(now-start)/650);
      if(phase>=1){index=(index+1)%4;display();return;}
      drawRidePanel(ctx,vehicles,index,phase);
      frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  }
  Promise.all(vehicles.map(img=>img.decode())).then(()=>{
    display();
    root.classList.add('ready');
    motion.addEventListener('change',()=>{playing=!motion.matches;display();});
    document.addEventListener('visibilitychange',display);
    if('IntersectionObserver' in window)new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting;display();
    }).observe(root);
  }).catch(()=>{}); // Keep the static sedan if a file is unavailable.
})();

function rentalPrice(days, rate, info = {}, mode = "Self-drive") {
  // Lowest price for an exact combination of 30, 7 and 1 day blocks.
  let base = days * rate;
  const week = Math.min(rate * 7, info.weekly || Infinity);
  for (let months = 0; months <= (info.monthly ? Math.floor(days / 30) : 0); months++) {
    const rest = days - months * 30;
    base = Math.min(base, months * (info.monthly || 0) + Math.floor(rest / 7) * week + (rest % 7) * rate);
  }
  const fees = (info.extra || 0) + (mode === "With driver" ? days * (info.driverFee || 0) : 0);
  const deposit = info.deposit || 0;
  return {days, base, fees, deposit, total:base + fees, due:base + fees + deposit};
}
function rentalDirectory(list) {
  const form = document.getElementById("rentalDates");
  const {start,end,pickup,drop,area}=form.elements;
  const title = document.getElementById("rentalHeading");
  const review = document.getElementById("rentalReview");
  const today = () => new Date(Date.now()+28800000).toISOString().slice(0,10);
  start.min = end.min = today();
  const money = n => "₱" + n.toLocaleString("en-PH");
  const pretty = d => new Date(d).toLocaleDateString("en-GB", {
    day:"numeric", month:"short", year:"numeric", timeZone:"UTC"
  });
  function line(parent, tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  function focus(el) {
    el.focus({preventScroll:true});
    el.scrollIntoView({block:"start"});
  }
  let request = 0;
  function clearReview() {
    review.hidden = true;
    review.replaceChildren();
    list.hidden = false;
  }
  form.oninput = () => {
    request++;
    clearReview();
    end.min = start.value || today();
    if (end.value < end.min) end.value = "";
    title.textContent = "Choose your dates";
    list.textContent = "Check availability to see cars for this trip.";
  };
  form.querySelector("button").onclick = event => {
    if (!start.reportValidity() || !end.reportValidity()) return;
    event.preventDefault();
    if (!pickup.reportValidity() || !drop.reportValidity()) return;
    if (Date.parse(start.value+"T"+pickup.value+":00+08:00")<=Date.now() ||
        (start.value===end.value && pickup.value>=drop.value) ||
        Date.parse(end.value)-Date.parse(start.value)>365*86400000) {
      list.textContent="Choose a future pickup and a later return within 366 calendar days.";
      return;
    }
    load(start.value, end.value);
    focus(title);
  };
  async function load(a=null,b=null) {
    const version = ++request;
    clearReview();
    title.textContent = a ? "Available cars" : "Explore local cars";
    list.textContent = "Checking listings…";
    const days = a ? 1+(Date.parse(b)-Date.parse(a))/86400000 : 0;
    const range = a === b ? (a ? pretty(a) : "") : pretty(a)+" – "+pretty(b);
    try {
      const response = await fetch("/api/rental-directory"+(a ? "?"+new URLSearchParams({start:a,end:b}) : ""),
        {credentials:"omit",cache:"no-store"});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (version !== request) return;
      if (a && (data.start!==a || data.end!==b)) throw Error();
      const hosts = data.hosts;
      list.replaceChildren();
      if (!hosts.length) {
        list.textContent = a ? "No cars available for "+range+". Try different dates." : "No approved fleets have cars listed yet.";
        return;
      }
      const filters=line(list,"div","");
      filters.className="marketFilters";
      const filter=line(filters,"input","");
      filter.type="search";
      filter.placeholder="Brand, vehicle, feature or owner";
      filter.setAttribute("aria-label",filter.placeholder);
      function choose(label,options){
        const el=line(filters,"select","");
        el.setAttribute("aria-label",label);
        options.forEach(x=>el.add(new Option(x,x)));
        el.onchange=draw;
        return el;
      }
      const gear=choose("Transmission",["All transmissions","Automatic","Manual"]);
      const mode=choose("Rental option",["All options","Self-drive","With driver"]);
      const order=choose("Sort by",["Recommended","Lowest daily rate","Highest daily rate","Most seats"]);
      const groups=line(list,"div","");
      groups.className="marketCards";
      const name=c=>[c.info.brand,c.model,c.info.year].filter(Boolean).join(" ");
      const image=(parent,c,i=0)=>{
        const img=line(parent,"img","");
        img.alt=name(c)+" · photo "+(i+1);
        img.loading="lazy";
        img.src="/api/rental-directory?photo="+c.id+"&index="+i;
        return img;
      };
      function select(h,c){
        const v=c.info;
        review.replaceChildren();
        list.hidden=true;
        review.hidden=false;
        title.textContent=name(c);
        if(v.images){
          const gallery=line(review,"div","");
          gallery.className="marketGallery";
          for(let i=0;i<v.images;i++)image(gallery,c,i);
        }
        line(review,"h4",h.name+" · "+c.pickup);
        line(review,"div",[c.seats+" seats",c.gearbox,v.fuel,v.color,v.mode].filter(Boolean).join(" · "));
        line(review,"p",v.description||h.description);
        if(v.features)line(review,"div",v.features);
        line(review,"p","Rental policy · "+(v.policy||"Confirm terms with the owner before pickup."));
        line(review,"div",[money(c.rate)+"/day",v.weekly&&money(v.weekly)+"/7 days",v.monthly&&money(v.monthly)+"/30 days"].filter(Boolean).join(" · "));
        line(review,"div","Deposit "+money(v.deposit||0)+" · Booking fee "+money(v.extra||0)+(v.driverFee?" · Driver "+money(v.driverFee)+"/day":""));
        if(a){
          line(review,"h4","Review your rental");
          line(review,"div",range+" · "+pickup.value+" → "+drop.value+" PHT");
          const option=line(review,"select","");
          option.setAttribute("aria-label","Choose rental option");
          for(const x of v.mode==="Both"?["Self-drive","With driver"]:[v.mode||"Self-drive"])option.add(new Option(x,x));
          if(mode.selectedIndex)option.value=mode.value;
          const breakdown=line(review,"div","");
          const total=line(review,"strong","");
          line(review,"p","Send a request in MatiWheels. The owner confirms pickup. No online payment.");
          const link=line(review,"a","Reserve Now →");
          link.className="button button-lime";
          option.onchange=()=>{
            const t=rentalPrice(days,c.rate,v,option.value);
            breakdown.textContent=days+" day(s) · "+money(t.base)+" + "+money(t.fees)+" fees · Rental "+money(t.total);
            total.textContent=money(t.due)+" including deposit";
            link.href="https://app.matiwheels.com/?rentals="+encodeURIComponent(["browse",c.id,a,b,pickup.value,drop.value,option.value==="With driver"?"driver":"self"].join("."));
          };
          option.onchange();
        }else line(review,"button","Choose dates").onclick=()=>focus(start);
        line(review,"button","Back to cars").onclick=()=>{
          clearReview();
          title.textContent=a?"Available cars":"Explore local cars";
          focus(title);
        };
        focus(review);
      }
      function draw(){
        groups.replaceChildren();
        const term=filter.value.trim().toLowerCase();
        const cars=hosts.flatMap(h=>h.cars.map(c=>({h,c})));
        cars.sort(({c:x},{c:y})=>[0,x.rate-y.rate,y.rate-x.rate,y.seats-x.seats][order.selectedIndex]);
        for(const {h,c} of cars){
          const v=c.info;
          if(!c.pickup.toLowerCase().includes(area.value.trim().toLowerCase()) ||
             ![h.name,name(c),c.pickup,v.features,v.fuel].join(" ").toLowerCase().includes(term) ||
             (gear.selectedIndex && gear.value!==c.gearbox) ||
             (mode.selectedIndex && v.mode!=="Both" && mode.value!==(v.mode||"Self-drive")))continue;
          const row=line(groups,"article","");
          if(v.images)image(row,c);
          line(row,"small",h.name+" · "+c.pickup);
          line(row,"h4",name(c));
          line(row,"div",[c.seats+" seats",c.gearbox,v.fuel,v.mode].filter(Boolean).join(" · "));
          if(v.features)line(row,"div",v.features.split(",").slice(0,3).join(" · "));
          line(row,"strong",money(c.rate)+" / day");
          if(a)line(row,"div","Available · "+money(rentalPrice(days,c.rate,v,mode.selectedIndex?mode.value:v.mode).total)+" for "+days+" day(s) before deposit");
          line(row,"button","View details →").onclick=()=>select(h,c);
        }
        if(!groups.children.length)groups.textContent="No matching cars. Try another area or filter.";
      }
      filter.oninput=draw;
      draw();
    } catch {
      if (version !== request) return;
      list.textContent = "Couldn’t verify availability. ";
      line(list,"button","Try again").onclick = () => load(a,b);
    }
  }
  load();
}
const fleetList = document.getElementById("fleetList");
if (fleetList) rentalDirectory(fleetList);
