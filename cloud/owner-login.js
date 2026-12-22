import {
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

async function call(op, fields = {}, password = "") {
  const response = await fetch("/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MW-Browser": "1",

    },
    credentials: "same-origin",
    body: JSON.stringify({ op, ...fields, sessionProof: password }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) {
    const error = Error("Verification failed");
    error.status = response.status;
    throw error;
  }
  return response.json();
}

if (location.origin === "https://admin.matiwheels.com") {
  const form = document.querySelector("#adminLogin"),
    key = form.querySelector("#key");
  const label = key.closest("label"),
    submit = form.querySelector("button"),
    note = form.querySelector("p");
  if (typeof form.onsubmit !== "function" || typeof portalSessions === "undefined")
    throw Error("Sign-in unavailable");
  submit.disabled = false;
  const code = new URLSearchParams(location.hash.slice(1)).get("pair");
  const enrolling = /^[a-f0-9]{32}$/.test(code || "");
  if (enrolling) history.replaceState(null, "", location.pathname);
  const primary = document.createElement("button");
  primary.type = "button";
  primary.className = "primary";
  label.before(primary);
  const fallback = document.createElement("button");
  fallback.type = "button";
  fallback.textContent = "Use admin key";
  fallback.style.cssText =
    "background:transparent;border:1px solid #d6dcd2;font-size:15px;min-height:44px";
  note.before(fallback);
  key.autocomplete = "current-password";
  function mode(showKey) {
    label.style.display = showKey ? "block" : "none";
    submit.style.display = showKey && !enrolling ? "block" : "none";
    fallback.style.display = showKey ? "none" : "block";
    primary.textContent = enrolling
      ? "Set up a passkey"
      : "Sign in with a passkey · Face ID or fingerprint";
    key.disabled = !showKey;
    key.required = showKey;
    if (showKey) key.focus();
  }
  const keyFirst = !enrolling && form.dataset.passkey === "none";
  primary.style.display = keyFirst ? "none" : "block";
  mode(enrolling || keyFirst);
  note.setAttribute("role", "status");
  note.textContent = enrolling
    ? "Enter your existing admin key, then save the passkey on this device."
    : keyFirst
      ? "Use your existing Super Admin key. To enable Face ID, choose Session → Set up a passkey after signing in."
      : "Your device may also offer a PIN or screen lock.";
  fallback.onclick = () => {
    mode(true);
    note.textContent = "Use your existing Super Admin key. No passkey setup is required for this option.";
  };
  if (enrolling) {
    form.querySelector("h2").textContent = "Set up your passkey";
    form.addEventListener(
      "submit",
      (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        primary.click();
      },
      true,
    );
  }
  primary.onclick = async () => {
    if (enrolling && !key.reportValidity()) return;
    primary.disabled = true;
    const caption = primary.textContent;
    primary.textContent = "Waiting for your device…";
    const message = document.querySelector("#notice");
    message.textContent = "";
    try {
      const optionsJSON = await call("ownerBegin", enrolling ? { code } : {});
      const challenge = optionsJSON.challenge;
      if (enrolling) {
        const credential = await startRegistration({ optionsJSON });
        await call("ownerRegister", { credential, challenge }, key.value);
        location.replace(location.pathname);
      } else {
        const credential = await startAuthentication({ optionsJSON });
        key.value = "";
        window.dispatchEvent(
          new CustomEvent("mw-owner-unlock", {
            detail: { credential, challenge },
          }),
        );
      }
    } catch (error) {
      if (enrolling) key.value = "";
      else mode(true);
      message.textContent = error.status === 429
        ? "Too many attempts. Wait a minute before trying again."
        : enrolling
        ? "Setup did not finish. Reload and sign in with your key, then retry from Session."
        : "Passkey sign-in did not finish. Retry or use your admin key.";
    } finally {
      primary.textContent = caption;
      primary.disabled = false;
    }
  };
}
