;(() => {
  const help = document.createElement('details')
  help.id = 'accountRecovery'
  help.innerHTML = `<summary>Password and recovery codes</summary>
    <form method="post">
      <label>Action<select name="op"><option value="resetPassword">Reset my password</option><option value="createRecovery">Create a recovery code</option></select></label>
      <label>Account<select name="role"><option value="passenger">Passenger</option><option value="driver">Driver</option></select></label>
      <label>Mobile number<input required type="tel" name="phone" autocomplete="username" maxlength="30"></label>
      <label>One-time recovery code<input type="password" autocomplete="off" name="code" maxlength="64" required></label>
      <label><span>New password</span><input type="password" name="password" autocomplete="new-password" minlength="15" maxlength="128" required></label>
      <p>Create a code with your current password before you need it. A new code replaces the old one. A reset signs out all devices for this profile.</p>
      <button class="primary">Reset password</button><output role="status"></output>
    </form>`
  $('auth').after(help)
  const terms=document.createElement('details')
  terms.id='accountTerms'
  terms.innerHTML=`<summary>Privacy Policy and Terms of Service</summary>
  <p>Use your own details. Protect your password and recovery code. Driver access requires identity, vehicle and document approval. Paid rides and payments are unavailable.</p>
  <p>We use your number for account access and driver documents for verification. A trusted device stays signed in for 30 days, renewed with use. Sign out on shared devices.</p>
  <a href="https://matiwheels.com/privacy/" target="_blank" rel="noopener">Website privacy policy</a>`
  help.after(terms)
  const form=help.querySelector('form'), fields=form.elements, out=form.querySelector('output'), button=form.querySelector('button')
  const clear=()=>{out.textContent='';fields.password.value=fields.code.value=''}
  function change(){
    clear()
    const reset=fields.op.value==='resetPassword'
    fields.code.disabled=fields.code.parentElement.hidden=!reset
    fields.password.autocomplete=reset?'new-password':'current-password'
    form.querySelector('span').textContent=reset?'New password':'Current password'
    button.textContent=reset?'Reset password':'Create recovery code'
  }
  fields.op.onchange=change
  fields.role.onchange=clear
  help.ontoggle=()=>{if(!help.open)clear()}
  window.addEventListener('pagehide',clear)
  $('auth').addEventListener('submit',()=>{help.open=false;clear()})
  change()
  form.onsubmit=async event=>{
    event.preventDefault()
    if(button.disabled)return
    const data=Object.fromEntries(new FormData(form))
    clear()
    button.disabled=true
    try{
      const res=await fetch('/api/app',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(18000)})
      const result=await res.json()
      if(!help.open)return
      if(!res.ok)throw Error()
      out.textContent=result.reset?'Password changed. Sign in again and create a new code.':'Save this one-time code privately. It expires in one year. '+result.code
    }catch{out.textContent='Could not complete recovery. Check your details and try again.'}
    finally{button.disabled=false}
  }
  if('serviceWorker' in navigator && !window.MatiAndroid)
    navigator.serviceWorker.register('/alert-worker.js',{scope:'/',updateViaCache:'none'}).catch(()=>{})
})()
