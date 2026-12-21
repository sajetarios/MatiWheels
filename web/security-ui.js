// MatiWheels Commercial Auth, Account Recovery, Passkeys (WebAuthn), and
// Security & Login Settings UI. Strict-CSP compliant (no inline scripts/handlers).
(() => {
  const apiUrl = () => '/api/pilot'; // Replaced automatically with /api/app in --official builds

  const EYE_SHOW = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_HIDE = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>';
  const FACE_ID_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 10v1.2M15 10v1.2M12 10v3h-1M9 15.6c.9.85 1.9 1.15 3 1.15s2.1-.3 3-1.15"/></svg>';
  const LOGO_SVG = '<svg viewBox="0 0 56 32" fill="none" stroke="#b5d94c" stroke-width="2.6" aria-hidden="true"><circle cx="39" cy="16" r="13"/><path d="M39 3V29M26 16H52M30 7L48 25M30 25L48 7M5 10H28M0 16H28M11 22H28"/></svg>';

  const b64uEncode = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  };
  const b64uDecode = (str) => {
    const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
    const bin = atob(str.replaceAll('-', '+').replaceAll('_', '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  };

  let nativeBioAvailable = false;
  let platformBioPromise = null;

  function passkeySupported() {
    return typeof window.PublicKeyCredential === 'function' && !!navigator.credentials;
  }

  function hasNativeAndroidBiometrics() {
    return nativeBioAvailable || window.mwAndroid?.biometric === true;
  }

  function biometricSupported() {
    return passkeySupported() || hasNativeAndroidBiometrics();
  }

  function detectBiometricProfile() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(ua) || !!window.MatiAndroid;
    const isMac = !isIOS && /Macintosh|Mac OS X/i.test(ua);
    if (isIOS) {
      return {
        kind: 'ios',
        icon: FACE_ID_ICON,
        signinLabel: 'Sign in with Face ID / Touch ID',
        shortLabel: 'Face ID / Touch ID',
        enrollLabel: 'Enable Face ID / Touch ID on this device',
        setupTitle: 'Sign in faster with Face ID / Touch ID',
        setupBody: 'Use Face ID or Touch ID next time instead of typing your password.',
      };
    }
    if (isAndroid) {
      return {
        kind: 'android',
        icon: FACE_ID_ICON,
        signinLabel: 'Sign in with Face or Fingerprint',
        shortLabel: 'Face or Fingerprint',
        enrollLabel: 'Enable Face / Fingerprint on this device',
        setupTitle: 'Sign in faster with Face or Fingerprint',
        setupBody: 'Use your phone’s Face Unlock or Fingerprint next time instead of typing your password.',
      };
    }
    if (isMac) {
      return {
        kind: 'mac',
        icon: FACE_ID_ICON,
        signinLabel: 'Sign in with Touch ID / Passkey',
        shortLabel: 'Touch ID / Passkey',
        enrollLabel: 'Enable Touch ID / Passkey on this Mac',
        setupTitle: 'Sign in faster with Touch ID',
        setupBody: 'Use Touch ID or your saved passkey next time instead of typing your password.',
      };
    }
    return {
      kind: 'generic',
      icon: FACE_ID_ICON,
      signinLabel: 'Sign in with Face, Fingerprint, or Passkey',
      shortLabel: 'Face, Fingerprint, or Passkey',
      enrollLabel: 'Enable Face, Fingerprint, or Passkey',
      setupTitle: 'Sign in faster with Face or Fingerprint',
      setupBody: 'Use your device’s face recognition, fingerprint, or passkey next time instead of typing your password.',
    };
  }

  function hasPlatformBiometrics() {
    if (hasNativeAndroidBiometrics()) return Promise.resolve(true);
    if (!passkeySupported()) return Promise.resolve(false);
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return Promise.resolve(false);
    }
    if (!platformBioPromise) {
      platformBioPromise = window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        .then((ok) => !!ok)
        .catch(() => false);
    }
    return platformBioPromise;
  }

  function formatManila(ms) {
    if (!ms) return '—';
    try {
      return new Date(ms).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }) + ' PHT';
    } catch {
      return new Date(ms).toISOString();
    }
  }

  function evaluateStrength(pw) {
    if (!pw) return { score: 0, label: '', hint: 'Use 15–128 characters (e.g. 3–4 unrelated words).' };
    if (pw.length < 15) return { score: 1, label: 'Too short', hint: `${15 - pw.length} more character${15 - pw.length === 1 ? '' : 's'} needed` };
    if (pw.length > 128) return { score: 1, label: 'Too long', hint: 'Maximum 128 characters' };
    const trimmed = pw.trim();
    const uniq = new Set(trimmed).size;
    if (trimmed.length < 15 || uniq < 5) return { score: 1, label: 'Weak', hint: 'Add more varied characters or unrelated words' };
    const classes = [/[a-z]/.test(pw), /[A-Z]/.test(pw), /[0-9]/.test(pw), /[^A-Za-z0-9\s]/.test(pw), /\s/.test(trimmed)].filter(Boolean).length;
    const words = trimmed.split(/\s+/).filter((w) => w.length >= 2).length;
    let score = 2;
    if (pw.length >= 18 || classes >= 3 || words >= 3) score = 3;
    if ((pw.length >= 20 && uniq >= 10) || (classes >= 4 && pw.length >= 16) || words >= 4) score = 4;
    const labels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
    const hints = ['', 'Mix words, letters, or numbers', 'Acceptable — longer is stronger', 'Good passphrase strength', 'Strong passphrase'];
    return { score, label: labels[score], hint: hints[score] };
  }

  function attachStrengthMeter(input, container) {
    if (!input || !container) return;
    container.className = 'mwStrength';
    container.innerHTML = '<div class="mwStrengthBars"><i></i><i></i><i></i><i></i></div><div class="mwStrengthMeta"><strong></strong><span></span></div>';
    const labelEl = container.querySelector('strong');
    const hintEl = container.querySelector('span');
    const update = () => {
      const val = input.value;
      const res = evaluateStrength(val);
      container.hidden = !val;
      container.dataset.score = String(res.score);
      labelEl.textContent = res.label;
      hintEl.textContent = res.hint;
    };
    input.addEventListener('input', update);
    update();
    return update;
  }

  function wrapPasswordToggle(input) {
    if (!input || input.dataset.mwToggleBound === '1') return;
    input.dataset.mwToggleBound = '1';
    const wrap = document.createElement('div');
    wrap.className = 'mwPassWrap';
    input.before(wrap);
    wrap.append(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mwEyeBtn';
    btn.setAttribute('aria-label', 'Show password');
    btn.innerHTML = EYE_SHOW;
    btn.onclick = () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      btn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      btn.innerHTML = reveal ? EYE_HIDE : EYE_SHOW;
    };
    wrap.append(btn);
  }

  async function postJson(payload, authToken = '') {
    const headers = { 'Content-Type': 'application/json' };
    if (authToken) headers.Authorization = 'Bearer ' + authToken;
    const res = await fetch(apiUrl(), {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function startCooldown(button, seconds, readyLabel) {
    let left = seconds;
    clearInterval(button._mwCd);
    const tick = () => {
      if (left <= 0 || !button.isConnected) {
        clearInterval(button._mwCd);
        button.disabled = false;
        button.textContent = readyLabel;
        return;
      }
      button.disabled = true;
      button.textContent = `${readyLabel} (${left}s)`;
      left--;
    };
    tick();
    button._mwCd = setInterval(tick, 1000);
  }

  function scrollInputOnFocus(root) {
    root.addEventListener('focusin', (e) => {
      if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) {
        setTimeout(() => {
          try { e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch {}
        }, 180);
      }
    });
  }

  function createModal(title) {
    const dialog = document.createElement('dialog');
    dialog.className = 'mwAuthModal';
    const shell = document.createElement('div');
    shell.className = 'mwModalShell';
    const header = document.createElement('div');
    header.className = 'mwModalHeader';
    const brand = document.createElement('div');
    brand.className = 'mwModalBrand';
    brand.innerHTML = LOGO_SVG;
    const h2 = document.createElement('h2');
    h2.textContent = title;
    brand.append(h2);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'mwModalClose';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.onclick = () => dialog.close();
    header.append(brand, close);
    const body = document.createElement('div');
    body.className = 'mwModalBody';
    shell.append(header, body);
    dialog.append(shell);
    scrollInputOnFocus(body);
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    return { dialog, body, titleEl: h2 };
  }

  function setStatus(node, type, text) {
    node.className = 'mwStatusBox' + (text ? ' ' + type : '');
    node.textContent = text || '';
  }

  // -------------------------------------------------------------------------
  // 1. Account Recovery Modal (Forgot Password OTP + Backup Code + Super Admin)
  // -------------------------------------------------------------------------
  function openRecoveryModal(initialTab = 'otp') {
    const { dialog, body } = createModal('Account Recovery');
    let activeTab = initialTab;
    let selectedRole = document.documentElement.dataset.role === 'driver' ? 'driver' : 'passenger';
    let otpStep = 1;
    let savedPhone = '';
    let adminMode = 'request'; // 'request' | 'complete'
    let adminStep = 1;
    let adminRef = '';
    let adminTok = '';
    let adminEmail = '';

    const tabs = document.createElement('div');
    tabs.className = 'mwModalTabs';
    tabs.setAttribute('role', 'tablist');
    const content = document.createElement('div');
    body.append(tabs, content);

    const tabDefs = [
      ['otp', 'Email OTP'],
      ['backup', 'Recovery Code'],
      ['admin', 'Admin Help'],
    ];

    function renderTabs() {
      tabs.replaceChildren();
      for (const [id, label] of tabDefs) {
        const b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(activeTab === id));
        b.textContent = label;
        b.onclick = () => {
          activeTab = id;
          render();
        };
        tabs.append(b);
      }
    }

    function roleSelector(onChange) {
      const seg = document.createElement('div');
      seg.className = 'mwRoleSegment';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', 'Account type');
      for (const [val, label] of [['passenger', 'Passenger'], ['driver', 'Driver']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.setAttribute('aria-pressed', String(selectedRole === val));
        b.onclick = () => {
          selectedRole = val;
          seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          onChange?.(val);
        };
        seg.append(b);
      }
      return seg;
    }

    function renderOtpTab() {
      const pills = document.createElement('div');
      pills.className = 'mwStepPills';
      pills.innerHTML = `<span class="${otpStep === 1 ? 'active' : 'done'}"></span><span class="${otpStep === 2 ? 'active' : otpStep > 2 ? 'done' : ''}"></span><span class="${otpStep === 3 ? 'active' : ''}"></span>`;
      content.append(pills);

      if (otpStep === 1) {
        const p = document.createElement('p');
        p.textContent = 'Select your account type and enter your registered Philippine mobile number. We will send a 6-digit code to your verified email.';
        const form = document.createElement('form');
        const status = document.createElement('div');
        status.className = 'mwStatusBox';
        status.setAttribute('role', 'status');

        const roleLbl = document.createElement('label');
        roleLbl.textContent = 'Account type';
        const phoneLbl = document.createElement('label');
        phoneLbl.textContent = 'Registered mobile number';
        const phoneInput = document.createElement('input');
        phoneInput.type = 'tel';
        phoneInput.inputMode = 'tel';
        phoneInput.placeholder = '09XX XXX XXXX';
        phoneInput.autocomplete = 'username';
        phoneInput.required = true;
        phoneInput.maxLength = 30;
        phoneInput.value = savedPhone || ($('mobile')?.value || '');
        phoneLbl.append(phoneInput);

        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'mwAccentBtn';
        submit.textContent = 'Send 6-digit verification code';

        const lostLink = document.createElement('button');
        lostLink.type = 'button';
        lostLink.className = 'mwTextLinkBtn';
        lostLink.textContent = 'Lost access to your verified email? Request Super Admin recovery →';
        lostLink.onclick = () => { activeTab = 'admin'; adminMode = 'request'; render(); };

        form.append(roleLbl, roleSelector(), phoneLbl, status, submit, lostLink);
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          savedPhone = phoneInput.value.trim();
          submit.disabled = true;
          submit.textContent = 'Sending code…';
          setStatus(status, '', '');
          try {
            const { ok, data } = await postJson({ op: 'forgotPasswordRequest', role: selectedRole, phone: savedPhone });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Could not send verification code.');
              return;
            }
            otpStep = 2;
            render(data.message, data.cooldownSeconds || 60);
          } catch {
            setStatus(status, 'err', 'Connection interrupted. Please check your internet and try again.');
          } finally {
            submit.disabled = false;
            submit.textContent = 'Send 6-digit verification code';
          }
        };
        content.append(p, form);
      } else if (otpStep === 2) {
        const info = document.createElement('div');
        info.className = 'mwStatusBox info';
        info.textContent = render._banner || 'If an eligible account with a verified email exists, a 6-digit verification code has been sent.';
        const form = document.createElement('form');
        const status = document.createElement('div');
        status.className = 'mwStatusBox';
        status.setAttribute('role', 'alert');

        const otpLbl = document.createElement('label');
        otpLbl.textContent = '6-digit verification code';
        const otpInput = document.createElement('input');
        otpInput.type = 'text';
        otpInput.inputMode = 'numeric';
        otpInput.autocomplete = 'one-time-code';
        otpInput.pattern = '[0-9]{6}';
        otpInput.maxLength = 6;
        otpInput.placeholder = '000000';
        otpInput.required = true;
        otpInput.className = 'mwOtpInput';
        otpLbl.append(otpInput);

        const resendRow = document.createElement('div');
        resendRow.className = 'mwRowBetween';
        const resendBtn = document.createElement('button');
        resendBtn.type = 'button';
        resendBtn.className = 'mwTextLinkBtn';
        resendBtn.textContent = 'Resend code';
        startCooldown(resendBtn, render._cooldown || 60, 'Resend code');
        resendBtn.onclick = async () => {
          resendBtn.disabled = true;
          setStatus(status, '', '');
          try {
            const { ok, data } = await postJson({ op: 'forgotPasswordRequest', role: selectedRole, phone: savedPhone });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Wait before requesting another code.');
              startCooldown(resendBtn, data.cooldownSeconds || 30, 'Resend code');
              return;
            }
            setStatus(info, 'info', data.message);
            startCooldown(resendBtn, data.cooldownSeconds || 60, 'Resend code');
          } catch {
            setStatus(status, 'err', 'Could not resend right now. Try again.');
            resendBtn.disabled = false;
          }
        };
        const changeBtn = document.createElement('button');
        changeBtn.type = 'button';
        changeBtn.className = 'mwTextLinkBtn';
        changeBtn.textContent = 'Change number';
        changeBtn.onclick = () => { otpStep = 1; render(); };
        resendRow.append(resendBtn, changeBtn);

        const pwLbl = document.createElement('label');
        pwLbl.textContent = 'New password';
        const pwInput = document.createElement('input');
        pwInput.type = 'password';
        pwInput.autocomplete = 'new-password';
        pwInput.minLength = 15;
        pwInput.maxLength = 128;
        pwInput.placeholder = 'At least 15 characters';
        pwInput.required = true;
        pwLbl.append(pwInput);
        wrapPasswordToggle(pwInput);

        const strengthEl = document.createElement('div');
        attachStrengthMeter(pwInput, strengthEl);

        const confirmLbl = document.createElement('label');
        confirmLbl.textContent = 'Confirm new password';
        const confirmInput = document.createElement('input');
        confirmInput.type = 'password';
        confirmInput.autocomplete = 'new-password';
        confirmInput.minLength = 15;
        confirmInput.maxLength = 128;
        confirmInput.placeholder = 'Repeat new password';
        confirmInput.required = true;
        confirmLbl.append(confirmInput);
        wrapPasswordToggle(confirmInput);

        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'mwAccentBtn';
        submit.textContent = 'Reset password';

        form.append(otpLbl, resendRow, pwLbl, strengthEl, confirmLbl, status, submit);
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          if (pwInput.value !== confirmInput.value) {
            setStatus(status, 'err', 'Passwords do not match.');
            return;
          }
          submit.disabled = true;
          submit.textContent = 'Updating password…';
          setStatus(status, '', '');
          try {
            const { ok, data } = await postJson({
              op: 'forgotPasswordReset',
              role: selectedRole,
              phone: savedPhone,
              code: otpInput.value.trim(),
              password: pwInput.value,
            });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Could not reset password. Check your code and try again.');
              return;
            }
            otpStep = 3;
            render();
          } catch {
            setStatus(status, 'err', 'Connection interrupted. Please try again.');
          } finally {
            submit.disabled = false;
            submit.textContent = 'Reset password';
          }
        };
        content.append(info, form);
      } else {
        const okBox = document.createElement('div');
        okBox.className = 'mwStatusBox ok';
        okBox.textContent = 'Your password has been updated. All previous login sessions have been signed out and a security notification was sent to your verified email.';
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'mwAccentBtn';
        doneBtn.textContent = 'Return to Sign In';
        doneBtn.onclick = () => {
          if ($('mobile') && savedPhone) $('mobile').value = savedPhone;
          dialog.close();
          $('pass')?.focus();
        };
        content.append(okBox, doneBtn);
      }
    }

    function renderBackupTab() {
      const p = document.createElement('p');
      p.textContent = 'Use a previously saved one-time backup recovery code if you cannot receive email OTPs right now.';
      const form = document.createElement('form');
      const status = document.createElement('div');
      status.className = 'mwStatusBox';
      status.setAttribute('role', 'status');

      const roleLbl = document.createElement('label');
      roleLbl.textContent = 'Account type';
      const phoneLbl = document.createElement('label');
      phoneLbl.textContent = 'Registered mobile number';
      const phoneInput = document.createElement('input');
      phoneInput.type = 'tel';
      phoneInput.inputMode = 'tel';
      phoneInput.placeholder = '09XX XXX XXXX';
      phoneInput.required = true;
      phoneInput.maxLength = 30;
      phoneInput.value = savedPhone || ($('mobile')?.value || '');
      phoneLbl.append(phoneInput);

      const codeLbl = document.createElement('label');
      codeLbl.textContent = 'One-time backup recovery code';
      const codeInput = document.createElement('input');
      codeInput.type = 'password';
      codeInput.autocomplete = 'off';
      codeInput.placeholder = '64-character recovery code';
      codeInput.maxLength = 64;
      codeInput.required = true;
      codeLbl.append(codeInput);
      wrapPasswordToggle(codeInput);

      const pwLbl = document.createElement('label');
      pwLbl.textContent = 'New password';
      const pwInput = document.createElement('input');
      pwInput.type = 'password';
      pwInput.autocomplete = 'new-password';
      pwInput.minLength = 15;
      pwInput.maxLength = 128;
      pwInput.placeholder = 'At least 15 characters';
      pwInput.required = true;
      pwLbl.append(pwInput);
      wrapPasswordToggle(pwInput);

      const strengthEl = document.createElement('div');
      attachStrengthMeter(pwInput, strengthEl);

      const confirmLbl = document.createElement('label');
      confirmLbl.textContent = 'Confirm new password';
      const confirmInput = document.createElement('input');
      confirmInput.type = 'password';
      confirmInput.autocomplete = 'new-password';
      confirmInput.minLength = 15;
      confirmInput.maxLength = 128;
      confirmInput.required = true;
      confirmLbl.append(confirmInput);
      wrapPasswordToggle(confirmInput);

      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'mwAccentBtn';
      submit.textContent = 'Reset with recovery code';

      form.append(roleLbl, roleSelector(), phoneLbl, codeLbl, pwLbl, strengthEl, confirmLbl, status, submit);
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (submit.disabled) return;
        if (pwInput.value !== confirmInput.value) {
          setStatus(status, 'err', 'Passwords do not match.');
          return;
        }
        submit.disabled = true;
        submit.textContent = 'Resetting…';
        setStatus(status, '', '');
        try {
          const { ok, data } = await postJson({
            op: 'resetPassword',
            role: selectedRole,
            phone: phoneInput.value.trim(),
            code: codeInput.value.trim(),
            password: pwInput.value,
          });
          if (!ok) {
            setStatus(status, 'err', data.error || 'Could not complete recovery. Check your details and try again.');
            return;
          }
          setStatus(status, 'ok', 'Password reset successful. Previous sessions were signed out. Sign in again and generate a new backup code in Profile → Security.');
          codeInput.value = pwInput.value = confirmInput.value = '';
        } catch {
          setStatus(status, 'err', 'Connection interrupted. Please try again.');
        } finally {
          submit.disabled = false;
          submit.textContent = 'Reset with recovery code';
        }
      };
      content.append(p, form);
    }

    function renderAdminTab() {
      const modeSwitch = document.createElement('div');
      modeSwitch.className = 'mwRoleSegment';
      for (const [m, label] of [['request', 'Request recovery'], ['complete', 'Have a recovery token']]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.setAttribute('aria-pressed', String(adminMode === m));
        b.onclick = () => { adminMode = m; adminStep = 1; render(); };
        modeSwitch.append(b);
      }
      content.append(modeSwitch);

      if (adminMode === 'request') {
        const p = document.createElement('p');
        p.textContent = 'Lost access to both your password and verified email? Submit a request for MatiWheels Super Admin identity verification. Knowing a mobile number alone will never reset an account.';
        const form = document.createElement('form');
        const status = document.createElement('div');
        status.className = 'mwStatusBox';
        status.setAttribute('role', 'status');

        const roleLbl = document.createElement('label');
        roleLbl.textContent = 'Account type';
        const phoneLbl = document.createElement('label');
        phoneLbl.textContent = 'Registered mobile number';
        const phoneInput = document.createElement('input');
        phoneInput.type = 'tel';
        phoneInput.inputMode = 'tel';
        phoneInput.placeholder = '09XX XXX XXXX';
        phoneInput.required = true;
        phoneInput.maxLength = 30;
        phoneInput.value = savedPhone || ($('mobile')?.value || '');
        phoneLbl.append(phoneInput);

        const reasonLbl = document.createElement('label');
        reasonLbl.textContent = 'Brief explanation (optional)';
        const reasonInput = document.createElement('textarea');
        reasonInput.maxLength = 240;
        reasonInput.placeholder = 'e.g. Lost access to my old email account';
        reasonLbl.append(reasonInput);

        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'mwAccentBtn';
        submit.textContent = 'Submit recovery request';

        const refHolder = document.createElement('div');
        form.append(roleLbl, roleSelector(), phoneLbl, reasonLbl, status, refHolder, submit);
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          submit.disabled = true;
          submit.textContent = 'Submitting…';
          setStatus(status, '', '');
          refHolder.replaceChildren();
          try {
            const { ok, data } = await postJson({
              op: 'adminRecoverySubmit',
              role: selectedRole,
              phone: phoneInput.value.trim(),
              reason: reasonInput.value.trim(),
            });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Could not submit request.');
              return;
            }
            adminRef = data.referenceNo || '';
            setStatus(status, 'ok', data.message);
            if (adminRef) {
              const box = document.createElement('div');
              box.className = 'mwCodeDisplay';
              box.textContent = 'Reference: ' + adminRef;
              refHolder.append(box);
            }
          } catch {
            setStatus(status, 'err', 'Connection interrupted. Please try again.');
          } finally {
            submit.disabled = false;
            submit.textContent = 'Submit recovery request';
          }
        };
        content.append(p, form);
      } else if (adminStep === 1) {
        const p = document.createElement('p');
        p.textContent = 'After MatiWheels Super Admin verifies your identity and issues your short-lived recovery token, enter it below with a new email address to verify.';
        const form = document.createElement('form');
        const status = document.createElement('div');
        status.className = 'mwStatusBox';
        status.setAttribute('role', 'status');

        const refLbl = document.createElement('label');
        refLbl.textContent = 'Recovery reference number';
        const refInput = document.createElement('input');
        refInput.type = 'text';
        refInput.placeholder = 'MWR-YYYYMMDD-XXXXXX';
        refInput.required = true;
        refInput.value = adminRef;
        refLbl.append(refInput);

        const tokLbl = document.createElement('label');
        tokLbl.textContent = 'One-time Super Admin recovery token';
        const tokInput = document.createElement('input');
        tokInput.type = 'password';
        tokInput.placeholder = 'MWRT-…';
        tokInput.required = true;
        tokInput.value = adminTok;
        tokLbl.append(tokInput);
        wrapPasswordToggle(tokInput);

        const emailLbl = document.createElement('label');
        emailLbl.textContent = 'New email address to verify';
        const emailInput = document.createElement('input');
        emailInput.type = 'email';
        emailInput.inputMode = 'email';
        emailInput.autocomplete = 'email';
        emailInput.placeholder = 'you@example.com';
        emailInput.required = true;
        emailInput.value = adminEmail;
        emailLbl.append(emailInput);

        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'mwAccentBtn';
        submit.textContent = 'Send email verification code';

        form.append(refLbl, tokLbl, emailLbl, status, submit);
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          adminRef = refInput.value.trim().toUpperCase();
          adminTok = tokInput.value.trim().toUpperCase();
          adminEmail = emailInput.value.trim().toLowerCase();
          submit.disabled = true;
          submit.textContent = 'Verifying token & sending OTP…';
          setStatus(status, '', '');
          try {
            const { ok, data } = await postJson({
              op: 'adminRecoverySendEmailOtp',
              referenceNo: adminRef,
              recoveryToken: adminTok,
              email: adminEmail,
            });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Could not verify token or send code.');
              return;
            }
            adminStep = 2;
            render(data.message, data.cooldownSeconds || 60);
          } catch {
            setStatus(status, 'err', 'Connection interrupted. Please try again.');
          } finally {
            submit.disabled = false;
            submit.textContent = 'Send email verification code';
          }
        };
        content.append(p, form);
      } else {
        const info = document.createElement('div');
        info.className = 'mwStatusBox info';
        info.textContent = render._banner || 'Enter the 6-digit code sent to your new email and create a new password.';
        const form = document.createElement('form');
        const status = document.createElement('div');
        status.className = 'mwStatusBox';
        status.setAttribute('role', 'alert');

        const otpLbl = document.createElement('label');
        otpLbl.textContent = '6-digit email verification code';
        const otpInput = document.createElement('input');
        otpInput.type = 'text';
        otpInput.inputMode = 'numeric';
        otpInput.autocomplete = 'one-time-code';
        otpInput.pattern = '[0-9]{6}';
        otpInput.maxLength = 6;
        otpInput.placeholder = '000000';
        otpInput.className = 'mwOtpInput';
        otpInput.required = true;
        otpLbl.append(otpInput);

        const pwLbl = document.createElement('label');
        pwLbl.textContent = 'New password';
        const pwInput = document.createElement('input');
        pwInput.type = 'password';
        pwInput.autocomplete = 'new-password';
        pwInput.minLength = 15;
        pwInput.maxLength = 128;
        pwInput.required = true;
        pwLbl.append(pwInput);
        wrapPasswordToggle(pwInput);
        const strengthEl = document.createElement('div');
        attachStrengthMeter(pwInput, strengthEl);

        const confirmLbl = document.createElement('label');
        confirmLbl.textContent = 'Confirm new password';
        const confirmInput = document.createElement('input');
        confirmInput.type = 'password';
        confirmInput.autocomplete = 'new-password';
        confirmInput.minLength = 15;
        confirmInput.maxLength = 128;
        confirmInput.required = true;
        confirmLbl.append(confirmInput);
        wrapPasswordToggle(confirmInput);

        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.className = 'mwAccentBtn';
        submit.textContent = 'Complete account recovery';

        form.append(otpLbl, pwLbl, strengthEl, confirmLbl, status, submit);
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (submit.disabled) return;
          if (pwInput.value !== confirmInput.value) {
            setStatus(status, 'err', 'Passwords do not match.');
            return;
          }
          submit.disabled = true;
          submit.textContent = 'Completing recovery…';
          setStatus(status, '', '');
          try {
            const { ok, data } = await postJson({
              op: 'adminRecoveryComplete',
              referenceNo: adminRef,
              recoveryToken: adminTok,
              email: adminEmail,
              code: otpInput.value.trim(),
              password: pwInput.value,
            });
            if (!ok) {
              setStatus(status, 'err', data.error || 'Could not complete account recovery.');
              return;
            }
            content.replaceChildren();
            const okBox = document.createElement('div');
            okBox.className = 'mwStatusBox ok';
            okBox.textContent = `Recovery complete! Your new email (${data.maskedEmail}) is verified, your password has been updated, and all previous sessions were signed out.`;
            const backBtn = document.createElement('button');
            backBtn.type = 'button';
            backBtn.className = 'mwAccentBtn';
            backBtn.textContent = 'Sign in now';
            backBtn.onclick = () => dialog.close();
            content.append(okBox, backBtn);
          } catch {
            setStatus(status, 'err', 'Connection interrupted. Please try again.');
          } finally {
            submit.disabled = false;
            submit.textContent = 'Complete account recovery';
          }
        };
        content.append(info, form);
      }
    }

    function render(bannerText = '', cooldown = 60) {
      render._banner = bannerText;
      render._cooldown = cooldown;
      renderTabs();
      content.replaceChildren();
      if (activeTab === 'otp') renderOtpTab();
      else if (activeTab === 'backup') renderBackupTab();
      else renderAdminTab();
    }

    render();
  }

  // -------------------------------------------------------------------------
  // 2. Post-Signup Email Verification Prompt (Non-blocking)
  // -------------------------------------------------------------------------
  function openPostSignupVerifyModal(info, authToken, role, onVerified) {
    const { dialog, body } = createModal('Verify Your Email');
    const banner = document.createElement('div');
    banner.className = 'mwStatusBox ' + (info.sent ? 'info' : 'err');
    banner.textContent = info.message || `We sent a 6-digit verification code to ${info.maskedEmail}.`;

    const form = document.createElement('form');
    const status = document.createElement('div');
    status.className = 'mwStatusBox';
    status.setAttribute('role', 'status');

    const otpLbl = document.createElement('label');
    otpLbl.textContent = '6-digit verification code';
    const otpInput = document.createElement('input');
    otpInput.type = 'text';
    otpInput.inputMode = 'numeric';
    otpInput.autocomplete = 'one-time-code';
    otpInput.pattern = '[0-9]{6}';
    otpInput.maxLength = 6;
    otpInput.placeholder = '000000';
    otpInput.className = 'mwOtpInput';
    otpInput.required = true;
    otpLbl.append(otpInput);

    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'mwAccentBtn';
    submit.textContent = 'Verify email';

    const resendBtn = document.createElement('button');
    resendBtn.type = 'button';
    resendBtn.className = 'mwSecondaryBtn';
    resendBtn.textContent = 'Resend verification code';
    if (info.sent) startCooldown(resendBtn, info.cooldownSeconds || 60, 'Resend verification code');
    resendBtn.onclick = async () => {
      resendBtn.disabled = true;
      setStatus(status, '', '');
      try {
        const { ok, data } = await postJson({ op: 'emailSendOtp', role }, authToken);
        if (!ok || !data.sent) {
          setStatus(status, 'err', data.message || data.error || 'Could not resend code.');
          if (data.cooldownSeconds) startCooldown(resendBtn, data.cooldownSeconds, 'Resend verification code');
          else resendBtn.disabled = false;
          return;
        }
        setStatus(banner, 'info', data.message);
        startCooldown(resendBtn, data.cooldownSeconds || 60, 'Resend verification code');
      } catch {
        setStatus(status, 'err', 'Connection error.');
        resendBtn.disabled = false;
      }
    };

    const laterBtn = document.createElement('button');
    laterBtn.type = 'button';
    laterBtn.className = 'mwTextLinkBtn';
    laterBtn.textContent = 'Verify later in Profile → Security & Login';
    laterBtn.onclick = () => dialog.close();

    form.append(otpLbl, status, submit, resendBtn, laterBtn);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      submit.textContent = 'Verifying…';
      setStatus(status, '', '');
      try {
        const { ok, data } = await postJson({ op: 'emailVerifyOtp', role, code: otpInput.value.trim() }, authToken);
        if (!ok) {
          setStatus(status, 'err', data.error || 'Incorrect or expired code.');
          return;
        }
        setStatus(status, 'ok', 'Email verified! Password recovery is now active.');
        onVerified?.();
        setTimeout(() => dialog.close(), 900);
      } catch {
        setStatus(status, 'err', 'Connection error. Please try again.');
      } finally {
        submit.disabled = false;
        submit.textContent = 'Verify email';
      }
    };
    body.append(banner, form);
  }

  // -------------------------------------------------------------------------
  // 3. WebAuthn / Passkey Sign-in & Enrollment Helpers
  // -------------------------------------------------------------------------
  async function performPasskeySignin(btn) {
    const profile = detectBiometricProfile();
    const errEl = $('authError');
    if (errEl) errEl.textContent = '';
    if (!biometricSupported()) {
      if (errEl) errEl.textContent = `${profile.shortLabel} sign-in is not supported on this device or browser. Sign in with your mobile number and password.`;
      return;
    }
    const prevLabel = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = `Waiting for ${profile.shortLabel}…`;
    try {
      const preferred = $('signinProfile')?.querySelector('input:checked')?.value || 'auto';
      const phone = ($('mobile')?.value || '').trim();
      const begin = await postJson({
        op: 'passkeyAuthBegin',
        role: preferred,
        ...(preferred !== 'auto' ? { choice: preferred } : {}),
        ...(phone ? { phone } : {}),
      });
      if (!begin.ok || !begin.data?.publicKey) {
        throw Error(begin.data?.error || `Could not start ${profile.shortLabel} sign-in.`);
      }
      const pk = begin.data.publicKey;
      let credential = null;

      if (hasNativeAndroidBiometrics() && window.mwAndroid?.bioGet) {
        try {
          credential = await window.mwAndroid.bioGet({
            challenge: pk.challenge,
            rpId: pk.rpId,
            targetRole: preferred,
            allowCredentials: Array.isArray(pk.allowCredentials) ? pk.allowCredentials.map((c) => c.id) : [],
          });
        } catch (bioErr) {
          // If no local native key exists yet but WebView WebAuthn is also available,
          // try synced Credential Manager passkeys before surfacing setup guidance.
          if (bioErr?.code !== 'no_credential' || !passkeySupported()) {
            throw bioErr;
          }
        }
      }

      if (!credential) {
        const publicKey = {
          ...pk,
          challenge: b64uDecode(pk.challenge),
          ...(Array.isArray(pk.allowCredentials)
            ? {
                allowCredentials: pk.allowCredentials.map((c) => ({
                  ...c,
                  id: b64uDecode(c.id),
                })),
              }
            : {}),
        };
        const assertion = await navigator.credentials.get({ publicKey });
        if (!assertion || !assertion.response) throw Error(`${profile.shortLabel} verification was cancelled.`);
        credential = {
          id: assertion.id,
          rawId: b64uEncode(assertion.rawId),
          type: assertion.type,
          response: {
            clientDataJSON: b64uEncode(assertion.response.clientDataJSON),
            authenticatorData: b64uEncode(assertion.response.authenticatorData),
            signature: b64uEncode(assertion.response.signature),
            ...(assertion.response.userHandle ? { userHandle: b64uEncode(assertion.response.userHandle) } : {}),
          },
        };
      }

      const payload = {
        op: 'passkeyAuthComplete',
        challengeId: begin.data.challengeId,
        ...(preferred !== 'auto' ? { choice: preferred } : {}),
        credential,
      };
      if (location.protocol === 'https:') {
        payload.browserSession = true;
        payload.remember = $('rememberDevice')?.checked === true;
        if (payload.remember) payload.trustedDays = 30;
      }

      const done = await postJson(payload);
      if (!done.ok || !done.data?.token) {
        throw Error(done.data?.error || `${profile.shortLabel} sign-in failed. Try again or use your password.`);
      }
      if ($('pass')) $('pass').value = '';
      if (typeof openMode === 'function') {
        const redirected = openMode({ ...done.data, role: done.data.role || document.documentElement.dataset.role });
        if (redirected) return;
      }
      if (typeof call === 'function') await call('get');
      if (typeof t !== 'undefined' && t) window.scrollTo(0, 0);
    } catch (e) {
      const msg =
        e?.code === 'no_credential'
          ? `No ${profile.shortLabel} sign-in is set up on this device yet. Sign in with your password first, then turn it on in Profile → Security & Login.`
          : e?.code === 'cancelled' || e?.name === 'NotAllowedError' || e?.name === 'AbortError'
            ? `${profile.shortLabel} sign-in was cancelled or isn’t set up on this device yet. Sign in with your password first, then turn it on in Profile → Security & Login.`
            : e?.name === 'SecurityError' || e?.name === 'NotSupportedError'
              ? `${profile.shortLabel} sign-in is unavailable in this browser context. Open MatiWheels in Safari or Chrome, or sign in with your mobile number and password.`
              : e?.message || `${profile.shortLabel} sign-in failed.`;
      if (errEl) errEl.textContent = msg;
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevLabel;
    }
  }

  async function enrollPasskey(authToken, role, customLabel) {
    const profile = detectBiometricProfile();
    if (!biometricSupported()) {
      throw Error(`This device or browser does not support ${profile.shortLabel} or passkey sign-in. You can always use your password.`);
    }
    const begin = await postJson({ op: 'passkeyRegisterBegin', role }, authToken);
    if (!begin.ok || !begin.data?.publicKey) {
      throw Error(begin.data?.error || 'Could not start biometric passkey setup.');
    }
    const pk = begin.data.publicKey;
    const label = customLabel || begin.data.suggestedLabel || '';
    let credential;

    if (hasNativeAndroidBiometrics() && window.mwAndroid?.bioCreate) {
      credential = await window.mwAndroid.bioCreate(role, authToken, {
        challenge: pk.challenge,
        rpId: pk.rpId,
        userId: pk.user.id,
        label: label || 'Android Biometric',
      });
    } else {
      const publicKey = {
        ...pk,
        challenge: b64uDecode(pk.challenge),
        user: { ...pk.user, id: b64uDecode(pk.user.id) },
        excludeCredentials: (pk.excludeCredentials || []).map((c) => ({ ...c, id: b64uDecode(c.id) })),
      };
      const cred = await navigator.credentials.create({ publicKey });
      if (!cred || !cred.response) throw Error(`${profile.shortLabel} setup was cancelled.`);
      const transports = typeof cred.response.getTransports === 'function' ? cred.response.getTransports() : [];
      credential = {
        id: cred.id,
        rawId: b64uEncode(cred.rawId),
        type: cred.type,
        transports,
        response: {
          clientDataJSON: b64uEncode(cred.response.clientDataJSON),
          attestationObject: b64uEncode(cred.response.attestationObject),
        },
      };
    }

    const done = await postJson(
      {
        op: 'passkeyRegisterComplete',
        role,
        challengeId: begin.data.challengeId,
        label,
        credential,
      },
      authToken,
    );
    if (!done.ok) throw Error(done.data?.error || 'Could not save biometric passkey.');
    return done.data;
  }

  // -------------------------------------------------------------------------
  // 4. Security & Login Settings Sheet (Profile -> Security & Login)
  // -------------------------------------------------------------------------
  const ACTIVITY_LABELS = {
    signin_password: 'Signed in with password',
    signin_passkey: 'Signed in with passkey',
    signup: 'Account created',
    switch_mode: 'Switched account mode',
    password_changed: 'Password updated',
    password_reset_otp: 'Password reset via email OTP',
    password_reset_code: 'Password reset via backup code',
    email_verified: 'Email address verified',
    email_changed: 'Verified email address changed',
    passkey_added: 'Passkey enrolled',
    passkey_revoked: 'Passkey removed',
    sessions_revoked: 'Signed out of all devices',
    session_revoked: 'Ended a device session',
    recovery_code_created: 'Backup recovery code created',
    admin_recovery_requested: 'Super Admin recovery requested',
    admin_recovery_approved: 'Super Admin recovery approved',
    admin_recovery_rejected: 'Super Admin recovery rejected',
    admin_recovery_completed: 'Super Admin recovery completed',
  };

  async function renderSecuritySheet(body, { authToken, role, onStateChanged, onSignOutAll }) {
    if ($('sheet') && $('sheet').contains(body)) $('sheet').dataset.page = 'security';
    body.replaceChildren();
    const loading = document.createElement('p');
    loading.textContent = 'Loading security settings…';
    body.append(loading);

    const res = await postJson({ op: 'securitySummary', role }, authToken).catch(() => null);
    if (!body.isConnected) return;
    if (!res || !res.ok) {
      body.replaceChildren();
      const err = document.createElement('div');
      err.className = 'mwStatusBox err';
      err.textContent = res?.data?.error || 'Could not load security settings. Check your connection and retry.';
      body.append(err);
      return;
    }

    const s = res.data;
    body.replaceChildren();
    const reload = () => renderSecuritySheet(body, { authToken, role, onStateChanged, onSignOutAll });

    // Card 1: Account identity & verified email
    const identityCard = document.createElement('section');
    identityCard.className = 'mwSecCard';
    const idHead = document.createElement('div');
    idHead.className = 'mwSecCardHead';
    idHead.innerHTML = '<h3>Account & Recovery Email</h3>';
    const badge = document.createElement('span');
    badge.className = 'mwEmailBadge ' + s.email.status;
    badge.textContent = s.email.status === 'verified' ? 'Email verified' : s.email.status === 'unverified' ? 'Pending verification' : 'Email not set';
    idHead.append(badge);
    identityCard.append(idHead);

    const mobRow = document.createElement('div');
    mobRow.className = 'mwSecRow';
    mobRow.innerHTML = `<div><strong>Registered mobile number</strong><small>${s.maskedMobile || 'Registered · Shown on next sign-in'}</small></div><span class="mwSecPill">Primary</span>`;
    identityCard.append(mobRow);

    const emailRow = document.createElement('div');
    emailRow.className = 'mwSecRow';
    const emailInfo = document.createElement('div');
    const emTitle = document.createElement('strong');
    emTitle.textContent = s.email.maskedEmail || 'No email address added';
    const emSub = document.createElement('small');
    emSub.textContent =
      s.email.status === 'verified'
        ? 'Verified ' + formatManila(s.email.verifiedAt) + ' · Used for password recovery & security alerts'
        : s.email.status === 'unverified'
          ? 'Unverified · Verify with a 6-digit code to enable password recovery'
          : 'Add and verify an email address so you can securely recover your password.';
    emailInfo.append(emTitle, emSub);
    emailRow.append(emailInfo);
    identityCard.append(emailRow);

    const emailStatus = document.createElement('div');
    emailStatus.className = 'mwStatusBox';
    emailStatus.setAttribute('role', 'status');
    identityCard.append(emailStatus);

    if (s.email.status !== 'verified') {
      const addForm = document.createElement('form');
      const lbl = document.createElement('label');
      lbl.textContent = s.email.status === 'unverified' ? 'Email address (or update before verifying)' : 'Email address';
      const inp = document.createElement('input');
      inp.type = 'email';
      inp.inputMode = 'email';
      inp.autocomplete = 'email';
      inp.placeholder = 'you@example.com';
      inp.maxLength = 254;
      lbl.append(inp);
      const sendBtn = document.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.className = 'primary';
      sendBtn.textContent = s.email.status === 'unverified' ? 'Send verification code' : 'Add email & send code';
      addForm.append(lbl, sendBtn);
      addForm.onsubmit = async (e) => {
        e.preventDefault();
        if (sendBtn.disabled) return;
        sendBtn.disabled = true;
        sendBtn.textContent = 'Sending code…';
        setStatus(emailStatus, '', '');
        try {
          const r = await postJson({ op: 'emailSendOtp', role, ...(inp.value.trim() ? { email: inp.value.trim() } : {}) }, authToken);
          if (!r.ok || !r.data.sent) {
            setStatus(emailStatus, 'err', r.data.message || r.data.error || 'Could not send code.');
            if (r.data.cooldownSeconds) startCooldown(sendBtn, r.data.cooldownSeconds, 'Resend verification code');
            else sendBtn.disabled = false;
            return;
          }
          setStatus(emailStatus, 'info', r.data.message);
          verifyForm.hidden = false;
          startCooldown(sendBtn, r.data.cooldownSeconds || 60, 'Resend verification code');
          onStateChanged?.();
        } catch {
          setStatus(emailStatus, 'err', 'Connection error. Please try again.');
          sendBtn.disabled = false;
        }
      };

      const verifyForm = document.createElement('form');
      verifyForm.hidden = s.email.status !== 'unverified';
      const codeLbl = document.createElement('label');
      codeLbl.textContent = 'Enter 6-digit verification code';
      const codeInp = document.createElement('input');
      codeInp.type = 'text';
      codeInp.inputMode = 'numeric';
      codeInp.autocomplete = 'one-time-code';
      codeInp.maxLength = 6;
      codeInp.placeholder = '000000';
      codeInp.className = 'mwOtpInput';
      codeInp.required = true;
      codeLbl.append(codeInp);
      const verBtn = document.createElement('button');
      verBtn.type = 'submit';
      verBtn.className = 'primary';
      verBtn.textContent = 'Confirm & verify email';
      verifyForm.append(codeLbl, verBtn);
      verifyForm.onsubmit = async (e) => {
        e.preventDefault();
        if (verBtn.disabled) return;
        verBtn.disabled = true;
        verBtn.textContent = 'Verifying…';
        try {
          const r = await postJson({ op: 'emailVerifyOtp', role, code: codeInp.value.trim() }, authToken);
          if (!r.ok) {
            setStatus(emailStatus, 'err', r.data.error || 'Invalid or expired code.');
            return;
          }
          onStateChanged?.();
          await reload();
        } finally {
          verBtn.disabled = false;
          verBtn.textContent = 'Confirm & verify email';
        }
      };
      identityCard.append(addForm, verifyForm);
    } else {
      // Change verified email (requires reauthentication with current password!)
      const changeDetails = document.createElement('details');
      changeDetails.innerHTML = '<summary>Change verified email address</summary>';
      const note = document.createElement('p');
      note.textContent = 'Changing your verified email requires your current password and a 6-digit confirmation code sent to your new email. Your previous email address will be notified.';
      const chForm = document.createElement('form');
      const curLbl = document.createElement('label');
      curLbl.textContent = 'Current password';
      const curPw = document.createElement('input');
      curPw.type = 'password';
      curPw.autocomplete = 'current-password';
      curPw.minLength = 15;
      curPw.maxLength = 128;
      curPw.required = true;
      curLbl.append(curPw);
      wrapPasswordToggle(curPw);

      const newLbl = document.createElement('label');
      newLbl.textContent = 'New email address';
      const newEmailInp = document.createElement('input');
      newEmailInp.type = 'email';
      newEmailInp.inputMode = 'email';
      newEmailInp.autocomplete = 'email';
      newEmailInp.placeholder = 'new-email@example.com';
      newEmailInp.required = true;
      newLbl.append(newEmailInp);

      const reqBtn = document.createElement('button');
      reqBtn.type = 'submit';
      reqBtn.className = 'primary';
      reqBtn.textContent = 'Verify password & send code';
      chForm.append(curLbl, newLbl, reqBtn);

      const confirmForm = document.createElement('form');
      confirmForm.hidden = !s.email.pendingMaskedEmail;
      const otpLbl = document.createElement('label');
      otpLbl.textContent = '6-digit code sent to ' + (s.email.pendingMaskedEmail || 'new email');
      const otpInp = document.createElement('input');
      otpInp.type = 'text';
      otpInp.inputMode = 'numeric';
      otpInp.autocomplete = 'one-time-code';
      otpInp.maxLength = 6;
      otpInp.placeholder = '000000';
      otpInp.className = 'mwOtpInput';
      otpInp.required = true;
      otpLbl.append(otpInp);
      const confBtn = document.createElement('button');
      confBtn.type = 'submit';
      confBtn.className = 'primary';
      confBtn.textContent = 'Confirm email change';
      confirmForm.append(otpLbl, confBtn);

      chForm.onsubmit = async (e) => {
        e.preventDefault();
        if (reqBtn.disabled) return;
        reqBtn.disabled = true;
        reqBtn.textContent = 'Sending code…';
        setStatus(emailStatus, '', '');
        try {
          const r = await postJson({ op: 'emailChangeRequest', role, currentPassword: curPw.value, email: newEmailInp.value.trim() }, authToken);
          curPw.value = '';
          if (!r.ok || !r.data.sent) {
            setStatus(emailStatus, 'err', r.data.message || r.data.error || 'Could not start email change.');
            return;
          }
          setStatus(emailStatus, 'info', r.data.message);
          otpLbl.firstChild.textContent = '6-digit code sent to ' + r.data.pendingMaskedEmail;
          confirmForm.hidden = false;
        } finally {
          reqBtn.disabled = false;
          reqBtn.textContent = 'Verify password & send code';
        }
      };

      confirmForm.onsubmit = async (e) => {
        e.preventDefault();
        if (confBtn.disabled) return;
        confBtn.disabled = true;
        confBtn.textContent = 'Updating…';
        try {
          const r = await postJson({ op: 'emailChangeConfirm', role, code: otpInp.value.trim() }, authToken);
          if (!r.ok) {
            setStatus(emailStatus, 'err', r.data.error || 'Invalid or expired code.');
            return;
          }
          onStateChanged?.();
          await reload();
        } finally {
          confBtn.disabled = false;
          confBtn.textContent = 'Confirm email change';
        }
      };
      changeDetails.append(note, chForm, confirmForm);
      identityCard.append(changeDetails);
    }
    body.append(identityCard);

    // Card 2: Passkeys (Face ID, Touch ID, Fingerprint, Windows Hello)
    const bioProfile = detectBiometricProfile();
    const canBio = biometricSupported();
    const pkCard = document.createElement('section');
    pkCard.className = 'mwSecCard';
    const pkHead = document.createElement('div');
    pkHead.className = 'mwSecCardHead';
    pkHead.innerHTML = '<h3>Passkeys · Face ID &amp; Fingerprint</h3>';
    const pkCount = document.createElement('span');
    pkCount.className = 'mwSecPill' + (s.passkeys.length ? '' : ' muted');
    pkCount.textContent = s.passkeys.length ? `${s.passkeys.length} active` : 'Not set up';
    pkHead.append(pkCount);
    pkCard.append(pkHead);

    const pkDesc = document.createElement('p');
    pkDesc.textContent = canBio
      ? 'Sign in faster with Face ID, Touch ID, Android face/fingerprint, or Windows Hello. Your device verifies your identity (or device PIN) — MatiWheels never sees or stores biometric data.'
      : 'Face / biometric passkeys are not supported in this browser or device. Your mobile number and password remain fully available.';
    pkCard.append(pkDesc);

    const pkStatus = document.createElement('div');
    pkStatus.className = 'mwStatusBox';
    pkStatus.setAttribute('role', 'status');
    pkCard.append(pkStatus);

    if (canBio) {
      const addForm = document.createElement('form');
      const lbl = document.createElement('label');
      lbl.textContent = 'Device name (optional)';
      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.maxLength = 48;
      nameInp.placeholder = 'e.g. My iPhone Face ID or Android Phone';
      lbl.append(nameInp);
      const addBtn = document.createElement('button');
      addBtn.type = 'submit';
      addBtn.className = 'primary';
      addBtn.textContent = bioProfile.enrollLabel;
      addForm.append(lbl, addBtn);
      addForm.onsubmit = async (e) => {
        e.preventDefault();
        if (addBtn.disabled) return;
        addBtn.disabled = true;
        addBtn.textContent = `Waiting for ${bioProfile.shortLabel}…`;
        setStatus(pkStatus, '', '');
        try {
          await enrollPasskey(authToken, role, nameInp.value.trim());
          onStateChanged?.();
          await reload();
        } catch (err) {
          const msg =
            err?.code === 'cancelled' || err?.name === 'NotAllowedError' || err?.name === 'AbortError'
              ? `${bioProfile.shortLabel} setup was cancelled.`
              : err?.name === 'InvalidStateError'
                ? 'This device already has a passkey for this account.'
                : err?.message || 'Could not enable biometric sign-in.';
          setStatus(pkStatus, 'err', msg);
        } finally {
          addBtn.disabled = false;
          addBtn.textContent = bioProfile.enrollLabel;
        }
      };
      pkCard.append(addForm);
    }

    for (const pk of s.passkeys) {
      const row = document.createElement('div');
      row.className = 'mwSecRow';
      const info = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = pk.label;
      const meta = document.createElement('small');
      meta.textContent = `Added ${formatManila(pk.createdAt)}` + (pk.lastUsedAt ? ` · Last used ${formatManila(pk.lastUsedAt)}` : '') + (pk.synced ? ' · Synced passkey' : '');
      info.append(strong, meta);
      const revokeBtn = document.createElement('button');
      revokeBtn.type = 'button';
      revokeBtn.className = 'danger';
      revokeBtn.textContent = 'Revoke';
      revokeBtn.onclick = async () => {
        if (!confirm(`Remove passkey "${pk.label}"? You can still sign in with your password.`)) return;
        revokeBtn.disabled = true;
        const r = await postJson({ op: 'passkeyRevoke', role, passkeyId: pk.id }, authToken);
        if (!r.ok) {
          setStatus(pkStatus, 'err', r.data.error || 'Could not remove passkey.');
          revokeBtn.disabled = false;
          return;
        }
        window.mwAndroid?.bioRemove?.(role, authToken, pk.id).catch(() => {});
        onStateChanged?.();
        await reload();
      };
      row.append(info, revokeBtn);
      pkCard.append(row);
    }
    body.append(pkCard);

    // Card 3: Change Password
    const pwCard = document.createElement('section');
    pwCard.className = 'mwSecCard';
    pwCard.innerHTML = '<div class="mwSecCardHead"><h3>Change Password</h3></div><p>Updating your password signs out all other devices and notifies your verified email.</p>';
    const pwDetails = document.createElement('details');
    pwDetails.innerHTML = '<summary>Update password</summary>';
    const pwStatus = document.createElement('div');
    pwStatus.className = 'mwStatusBox';
    pwStatus.setAttribute('role', 'status');
    const pwForm = document.createElement('form');

    const cLbl = document.createElement('label');
    cLbl.textContent = 'Current password';
    const cInp = document.createElement('input');
    cInp.type = 'password';
    cInp.autocomplete = 'current-password';
    cInp.minLength = 15;
    cInp.maxLength = 128;
    cInp.required = true;
    cLbl.append(cInp);
    wrapPasswordToggle(cInp);

    const nLbl = document.createElement('label');
    nLbl.textContent = 'New password';
    const nInp = document.createElement('input');
    nInp.type = 'password';
    nInp.autocomplete = 'new-password';
    nInp.minLength = 15;
    nInp.maxLength = 128;
    nInp.required = true;
    nLbl.append(nInp);
    wrapPasswordToggle(nInp);
    const nStrength = document.createElement('div');
    attachStrengthMeter(nInp, nStrength);

    const rLbl = document.createElement('label');
    rLbl.textContent = 'Confirm new password';
    const rInp = document.createElement('input');
    rInp.type = 'password';
    rInp.autocomplete = 'new-password';
    rInp.minLength = 15;
    rInp.maxLength = 128;
    rInp.required = true;
    rLbl.append(rInp);
    wrapPasswordToggle(rInp);

    const pwBtn = document.createElement('button');
    pwBtn.type = 'submit';
    pwBtn.className = 'primary';
    pwBtn.textContent = 'Save new password';

    pwForm.append(cLbl, nLbl, nStrength, rLbl, pwStatus, pwBtn);
    pwForm.onsubmit = async (e) => {
      e.preventDefault();
      if (pwBtn.disabled) return;
      if (nInp.value !== rInp.value) {
        setStatus(pwStatus, 'err', 'New passwords do not match.');
        return;
      }
      pwBtn.disabled = true;
      pwBtn.textContent = 'Updating password…';
      setStatus(pwStatus, '', '');
      try {
        const r = await postJson({ op: 'changePassword', role, currentPassword: cInp.value, newPassword: nInp.value, signOutOthers: true }, authToken);
        if (!r.ok) {
          setStatus(pwStatus, 'err', r.data.error || 'Could not update password.');
          return;
        }
        cInp.value = nInp.value = rInp.value = '';
        setStatus(pwStatus, 'ok', 'Password updated. Other active sessions have been signed out.');
      } finally {
        pwBtn.disabled = false;
        pwBtn.textContent = 'Save new password';
      }
    };
    pwDetails.append(pwForm);
    pwCard.append(pwDetails);
    body.append(pwCard);

    // Card 4: Backup Recovery Code
    const recCard = document.createElement('section');
    recCard.className = 'mwSecCard';
    const recHead = document.createElement('div');
    recHead.className = 'mwSecCardHead';
    recHead.innerHTML = '<h3>Backup Recovery Code</h3>';
    const recPill = document.createElement('span');
    recPill.className = 'mwSecPill' + (s.recoveryCode.configured ? '' : ' muted');
    recPill.textContent = s.recoveryCode.configured ? 'Active' : 'Not created';
    recHead.append(recPill);
    recCard.append(recHead);
    const recP = document.createElement('p');
    recP.textContent = s.recoveryCode.configured
      ? `Optional offline backup active until ${formatManila(s.recoveryCode.expiresAt)}. Generating a new code replaces the existing one.`
      : 'Create an optional offline backup recovery code in case you ever lose access to your verified email.';
    recCard.append(recP);
    const recStatus = document.createElement('div');
    recStatus.className = 'mwStatusBox';
    recStatus.setAttribute('role', 'status');
    const recDisplay = document.createElement('div');
    const recDetails = document.createElement('details');
    recDetails.innerHTML = `<summary>${s.recoveryCode.configured ? 'Generate replacement backup code' : 'Generate backup recovery code'}</summary>`;
    const recForm = document.createElement('form');
    const recPwLbl = document.createElement('label');
    recPwLbl.textContent = 'Confirm your current password';
    const recPw = document.createElement('input');
    recPw.type = 'password';
    recPw.autocomplete = 'current-password';
    recPw.minLength = 15;
    recPw.maxLength = 128;
    recPw.required = true;
    recPwLbl.append(recPw);
    wrapPasswordToggle(recPw);
    const recBtn = document.createElement('button');
    recBtn.type = 'submit';
    recBtn.className = 'primary';
    recBtn.textContent = 'Generate backup code';
    recForm.append(recPwLbl, recBtn);
    recForm.onsubmit = async (e) => {
      e.preventDefault();
      if (recBtn.disabled) return;
      recBtn.disabled = true;
      recBtn.textContent = 'Generating…';
      setStatus(recStatus, '', '');
      recDisplay.replaceChildren();
      try {
        const r = await postJson({ op: 'createRecoveryAuth', role, currentPassword: recPw.value }, authToken);
        recPw.value = '';
        if (!r.ok || !r.data.code) {
          setStatus(recStatus, 'err', r.data.error || 'Could not generate recovery code.');
          return;
        }
        setStatus(recStatus, 'ok', 'Save this single-use code privately now. It will not be shown again.');
        const codeBox = document.createElement('div');
        codeBox.className = 'mwCodeDisplay';
        codeBox.textContent = r.data.code;
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.textContent = 'Copy backup code';
        copyBtn.onclick = async () => {
          try { await navigator.clipboard.writeText(r.data.code); copyBtn.textContent = 'Copied!'; } catch {}
        };
        recDisplay.append(codeBox, copyBtn);
        recPill.className = 'mwSecPill';
        recPill.textContent = 'Active';
      } finally {
        recBtn.disabled = false;
        recBtn.textContent = 'Generate backup code';
      }
    };
    recDetails.append(recForm);
    recCard.append(recStatus, recDisplay, recDetails);
    body.append(recCard);

    // Card 5: Active Sessions & Sign out of all devices
    const sessCard = document.createElement('section');
    sessCard.className = 'mwSecCard';
    sessCard.innerHTML = `<div class="mwSecCardHead"><h3>Active Sessions</h3><span class="mwSecPill">${s.sessions.length} active</span></div><p>Review devices currently signed into this profile.</p>`;
    const sessStatus = document.createElement('div');
    sessStatus.className = 'mwStatusBox';
    sessCard.append(sessStatus);

    for (const sess of s.sessions) {
      const row = document.createElement('div');
      row.className = 'mwSecRow';
      const info = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = sess.deviceLabel + (sess.current ? ' (This device)' : '');
      const sub = document.createElement('small');
      sub.textContent = `${sess.method === 'passkey' ? 'Passkey' : 'Password'} · ${sess.trusted ? 'Kept signed in (30d)' : 'Standard session'} · Expires ${formatManila(sess.expiresAt)}`;
      info.append(title, sub);
      row.append(info);
      if (sess.current) {
        const pill = document.createElement('span');
        pill.className = 'mwSecPill';
        pill.textContent = 'Current';
        row.append(pill);
      } else {
        const revBtn = document.createElement('button');
        revBtn.type = 'button';
        revBtn.className = 'danger';
        revBtn.textContent = 'Sign out';
        revBtn.onclick = async () => {
          revBtn.disabled = true;
          const r = await postJson({ op: 'revokeSession', role, sessionId: sess.id }, authToken);
          if (!r.ok) {
            setStatus(sessStatus, 'err', r.data.error || 'Could not end session.');
            revBtn.disabled = false;
            return;
          }
          await reload();
        };
        row.append(revBtn);
      }
      sessCard.append(row);
    }

    const outAllBtn = document.createElement('button');
    outAllBtn.type = 'button';
    outAllBtn.className = 'exit';
    outAllBtn.style.marginTop = '10px';
    outAllBtn.textContent = 'Sign out of all devices';
    outAllBtn.onclick = () => onSignOutAll?.();
    sessCard.append(outAllBtn);
    body.append(sessCard);

    // Card 6: Recent Login & Security Activity
    const actCard = document.createElement('section');
    actCard.className = 'mwSecCard';
    actCard.innerHTML = '<div class="mwSecCardHead"><h3>Recent Login Activity</h3></div>';
    if (!s.activity.length) {
      const p = document.createElement('p');
      p.textContent = 'New sign-ins and security updates will appear here.';
      actCard.append(p);
    } else {
      for (const a of s.activity.slice(0, 12)) {
        const row = document.createElement('div');
        row.className = 'mwSecRow';
        const info = document.createElement('div');
        const st = document.createElement('strong');
        st.textContent = ACTIVITY_LABELS[a.event] || a.event;
        const sm = document.createElement('small');
        sm.textContent = `${a.deviceLabel || 'Device'} · ${formatManila(a.createdAt)}`;
        info.append(st, sm);
        row.append(info);
        actCard.append(row);
      }
    }
    body.append(actCard);

    // Card 7: Security Notification Preferences & Recovery Assistance
    const prefCard = document.createElement('section');
    prefCard.className = 'mwSecCard';
    prefCard.innerHTML = '<div class="mwSecCardHead"><h3>Security Notifications &amp; Assistance</h3></div>';
    const prefStatus = document.createElement('div');
    prefStatus.className = 'mwStatusBox';
    const toggleLbl = document.createElement('label');
    toggleLbl.className = 'mwSecToggle';
    const toggleText = document.createElement('span');
    toggleText.textContent = 'Email alerts for passkey & session changes (critical password/email alerts always send)';
    const toggleBox = document.createElement('input');
    toggleBox.type = 'checkbox';
    toggleBox.checked = s.email.securityNotify !== false;
    toggleBox.disabled = s.email.status === 'missing';
    toggleBox.onchange = async () => {
      const r = await postJson({ op: 'securityPrefs', role, securityNotify: toggleBox.checked }, authToken);
      if (!r.ok) {
        toggleBox.checked = !toggleBox.checked;
        setStatus(prefStatus, 'err', r.data.error || 'Could not update preference.');
        return;
      }
      setStatus(prefStatus, 'ok', 'Security notification preference saved.');
    };
    toggleLbl.append(toggleText, toggleBox);
    prefCard.append(toggleLbl, prefStatus);

    const assistRow = document.createElement('div');
    assistRow.className = 'mwSecRow';
    const assistInfo = document.createElement('div');
    const assistTitle = document.createElement('strong');
    assistTitle.textContent = 'Account recovery assistance';
    const assistSub = document.createElement('small');
    assistSub.textContent = s.recoveryRequest
      ? `Latest request ${s.recoveryRequest.referenceNo} · Status: ${s.recoveryRequest.status}`
      : 'If you ever lose both password and email access, you can request Super Admin identity-verified recovery from the sign-in screen.';
    assistInfo.append(assistTitle, assistSub);
    assistRow.append(assistInfo);
    prefCard.append(assistRow);
    body.append(prefCard);
  }

  // -------------------------------------------------------------------------
  // 5. Non-blocking Email Reminder & Biometric Setup Banners inside Portal
  // -------------------------------------------------------------------------
  function syncEmailReminderBanner(state, onOpenSecurity, onDismissed) {
    let banner = $('emailReminderBanner');
    const dismissedKey = 'mwEmailRemDismissed:' + (state?.role || '');
    let dismissed = false;
    try { dismissed = sessionStorage.getItem(dismissedKey) === '1'; } catch {}

    const needsVerify = state && state.emailStatus && state.emailStatus !== 'verified' && !state.trip && !dismissed;
    if (!needsVerify) {
      if (banner) banner.hidden = true;
      return;
    }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'emailReminderBanner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', 'Email verification reminder');
      const anchor = $('verified') || $('app')?.firstElementChild;
      if (anchor) anchor.before(banner);
      else $('app')?.prepend(banner);
    }
    banner.hidden = false;
    banner.replaceChildren();
    const copy = document.createElement('div');
    copy.className = 'mwRemCopy';
    const strong = document.createElement('strong');
    strong.textContent = state.emailStatus === 'unverified' ? 'Verify your email address' : 'Add a verified recovery email';
    const p = document.createElement('p');
    p.textContent = state.emailStatus === 'unverified'
      ? `Confirm ${state.maskedEmail} so you can reset your password anytime.`
      : 'Protect your account and enable 6-digit email password recovery.';
    copy.append(strong, p);

    const actions = document.createElement('div');
    actions.className = 'mwRemActions';
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'mwRemPrimary';
    openBtn.textContent = state.emailStatus === 'unverified' ? 'Verify now' : 'Add email';
    openBtn.onclick = () => onOpenSecurity?.();
    const laterBtn = document.createElement('button');
    laterBtn.type = 'button';
    laterBtn.className = 'mwRemDismiss';
    laterBtn.textContent = 'Later';
    laterBtn.onclick = () => {
      try { sessionStorage.setItem(dismissedKey, '1'); } catch {}
      banner.hidden = true;
      onDismissed?.();
    };
    actions.append(openBtn, laterBtn);
    banner.append(copy, actions);
  }

  let bioPromptGen = 0;
  function syncBiometricPromptBanner(state, opts = {}) {
    const gen = ++bioPromptGen;
    let banner = $('biometricPromptBanner');
    const role = state?.role || opts.role || '';
    const dismissedKey = 'mwBioPromptDismissed:' + role;
    let dismissed = false;
    try { dismissed = localStorage.getItem(dismissedKey) === '1' || sessionStorage.getItem(dismissedKey) === '1'; } catch {}

    const emailBannerVisible = !!($('emailReminderBanner') && !$('emailReminderBanner').hidden);
    const eligible = !!(state && state.passkeyCount === 0 && !state.trip && !dismissed && !emailBannerVisible && opts.authToken);
    if (!eligible) {
      if (banner) banner.hidden = true;
      return;
    }

    hasPlatformBiometrics().then((supported) => {
      if (gen !== bioPromptGen || !supported || $('app')?.hidden) {
        if (banner) banner.hidden = true;
        return;
      }
      if ($('emailReminderBanner') && !$('emailReminderBanner').hidden) {
        if (banner) banner.hidden = true;
        return;
      }
      banner = $('biometricPromptBanner');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'biometricPromptBanner';
        banner.setAttribute('role', 'region');
        banner.setAttribute('aria-label', 'Biometric sign-in setup');
        const anchor = $('verified') || $('app')?.firstElementChild;
        if (anchor) anchor.before(banner);
        else $('app')?.prepend(banner);
      }
      const profile = detectBiometricProfile();
      banner.hidden = false;
      banner.replaceChildren();

      const lead = document.createElement('div');
      lead.className = 'mwBioPromptLead';
      const iconWrap = document.createElement('span');
      iconWrap.className = 'mwBioPromptIcon';
      iconWrap.innerHTML = profile.icon;
      const copy = document.createElement('div');
      copy.className = 'mwRemCopy';
      const strong = document.createElement('strong');
      strong.textContent = profile.setupTitle;
      const p = document.createElement('p');
      p.textContent = profile.setupBody;
      copy.append(strong, p);
      lead.append(iconWrap, copy);

      const status = document.createElement('div');
      status.className = 'mwStatusBox';
      status.setAttribute('role', 'status');

      const actions = document.createElement('div');
      actions.className = 'mwRemActions';
      const enableBtn = document.createElement('button');
      enableBtn.type = 'button';
      enableBtn.className = 'mwRemPrimary';
      enableBtn.textContent = 'Enable now';
      enableBtn.onclick = async () => {
        if (enableBtn.disabled) return;
        enableBtn.disabled = true;
        enableBtn.textContent = `Waiting for ${profile.shortLabel}…`;
        setStatus(status, '', '');
        try {
          await enrollPasskey(opts.authToken, role, '');
          try { localStorage.setItem(dismissedKey, '1'); } catch {}
          setStatus(status, 'ok', `${profile.shortLabel} sign-in enabled! You can use it next time on the login screen.`);
          opts.onEnrolled?.();
          setTimeout(() => { if (banner) banner.hidden = true; }, 1400);
        } catch (err) {
          const msg =
            err?.code === 'cancelled' || err?.name === 'NotAllowedError' || err?.name === 'AbortError'
              ? `${profile.shortLabel} setup was cancelled. You can enable it anytime in Profile → Security & Login.`
              : err?.message || `Could not enable ${profile.shortLabel} right now.`;
          setStatus(status, 'err', msg);
          enableBtn.disabled = false;
          enableBtn.textContent = 'Enable now';
        }
      };
      const laterBtn = document.createElement('button');
      laterBtn.type = 'button';
      laterBtn.className = 'mwRemDismiss';
      laterBtn.textContent = 'Not now';
      laterBtn.onclick = () => {
        try {
          localStorage.setItem(dismissedKey, '1');
          sessionStorage.setItem(dismissedKey, '1');
        } catch {}
        banner.hidden = true;
      };
      actions.append(enableBtn, laterBtn);
      banner.append(lead, actions, status);
    });
  }

  // -------------------------------------------------------------------------
  // 6. Wire Login & Signup Enhancements
  // -------------------------------------------------------------------------
  function mountAuthControls() {
    const auth = $('auth');
    if (!auth) return;

    // 1. Place Face ID / Biometric sign-in directly below Sign In so both CTAs
    //    stay visible without scrolling on mobile, followed by Forgot Password.
    const passkeyWrap = document.createElement('div');
    passkeyWrap.id = 'passkeyAuthSection';

    function renderPasskeySection() {
      const profile = detectBiometricProfile();
      passkeyWrap.replaceChildren();
      if (biometricSupported()) {
        const pkBtn = document.createElement('button');
        pkBtn.type = 'button';
        pkBtn.id = 'passkeySigninBtn';
        pkBtn.innerHTML = profile.icon + '<span>' + profile.signinLabel + '</span>';
        pkBtn.onclick = () => performPasskeySignin(pkBtn);
        passkeyWrap.append(pkBtn);
      } else {
        const note = document.createElement('p');
        note.className = 'mwPasskeyFallbackNote';
        note.textContent = 'Face / biometric sign-in is unavailable on this browser — use your mobile number and password.';
        passkeyWrap.append(note);
      }
    }
    renderPasskeySection();

    const forgotRow = document.createElement('div');
    forgotRow.className = 'mwAuthInlineRow';
    forgotRow.id = 'forgotPasswordRow';
    const forgotBtn = document.createElement('button');
    forgotBtn.type = 'button';
    forgotBtn.id = 'forgotPasswordBtn';
    forgotBtn.textContent = 'Forgot password?';
    forgotBtn.onclick = () => openRecoveryModal('otp');
    forgotRow.append(forgotBtn);

    $('enter')?.after(passkeyWrap, forgotRow);

    // Inside the Android APK on logged-out login screens, probe native BiometricPrompt
    // capability so older Android WebViews (API 28-33) still show Face / Fingerprint login.
    const isLoggedOut = typeof token === 'undefined' || !token;
    if (isLoggedOut && window.mwAndroid?.bioStatus) {
      window.mwAndroid.bioStatus().then((st) => {
        if (st?.available) {
          nativeBioAvailable = true;
          renderPasskeySection();
        }
      });
    }

    // 3. Wrap confirm password (#repeat) with visibility toggle & attach live password strength meter
    if ($('repeat')) wrapPasswordToggle($('repeat'));
    const strengthBox = $('passStrength');
    const updateStrength = $('pass') && strengthBox ? attachStrengthMeter($('pass'), strengthBox) : null;

    // 4. Sync visibility of Sign-In-only vs Sign-Up-only elements whenever mode changes
    const syncExtra = () => {
      const isSignin = $('newFields')?.hidden === true;
      forgotRow.hidden = !isSignin;
      passkeyWrap.hidden = !isSignin;
      if (strengthBox) {
        if (isSignin) strengthBox.hidden = true;
        else updateStrength?.();
      }
    };
    if ($('newFields')) {
      new MutationObserver(syncExtra).observe($('newFields'), { attributes: true, attributeFilter: ['hidden'] });
    }
    syncExtra();
  }

  function openSecurityModal(opts) {
    const { dialog, body } = createModal('Security & Login');
    dialog.classList.add('mwSecModal');
    renderSecuritySheet(body, opts);
    return dialog;
  }

  window.mwSecurity = {
    openRecoveryModal,
    openPostSignupVerifyModal,
    renderSecuritySheet,
    openSecurityModal,
    syncEmailReminderBanner,
    syncBiometricPromptBanner,
    passkeySupported,
    biometricSupported,
    detectBiometricProfile,
    evaluateStrength,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountAuthControls, { once: true });
  } else {
    mountAuthControls();
  }
})();
