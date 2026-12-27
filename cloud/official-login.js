// Official production login supplement: privacy/terms disclosure, service
// worker registration, and optional backup recovery code API bridge.
;(() => {
  const terms = document.createElement('details')
  terms.id = 'accountTerms'
  terms.innerHTML = `<summary>Privacy Policy and Terms of Service</summary>
  <p>Use your own details. Protect your password, verified email, passkeys, and backup recovery code. Driver access requires identity, vehicle and document approval. Test rides only. Do not pay or collect money.</p>
  <p>We use your mobile number for account access, your verified email for password recovery and security alerts, and driver documents for verification. Passkey verification stays on your device — MatiWheels never collects biometric images or fingerprints. We use a separate 30-day cookie to recognize this browser and avoid repeat sign-in alerts, even when “Keep me signed in” is off. This cookie cannot sign you in. If you opt in, your sign-in lasts 30 days and renews with use. Sign out on shared devices. You can delete your account anytime from Security &amp; Login.</p>
  <p><a href="https://matiwheels.com/privacy/" target="_blank" rel="noopener">Privacy Policy</a> · <a href="https://matiwheels.com/terms/" target="_blank" rel="noopener">Terms of Service</a> · <a href="https://matiwheels.com/support/" target="_blank" rel="noopener">Help &amp; Support</a> · <a href="https://matiwheels.com/delete-account/" target="_blank" rel="noopener">Delete Account</a></p>`
  $('auth').after(terms)
  const info = $('registrationInfo')
  const card = document.createElement('div')
  card.id = 'driverStart'
  card.hidden = true
  card.innerHTML = `<strong>Get started for free</strong>
    <p>No top-up needed. Submit your documents after signup. Once approved, you’ll receive ₱500 in test credits with no cash value.</p>
    <label><input type="checkbox" id="driverConsent">
      <span>I agree to the <a href="#accountTerms">Terms of Service</a> and <a href="https://matiwheels.com/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.</span>
    </label>`
  info.after(card)
  const consent = $('driverConsent')
  const extra = document.createElement('div')
  for (const p of info.querySelectorAll('details p')) {
    const copy = document.createElement('p')
    copy.textContent = p.textContent
    extra.append(copy)
  }
  terms.lastElementChild.before(extra)
  card.querySelector('a').onclick = event => {
    event.preventDefault()
    terms.open = true
    terms.querySelector('summary').focus()
    terms.scrollIntoView({block:'nearest'})
  }
  function driverSignup() {
    const active = mode === 'signup' && roleChoice() === 'driver'
    if (card.hidden === active) terms.open = false
    card.hidden = extra.hidden = !active
    info.hidden = mode !== 'signup' || active
    $('approval').hidden = true
    consent.disabled = !active
    consent.required = active
    if (!active) consent.checked = false
    $('login').classList.toggle('driverSignup', active)
  }
  $('accountRole').addEventListener('change', driverSignup)
  new MutationObserver(driverSignup).observe($('newFields'), {attributes:true, attributeFilter:['hidden']})
  driverSignup()
  window.mwOfficialRecoveryEndpoint = '/api/app'
  window.mwOfficialRecoveryOps = ['createRecovery', 'resetPassword']
  if ('serviceWorker' in navigator && !window.MatiAndroid)
    navigator.serviceWorker.register('/alert-worker.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
})()

// Official sign-in keeps the shared form, validation, session and recovery handlers.
;(() => {
  const login = $('login'), auth = $('auth'), phone = $('mobile'), pass = $('pass')
  const phoneField = phone.closest('.mwField'), passField = pass.closest('.mwField')
  const brand = document.querySelector('main > header > strong')
  const back = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3l-9 9 9 9"/></svg>'
  const title = $('accountTitle'), enter = $('enter')
  login.classList.add('mwCompact')
  let passwordStep = false
  const hint = document.createElement('p')
  hint.id = 'mwHint'
  title.after(hint)
  const edit = document.createElement('button')
  edit.id = 'mwEditNumber'
  edit.type = 'button'
  edit.setAttribute('aria-label', 'Change mobile number')
  edit.innerHTML = back
  brand.before(edit)
  title.insertAdjacentHTML('beforebegin', '<svg id="mwIsland" viewBox="0 0 330 90" aria-label="Sleeping Dinosaur island" role="img"><circle cx="252" cy="13" r="10" fill="#d0f15c" stroke="none" style="filter:drop-shadow(0 0 5px #c3ec4944)"/><path d="M1 59h31q7-11 31-11l10-4q4-8 19-6 23 9 46-3l13-2 19-7 18-1 5 1 6-1 14 7 6-1 9 2 9-4 5 3 4-1 13 6 12 2 18 7-7 5 6 2-10 1 20 5h30M31 59q20-2 30 6l21-3 4-3q24-5 52-2l11 4 16-10-1-10q22 13 33 14M73 44l10-3m10-3 13 8m32 11 26-16m-35 5 27-14m29-2q10 5 18 16m22-13 14 9 17 8 24-1m-21-12 12 6 17 3M43 66l5-8 8 2 4 6zM144 74l9-14 7 3 6 12q-13 3-22-1l13-12M166 75q2-5 10-5l24-1q16 7 36 6l43 7M207 67l21-12m9 0q10-6 22 0t25 3q19 0 32 14M274 69l22-8 11 3M25 71h12m1 6h19m29-9 15-1m-10 6 16-2m2-7 16 1m37 19h15m10-4q13-5 32 2m-19 3q9-2 19 1t16 0" /></svg>')
  phoneField.classList.add('mwNumber')
  passField.classList.add('mwSecret')
  const links = document.createElement('div')
  links.id = 'mwLegal'
  links.innerHTML = '<button type="button">Privacy</button> · <button type="button">Terms</button> · <button type="button">Help</button>'
  auth.after(links)
  const help = $('helpLogin')
  help.querySelector('p').textContent = 'Enter your mobile number, then your password. If both profiles match, choose Passenger or Driver after verification.'
  const recover = document.createElement('button')
  recover.type = 'button'
  recover.textContent = 'Forgot password?'
  help.querySelector('p').after(recover)
  recover.onclick = () => $('forgotPasswordBtn')?.click()
  const terms = $('accountTerms')
  Array.from(links.querySelectorAll('button')).forEach((button, i) => {
    const panel = i === 2 ? help : terms
    button.setAttribute('aria-controls', panel.id)
    button.onclick = () => {
      const open = !panel.open || panel.dataset.source !== button.textContent
      help.open = terms.open = false
      panel.dataset.source = button.textContent
      panel.open = open
      if (open) panel.scrollIntoView({block:'nearest'})
    }
  })
  const localNumber = () => phone.value.trim().replace(/[\s().-]+/g,'').replace(/^(?:(?:\+|00)?63)?0?(9\d{9})$/, '$1')
  function updatePrefix() {
    phoneField.classList.toggle('hasPrefix', /^(?:0|\+|63)/.test(phone.value.trim()))
  }
  function paint() {
    updatePrefix()
    const sign = mode === 'signin'
    if (!sign || login.hidden) passwordStep = false
    login.classList.toggle('mwPassword', sign && passwordStep)
    edit.hidden = !sign || !passwordStep || login.hidden
    phone.readOnly = sign && passwordStep
    pass.disabled = sign && !passwordStep
    phone.placeholder = sign ? '9XX XXX XXXX' : '09XX XXX XXXX'
    if (!sign) return
    title.textContent = passwordStep ? 'Enter password' : 'Sign in'
    hint.textContent = passwordStep ? '+63 ' + localNumber() : 'Enter your mobile number to continue.'
    enter.textContent = passwordStep ? 'Sign in' : 'Continue'
    $('switchAuth').textContent = 'Create account'
    $('accountPrompt').textContent = 'New here?'
    const label = $('passkeySigninBtn')?.querySelector('span')
    if (label) label.textContent = 'Use a passkey'
  }
  edit.onclick = () => {
    if (enter.disabled) return
    passwordStep = false
    pass.value = ''
    if (pass.type !== 'password') $('reveal').click()
    $('authError').textContent = ''
    paint()
    phone.focus()
  }
  auth.addEventListener('submit', event => {
    if (mode !== 'signin' || passwordStep) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (enter.disabled) return
    const number = localNumber()
    if (!/^9\d{9}$/.test(number)) {
      $('authError').textContent = 'Enter a Philippine mobile number, for example 917 123 4567.'
      phone.focus()
      return
    }
    phone.value = '0' + number
    $('authError').textContent = ''
    passwordStep = true
    help.open = terms.open = false
    paint()
    pass.focus()
  }, true)
  phone.addEventListener('input', () => {
    updatePrefix()
    if (mode === 'signin') $('authError').textContent = ''
  })
  auth.addEventListener('click', e => {
    if (e.target.closest('#switchAuth,#reveal')) paint()
  })
  const observer = new MutationObserver(paint)
  for (const el of [login, $('newFields')]) observer.observe(el, {attributes:true, attributeFilter:['hidden']})
  document.addEventListener('DOMContentLoaded', () => queueMicrotask(paint), {once:true})
  paint()
  // A virtual keyboard may pan the page without resizing the layout viewport.
  const viewport = window.visualViewport
  let frame
  function fitKeyboard() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      const field = document.activeElement
      const inset = Math.max(0, window.innerHeight - viewport.height)
      const typing = field === phone || field === pass
      const compact = !login.hidden && mode === 'signin' && viewport.scale <= 1.01 &&
        (typing || (inset > 100 && login.classList.contains('mwKeyboard'))) &&
        (inset > 100 || viewport.height < 400)
      login.classList.toggle('mwKeyboard', compact)
      if (!compact) {
        login.style.removeProperty('--mw-inset')
        return
      }
      login.style.setProperty('--mw-inset', Math.ceil(inset) + 'px')
      if (!typing) return
      const top = field.getBoundingClientRect().top - viewport.offsetTop - 8
      const bottom = enter.getBoundingClientRect().bottom - viewport.offsetTop + 8
      // On very short screens prefer the focused input. Keep manual scrolling free.
      if (top < 0 || bottom > viewport.height)
        window.scrollBy({top:Math.min(top, bottom - viewport.height), behavior:'instant'})
    })
  }
  if (viewport) {
    viewport.addEventListener('resize', fitKeyboard)
    auth.addEventListener('focusin', fitKeyboard)
    auth.addEventListener('focusout', fitKeyboard)
  }


  // Called by the existing sign-in handler only after a verified chooseMode response.
  chooseMode = function chooseVerifiedProfile() {
    return new Promise(resolve => {
      const box = document.createElement('dialog')
      box.id = 'mwProfiles'
      box.setAttribute('aria-labelledby','mwProfileTitle')
      box.innerHTML = `<div class="mwChoiceBody">
        <div class="mwTop"><button type="button" aria-label="Back">${back}</button></div>
        <h2 id="mwProfileTitle">Choose a profile</h2>
        <p>How are you using MatiWheels today?</p>
        <fieldset aria-label="Available profiles">
          <label><svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="8" r="6"/><path d="M3 28a12 11 0 0 1 24 0"/></svg>
          <span>Passenger<small>Book a ride</small></span><input type="radio" name="profile" value="passenger" checked></label>
          <label><svg viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="13"/><path d="M2 14h26M12 14a3 3 0 0 0 6 0M15 17v11"/></svg>
          <span>Driver<small>Accept rides</small></span><input type="radio" name="profile" value="driver"></label>
        </fieldset>
        <p>You can switch profiles later.</p>
        <button type="button" class="mwConfirm">Continue as passenger</button></div>`
      box.querySelector('.mwTop').append(brand.cloneNode(true))
      const selection = () => box.querySelector('input:checked').value
      const confirm = box.querySelector('.mwConfirm')
      box.onchange = () => { confirm.textContent = 'Continue as ' + selection() }
      box.querySelector('.mwTop button').onclick = () => box.close('')
      confirm.onclick = () => box.close(selection())
      box.onclose = () => {
        const result = box.returnValue
        box.remove()
        resolve(result)
      }
      document.body.append(box)
      box.showModal()
    })
  }
})()
