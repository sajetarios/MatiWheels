(() => {
  let active = null;
  const make = (parent, type, text) => {
    const node = document.createElement(type);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  async function fingerprint(value) {
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(value),
    );
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  }
  async function closeAlerts() {
    const sw = await navigator.serviceWorker?.getRegistration("/");
    if (sw?.getNotifications)
      for (const alert of await sw.getNotifications()) alert.close();
  }
  function reset() {
    if (!active) return;
    // Only dismiss alerts owned by the session being closed.
    const previous=active.token;
    (async()=>{
      if(!window.caches)return;
      const cache=await caches.open("mw-device-v1");
      if((await (await cache.match("/.mw-account"))?.text())===await fingerprint(previous))
        await closeAlerts();
    })().catch(()=>{});
    active.dialog.remove();
    active.button.remove();
    clearInterval(active.timer);
    active = null;
  }
  window.mwAlerts = {
    reset,
    verificationStatus(node,revision) {
      if(active?.role!=="driver")return;
      active.statusNode=node;
      active.reviewRevision=revision;
      active.paintStatus();
    },
    verificationSettings(){if(active?.role==="driver")active.openSettings()},
    ready: key => active?.token===key ? active.registered : undefined,
    refreshNative: () => {
      if (typeof Event === "function") window.dispatchEvent?.(new Event("mwPushSync"));
      return active?.refresh();
    },
    mount(role, token, anchor, open, trip) {
      if (!anchor || !token) return;
      if (active?.token === token) {
        if (active.button.nextElementSibling !== anchor)
          anchor.before(active.button);
        if (
          active.trip !== trip?.id + ":" + trip?.s ||
          active.lastMessage !== trip?.messages?.at(-1)?.at
        )
          active.refresh();
        active.lastMessage = trip?.messages?.at(-1)?.at;
        active.trip = trip?.id + ":" + trip?.s;
        active.until = trip?.offerUntil;
        active.hasTrip = !!trip?.id;
        return;
      }
      reset();
      const dialog = make(document.body, "dialog", ""),
        button = document.createElement("button");
      dialog.className = "mw-inbox";
      dialog.setAttribute("aria-label", "Notifications");
      button.className = "mw-bell";
      button.type = "button";
      button.setAttribute("aria-haspopup", "dialog");
      button.innerHTML =
        '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7M10 20a2.5 2.5 0 0 0 4 0"/></svg>';
      const badge = make(button, "span", ""),
        clock = make(button, "small", "");
      badge.hidden = true;
      button.setAttribute("aria-label", "Notifications");
      anchor.before(button);
      const state = (active = {
        role,
        token,
        button,
        dialog,
        trip: trip?.id + ":" + trip?.s,
        until: trip?.offerUntil,
        hasTrip: !!trip?.id,
      });
      const android = role === 'admin' ? null : window.mwAndroid || window.mwIOS;
      const native = op => android.send(op, role, token);
      let items = [],
        data = {},
        sequence = 0;
      state.openSettings=()=>{
        settings=true;
        dialog.scrollTop=0;
        render();
        if(!dialog.open)dialog.showModal();
        refresh();
      };
      state.paintStatus=()=>{
        const node=state.statusNode;
        if(!node?.isConnected)return;
        const decision=items.find(a=>a.kind==="decision"&&a.event.endsWith("."+state.reviewRevision));
        const detail={
          unavailable:"No delivery record for this session.",
          fetched:"Device retrieved the review alert.",
          accepted:"Push service accepted the review alert.",
          queued:"Review alert queued.",
          failed:"Review alert failed. Check notification settings.",
          obsolete:"Review alert no longer active."
        }[decision?.pushState];
        const status=!data.items?"Cannot confirm phone notification status.":data.registered?
          "Phone notifications on for this driver account.":"Phone notifications off for this driver account. Open settings to enable them.";
        node.textContent=[status,detail].filter(Boolean).join(" ");
      };
      const privateAdmin = role === "admin" && location.origin === "https://admin.matiwheels.com";
      let filter = "All", pending = false, failed = false;
      async function api(op, fields = {}) {
        if (active !== state) throw Error("Account changed.");
        const response = await fetch(
          privateAdmin ? "/session" : role === "admin" ? "/admin/placements" : "/api/pilot",
          {
            method: "POST",
            headers: {
              ...(role === "admin" ? {"X-MW-Browser":"1"} : {}),
              ...(privateAdmin ? {} : {Authorization: "Bearer " + token}),
              "Content-Type": "application/json",
            },
            cache:"no-store", credentials:"same-origin", redirect:"manual",
            ...(typeof AbortSignal !== "undefined" && AbortSignal.timeout ? {signal:AbortSignal.timeout(12000)} : {}),
            body: JSON.stringify({ op, role, ...fields, ...(privateAdmin ? {sessionProof:token} : {}) }),
          },
        );
        if (response.type === "opaqueredirect" || response.headers?.get("content-type")?.includes("text/html"))
          throw Error("Refresh this page and sign in again.");
        const result = await response.json();
        if (!response.ok || active !== state)
          throw Error(result.error || "Refresh your session.");
        return result;
      }
      function tick() {
        const n = items.filter((a) => !a.seen).length;
        const seconds = Math.ceil((state.until - Date.now()) / 1000);
        badge.hidden = !n;
        badge.textContent = n > 99 ? "99+" : String(n);
        clock.textContent = seconds > 0 ? seconds + "s" : "";
        button.setAttribute(
          "aria-label",
          "Notifications, " +
            n +
            " unread" +
            (seconds > 0 ? ", " + seconds + " seconds left" : "") +
            (failed ? ", refresh failed" : "") +
            (state.setupNeeded ? ", phone notifications setup available" : ""),
        );
        for (const el of dialog.querySelectorAll("[data-until]")) {
          const left = Math.ceil((+el.dataset.until - Date.now()) / 1000);
          el.textContent = left > 0 ? left + " seconds left" : "Offer ended";
        }
      }
      let elapsed = 0;
      state.timer = setInterval(() => {
        if (state.until || dialog.open) tick();
        const pollEvery = data.registered ? 180 : 45;
        const interval = dialog.open ? 20 : pollEvery;
        if (++elapsed % interval === 0 && !document.hidden && !pending && (!dialog.open || !settings)) refresh(true);
      }, 1000);
      async function choose(a, intent) {
        if (a.kind === "offer" && a.expires <= Date.now()) intent = "";
        if (
          intent &&
          !confirm(
            (intent === "accept" ? "Accept" : "Decline") +
              " this ride? " +
              a.body,
          )
        )
          return;
        await api("alertRead", { event: a.event });
        dialog.close();
        if (!["deviceCheck", "partnerCheck"].includes(a.kind))
          await open(a, intent);
        else dialog.showModal();
        await refresh();
      }
      let enrolling = false, asking = false;
      // Default to enabled for ride accounts; OS permission is always required.
      // A deliberate opt-out stays off across sign-ins on this device.
      const preferenceKey = "mw-phone-notifications:" + role;
      let preference = "";
      try { preference = window.localStorage?.getItem(preferenceKey) || ""; } catch {}
      function remember(value) {
        preference = value;
        try { window.localStorage?.setItem(preferenceKey, value); } catch {}
      }
      let autoAttempted = false;
      const deferred = () => preference === "off" ||
        (preference.startsWith("later:") && Number(preference.slice(6)) > Date.now());
      function paintSetup(needed) {
        state.setupNeeded = needed;
        button.setAttribute("data-push-setup", String(needed));
        button.title = needed ? "Enable phone notifications" : "Notifications";
      }
      function snoozeSetup() {
        remember("later:" + (Date.now() + 86400000));
        paintSetup(false);
        asking = false;
        tick();
        render();
      }
      async function enable(explicit = true) {
        if (enrolling || active !== state) return;
        enrolling = true;
        ++sequence; // Ignore an older inbox response while system permission UI is open.
        try {
          if (android) {
            if (window.mwAndroid && data.androidConfigured === false)
              throw Error("Android push is not configured on the server. Contact MatiWheels support.");
            await native("pushOn");
          } else {
            await registerWeb();
          }
        } finally {
          enrolling = false;
        }
        if (explicit) remember("on");
        asking = false;
        await refresh();
      }
      async function registerWeb() {
        if (!navigator.serviceWorker || !window.Notification || !window.PushManager)
          throw Error("Open the installed MatiWheels app. On iPhone, add it to your Home Screen in Safari first.");
        if (!data.publicKey)
          throw Error("Web Push is not configured on the server. Contact MatiWheels support.");
        // Keep the permission request in the user's explicit Enable tap.
        const permission = Notification.permission === "default"
          ? await Notification.requestPermission() : Notification.permission;
        if (permission !== "granted")
          throw Error(permission === "denied"
            ? "Notifications are blocked. Allow MatiWheels notifications in device or browser settings, then retry."
            : "Permission dismissed. Tap Enable to try again.");
        if (active !== state) return;
        await navigator.serviceWorker.register("/alert-worker.js", {scope: "/"});
        let timer;
        const sw = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error("Notification setup timed out. Reopen MatiWheels and retry.")), 15000);
          }),
        ]).finally(() => clearTimeout(timer));
        const key = Uint8Array.from(
          atob(data.publicKey.trim().replaceAll("-", "+").replaceAll("_", "/")),
          (c) => c.charCodeAt(0),
        );
        let subscription = await sw.pushManager.getSubscription();
        const oldKey = subscription?.options?.applicationServerKey;
        if (active !== state) return;
        if (oldKey && (oldKey.byteLength !== key.length ||
            new Uint8Array(oldKey).some((value, i) => value !== key[i]))) {
          // A rotated server key cannot deliver to the old subscription.
          await subscription.unsubscribe();
          subscription = null;
        }
        if (!subscription)
          subscription = await sw.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
        const cache = await caches.open("mw-device-v1");
        const selector = await fingerprint(token);
        const result = await api("alertRegister", { subscription });
        if (!result.secret) throw Error("Could not confirm device registration. Retry.");
        await closeAlerts().catch(() => {});
        if (active !== state) return;
        await cache.delete("/.mw-test-result");
        await cache.put("/.mw-device", new Response(result.secret));
        await cache.put("/.mw-account", new Response(selector));
      }
      let settings = false,
        expanded = false;
      const icons = {
        close: "M6 6l12 12M6 18L18 6",
        settings:
          "M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
        back: "M19 12H5m6-6-6 6 6 6",
        trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
        done: "M5 12l5 5L20 7",
      };
      function icon(parent, name) {
        const svg = document.createElementNS(
          "http://www.w3.org/2000/svg",
          "svg",
        );
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("d", icons[name]);
        svg.append(path);
        parent.append(svg);
      }
      function render() {
        const scroll = dialog.scrollTop;
        const expandedSignIns = new Set(Array.from(dialog.querySelectorAll("details[open]"), node => node.signInBody));
        dialog.replaceChildren();
        const head = make(dialog, "div", "");
        head.className = "mw-inbox-head";
        const info = make(dialog, "p", "");
        info.setAttribute("role", "status");
        function action(parent, label, run, symbol) {
          const b = make(parent, "button", symbol ? "" : label);
          b.type = "button";
          if (symbol) {
            b.setAttribute("aria-label", label);
            b.title = label;
            b.className = "mw-icon";
            icon(b, symbol);
          }
          b.onclick = async () => {
            b.disabled = true;
            try {
              await run();
            } catch (e) {
              dialog.querySelector("[role=status]").textContent = e.message;
            } finally {
              b.disabled = false;
            }
          };
          return b;
        }
        function page(next) {
          asking = false;
          settings = next;
          expanded = false;
          dialog.scrollTop = 0;
          render();
          dialog.querySelector(".mw-inbox-head button").focus();
        }
        if (settings)
          action(head, "Back to notifications", () => page(false), "back");
        make(head, "h2", settings ? "Settings" : "Notifications");
        if (!settings)
          action(head, "Notification settings", () => page(true), "settings");
        action(head, "Close", () => dialog.close(), "close");
        if (!data.items) {
          action(dialog, "Retry", () => refresh());
          info.textContent = "Loading notifications…";
          return;
        }
        if (settings) {
          const controls = make(dialog, "div", "");
          controls.className = "mw-options";
          function toggle(label, on, run) {
            const b = action(controls, label, run);
            b.setAttribute("role", "switch");
            b.setAttribute("aria-checked", String(!!on));
            make(b, "span", "");
          }
          if (privateAdmin) {
            make(controls,"p","Super Admin uses the inbox while you’re signed in. Keep this portal open for updates.");
            if(data.delivery) make(controls,"p",data.delivery.queued+" queued · "+data.delivery.failures+" failed deliveries in 30 days");
            return;
          }
          toggle("Phone notifications", data.registered, async () => {
            if (!data.registered) {
              asking = !asking;
              render();
              return;
            }
            // Save the user's intent before removal so reconnects cannot
            // silently undo an explicit opt-out.
            remember("off");
            await api("alertRemove");
            if (android) await native('pushOff');
            else {
              const cache=await caches.open("mw-device-v1");
              if((await (await cache.match("/.mw-account"))?.text())===await fingerprint(token))
                await caches.delete("mw-device-v1");
            }
            await refresh();
          });
          if (!data.registered) {
            if (window.mwAndroid && data.androidConfigured === false || !android && !data.publicKey)
              make(controls, "p", "Push delivery is temporarily unavailable. Your notification inbox still works.");
            else if (!android && (!window.Notification || !window.PushManager || !navigator.serviceWorker))
              make(controls, "p", "On iPhone, add MatiWheels to your Home Screen in Safari and open it there.");
            else if (!android && Notification.permission === "denied")
              make(controls, "p", "Notifications are blocked. Allow them in your phone or browser settings, then retry.");
          }
          if (!data.registered && asking) {
            make(controls, "p", "Enable ride requests, trip updates and messages on this phone. Ride details may appear on the lock screen. This replaces any previous notification account on this device.");
            action(controls, "Enable notifications", () => enable(true)).disabled = enrolling;
            action(controls, "Not now", snoozeSetup);
          }
          toggle("Routine updates", !data.muted, async () => {
            await api("alertMute", { muted: !data.muted });
            await refresh();
          });
          make(
            controls,
            "p",
            "Muting routine updates keeps ride requests, cancellations and safety alerts on.",
          );
          if (role === "passenger")
            toggle("Favorite drivers online", data.favorites, async () => {
              await api("alertFavorites", { enabled: !data.favorites });
              await refresh();
            });
          if (data.delivery)
            make(
              controls,
              "p",
              data.delivery.queued +
                " queued · " +
                data.delivery.failures +
                " failed in 30 days",
            );
          if (data.partnerCheckEnabled || data.deviceCheckEnabled) {
            const privateBox = make(dialog, "details", "");
            privateBox.open = expanded;
            privateBox.ontoggle = () => {
              if (privateBox.isConnected) expanded = privateBox.open;
            };
            make(privateBox, "summary", "Private tests");
            if (data.partnerCheckEnabled) {
              make(
                privateBox,
                "p",
                "Only paired accounts can match. Tests create no bookings or charges.",
              );
              action(
                privateBox,
                role === "driver"
                  ? "Test passenger alert"
                  : "Test driver alert",
                async () => {
                  await api("alertPartnerCheck");
                  info.textContent =
                    "Test queued. Ask your partner if it appeared on the locked phone.";
                },
              );
            }
            if (data.deviceCheckEnabled && data.registered) {
              const c = data.deviceCheck;
              if (c) {
                const when = (ms) => new Date(ms).toLocaleTimeString();
                let result;
                if (c.local) {
                  result = c.local.accepted
                    ? "Phone accepted the notification at " +
                      when(c.local.time) +
                      ". Confirm whether you saw it while locked."
                    : "Phone received the test but could not post a notification. Check notification settings.";
                } else if (c.fetched) {
                  result =
                    "Fetched at " +
                    when(c.fetched) +
                    ". No local display result yet.";
                } else if (c.expires < Date.now()) {
                  result =
                    "Expired without a device response. Check your connection and try again.";
                } else if (c.sent) {
                  result = "Accepted by push service. Waiting for device.";
                } else if (c.state === "queued") {
                  result =
                    "Scheduled for " +
                    when(c.due) +
                    ". Close the app and lock your phone. Allow one extra minute.";
                } else
                  result =
                    "Delivery " + c.state + ". Enable push again and retry.";
                make(privateBox, "p", "Test " + c.checkId + " · " + result);
              }
              if (!c || Date.now() > c.due)
                action(privateBox, "Test in 5 minutes", async () => {
                  await api("alertDeviceCheck", { channel: android ? "android" : "web" });
                  await refresh();
                });
              action(privateBox, "Check result", refresh);
            }
          }
          dialog.scrollTop = scroll;
          return;
        }
        if (state.setupNeeded) {
          const setup = make(dialog, "div", "");
          setup.className = "mw-push-setup";
          make(setup, "p", "Receive ride requests, trip updates and messages even when the app is closed. Ride details may appear on your lock screen; enabling replaces any prior notification account on this device.");
          action(setup, "Enable phone notifications", () => enable(true)).disabled = enrolling;
          action(setup, "Not now", snoozeSetup);
        }
        const unread = items.filter(a=>!a.seen).length;
        const filters = make(dialog,"div","");
        filters.className="mw-filters";
        for (const label of ["All","Unread","Rentals"]) {
          const chip=action(filters,label==="Unread" ? label+" ("+unread+")" : label,()=>{
            filter=label;
            dialog.scrollTop=0;
            render();
            dialog.querySelector('.mw-filters [aria-pressed="true"]')?.focus();
          });
          chip.setAttribute("aria-pressed",String(filter===label));
        }
        const visible = items.filter(a=>filter==="All" || (filter==="Unread" ? !a.seen : a.kind.startsWith("rental")));
        const tools = make(dialog, "div", "");
        tools.className = "mw-history-tools";
        action(tools,"Refresh",()=>refresh());
        if (filter==="All" && items.some((a) => !a.seen))
          action(tools, "Mark all read", async () => {
            await api("alertRead", { event: null });
            await refresh();
          });
        if (filter==="All" && items.some((a) => a.seen))
          action(tools, "Delete read", async () => {
            if (!confirm("Delete all read notifications?")) return;
            await api("alertDeleteRead");
            await refresh();
          });
        if (!visible.length) {
          const empty = make(dialog, "div", "");
          empty.className = "mw-empty";
          icon(make(empty, "div", ""), "done");
          make(empty, "h3", filter==="Rentals"?"No rental notifications":"You’re all caught up");
          make(
            empty,
            "p",
            role === "admin"
              ? "New applications and safety alerts will appear here."
              : "Ride updates, rental activity and messages will appear here.",
          );
        }
        {
        const items = visible;
        // Keep every event accessible, including individual read/delete controls.
        const groups = new Map();
        for (const event of items) {
          if (event.kind !== "security" || event.title !== "New sign-in") continue;
          const group = groups.get(event.body) || [];
          group.push(event);
          groups.set(event.body, group);
        }
        for (const a of items) {
          let parent = dialog;
          const group = a.kind === "security" && a.title === "New sign-in" && groups.get(a.body);
          if (group?.length > 1) {
            if (!group.container) {
              group.container = make(dialog, "details", "");
              group.container.signInBody = a.body;
              group.container.open = expandedSignIns.has(a.body);
              const summary = make(group.container, "summary",
                group.length + " sign-ins · " + group.filter(item => !item.seen).length + " unread · " + a.body);
              summary.style.cssText = "padding:16px 0;cursor:pointer;line-height:1.5";
            }
            parent = group.container;
          }
          const row = make(parent, "div", "");
          row.className = "mw-event " + (a.seen ? "seen" : "unread");
          if (
            ["cancel", "offer", "safety", "account", "security"].includes(
              a.kind,
            )
          )
            row.classList.add("urgent");
          const link = action(row, "", () => choose(a, ""));
          make(link, "span", a.title);
          make(link, "span", a.body);
          make(
            link,
            "time",
            new Date(a.created).toLocaleString([], {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          );
          action(
            row,
            "Delete " + a.title,
            async () => {
              await api("alertClear", { event: a.event });
              await refresh();
            },
            "trash",
          );
          if (a.kind === "offer")
            make(link, "small", "").dataset.until = a.expires;
        }
        }
        dialog.scrollTop = scroll;
        tick();
      }
      async function refresh(background = false) {
        if (enrolling || active !== state) return;
        const id = ++sequence;
        pending=true;
        try {
          const result = await api("alerts");
          if (id !== sequence) return;
          if (!Array.isArray(result.items)) throw Error("Notifications could not be loaded. Try again.");
          const changed = failed || JSON.stringify(data.items)!==JSON.stringify(result.items);
          failed=false;
          let autoEligible = false, canAsk = false;
          if (android) {
            const status = await native('pushStatus');
            if (id !== sequence || active !== state) return;
            if (status.open && !dialog.open) { settings = false; dialog.showModal(); }
            if (!deferred() && status.renew && result.registered && !state.renewing) {
              state.renewing = true;
              try { await native('pushOn'); status.enabled = true; }
              catch { status.enabled = false; }
              finally { state.renewing = false; }
            }
            result.registered = result.registered && status.enabled;
            canAsk = !window.mwAndroid || result.androidConfigured !== false;
            // Older native builds can still use the explicit permission flow.
            autoEligible = !!(window.mwAndroid && result.androidConfigured && status.allowed && !result.registered);
          } else if (!privateAdmin && window.caches && window.crypto?.subtle) {
            const cache = await caches.open("mw-device-v1");
            const selector = await (await cache.match("/.mw-account"))?.text();
            const current = await fingerprint(token);
            if (id !== sequence || active !== state) return;
            // Another tab may own this browser's push subscription. Reading a
            // different inbox must never unregister that account. The worker
            // checks every ticket against the live owner and session.
            if (result.deviceCheck?.fetched && selector === current) {
              const receipt = await (
                await cache.match("/.mw-test-result")
              )
                ?.json()
                .catch(() => null);
              if (
                receipt &&
                result.items.some(
                  (a) =>
                    a.kind === "deviceCheck" &&
                    a.event === receipt.event &&
                    a.event.endsWith(result.deviceCheck.checkId),
                )
              )
                result.deviceCheck.local = receipt;
            }
            const subscription = await (await navigator.serviceWorker?.getRegistration("/"))?.pushManager?.getSubscription();
            const permission = window.Notification?.permission;
            canAsk = !!(result.publicKey && window.Notification && window.PushManager && navigator.serviceWorker && permission !== "denied");
            // Never silently replace another account's subscription, even if
            // permission has already been granted for this origin.
            const owns = selector === current;
            const oldKey = subscription?.options?.applicationServerKey;
            let keyMatches = true;
            if (oldKey && result.publicKey) {
              try {
                const old = btoa(String.fromCharCode(...new Uint8Array(oldKey))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
                keyMatches = old === result.publicKey.trim().replace(/=+$/, "");
              } catch { keyMatches = false; }
            }
            result.registered = !!(result.registered && owns &&
              (await cache.match("/.mw-device")) && permission === "granted" &&
              subscription && keyMatches);
            autoEligible = !!(canAsk && permission === "granted" && !result.registered &&
              (owns || (!selector && !subscription)));
          }
          if (id !== sequence || active !== state) return;
          if (result.registered) asking = false;
          state.registered = !!result.registered;
          data = result;
          items = data.items.filter(
            (a) => a.kind !== "deviceCheck" || a.created + 300000 <= Date.now(),
          );
          const setupEligible = role !== "admin" && !result.registered && !deferred() &&
            !state.hasTrip && !document.hidden && !new URLSearchParams(location.hash.slice(1)).has("alert");
          paintSetup(!!(setupEligible && canAsk));
          state.paintStatus();
          tick();
          if (dialog.open && (!background || changed || (result.deviceCheck && !settings))) render();
          if (setupEligible && autoEligible && !autoAttempted && !dialog.open) {
            autoAttempted = true;
            // A failed enrollment leaves the non-blocking setup action available.
            try { await enable(false); } catch {}
            return;
          }
          const params = new URLSearchParams(location.hash.slice(1)),
            a = items.find((x) => x.event === params.get("alert"));
          if (a) {
            history.replaceState(null, "", location.pathname + location.search);
            const intent = params.get("intent");
            await choose(
              a,
              a.kind === "offer" && ["accept", "skip"].includes(intent)
                ? intent
                : "",
            );
          }
        } catch (e) {
          if (active === state && id===sequence) {
            failed=true;
            if(state.statusNode?.isConnected)state.statusNode.textContent="Cannot confirm phone notification status. Check settings.";
            button.setAttribute(
              "aria-label",
              "Notifications unavailable. Retry",
            );
            if (dialog.open)
              dialog.querySelector("[role=status]").textContent = e.name==="TimeoutError" || e.name==="TypeError"
                ? "Notifications could not refresh. Check your connection and retry." : e.message;
          }
        } finally {
          if (id===sequence) pending=false;
        }
      }
      state.refresh = refresh;
      button.onclick = () => {
        filter="All";
        asking = settings = expanded = false;
        dialog.scrollTop = 0;
        render();
        dialog.showModal();
        refresh();
      };
      refresh();
    },
  };
  navigator.serviceWorker?.addEventListener("message", (e) => {
    if (e.data === "mw-alert") {
      active?.refresh();
      if (typeof Event === "function") window.dispatchEvent?.(new Event("mwPushSync"));
    }
  });
  for (const name of ["online", "hashchange", "pageshow"])
    window.addEventListener(name, () => active?.refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) active?.refresh();
  });
})();
