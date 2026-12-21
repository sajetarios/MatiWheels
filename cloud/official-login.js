// Official production login supplement: privacy/terms disclosure, service
// worker registration, and optional backup recovery code API bridge.
;(() => {
  const terms = document.createElement('details')
  terms.id = 'accountTerms'
  terms.innerHTML = `<summary>Privacy Policy and Terms of Service</summary>
  <p>Use your own details. Protect your password, verified email, passkeys, and backup recovery code. Driver access requires identity, vehicle and document approval. Paid rides and payments are unavailable.</p>
  <p>We use your mobile number for account access, your verified email for password recovery and security alerts, and driver documents for verification. Passkey verification stays on your device — MatiWheels never collects biometric images or fingerprints. A trusted device stays signed in for 30 days, renewed with use. Sign out on shared devices.</p>
  <a href="https://matiwheels.com/privacy/" target="_blank" rel="noopener">Website privacy policy</a>`
  $('auth').after(terms)
  window.mwOfficialRecoveryEndpoint = '/api/app'
  window.mwOfficialRecoveryOps = ['createRecovery', 'resetPassword']
  if ('serviceWorker' in navigator && !window.MatiAndroid)
    navigator.serviceWorker.register('/alert-worker.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
})()
